import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/dexie';
import type { TelegramOutboxItem } from '../types/models';
import { flushTelegramOutbox, nextAttemptAt, retryTelegramOutbox, type TelegramSendResult } from './telegramOutbox';

const NOW = new Date('2026-12-23T06:00:00.000Z');

function antrean(id: string, fields: Partial<TelegramOutboxItem> = {}): TelegramOutboxItem {
  const timestamp = NOW.toISOString();
  return {
    id,
    store_id: 'toko-1',
    kind: 'payment',
    order_id: 'order-1',
    messages: ['<b>Laporan</b>'],
    created_at: timestamp,
    attempts: 0,
    next_attempt_at: timestamp,
    last_error: null,
    ...fields,
  };
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('antrean pengiriman Telegram', () => {
  it('menghapus baris saat berhasil dikirim', async () => {
    await db.telegram_outbox.add(antrean('event-1'));
    const terkirim: string[] = [];

    const hasil = await flushTelegramOutbox('toko-1', async (item) => {
      terkirim.push(item.id);
      return { ok: true };
    }, NOW);

    expect(hasil).toEqual({ sent: 1, failed: 0 });
    expect(terkirim).toEqual(['event-1']);
    expect(await db.telegram_outbox.count()).toBe(0);
  });

  it('menghapus baris bila toko sudah menonaktifkan Telegram (skipped)', async () => {
    await db.telegram_outbox.add(antrean('event-1'));

    await flushTelegramOutbox('toko-1', async () => ({ ok: true, skipped: true }), NOW);

    expect(await db.telegram_outbox.count()).toBe(0);
  });

  it('menunda retry dengan jeda bertahap untuk error sementara', async () => {
    await db.telegram_outbox.add(antrean('event-1'));

    const hasil = await flushTelegramOutbox('toko-1', async () => ({ ok: false, code: 'SERVER_TIDAK_TERJANGKAU' }), NOW);

    expect(hasil).toEqual({ sent: 0, failed: 1 });
    const baris = (await db.telegram_outbox.get('event-1'))!;
    expect(baris.attempts).toBe(1);
    expect(baris.next_attempt_at).toBe(nextAttemptAt(0, NOW));
    expect(baris.needs_attention).not.toBe(true);
    expect(baris.last_error).toContain('Server laporan');

    const sebelumJatuhTempo = await flushTelegramOutbox('toko-1', async () => ({ ok: true }), new Date(NOW.getTime() + 1000));
    expect(sebelumJatuhTempo).toEqual({ sent: 0, failed: 0 });
    expect(await db.telegram_outbox.count()).toBe(1);

    const sesudahJatuhTempo = await flushTelegramOutbox('toko-1', async () => ({ ok: true }), new Date(NOW.getTime() + 6000));
    expect(sesudahJatuhTempo).toEqual({ sent: 1, failed: 0 });
  });

  it('menghentikan retry otomatis pada error permanen dan bisa direset pemilik', async () => {
    await db.telegram_outbox.add(antrean('event-1'));

    await flushTelegramOutbox('toko-1', async () => ({ ok: false, code: 'CHAT_TIDAK_DITEMUKAN' }), NOW);
    expect((await db.telegram_outbox.get('event-1'))?.needs_attention).toBe(true);

    const sebelumReset = await flushTelegramOutbox('toko-1', async () => ({ ok: true }), new Date(NOW.getTime() + 3600_000));
    expect(sebelumReset).toEqual({ sent: 0, failed: 0 });

    await retryTelegramOutbox('toko-1', NOW);
    const setelahReset = await flushTelegramOutbox('toko-1', async () => ({ ok: true }), NOW);
    expect(setelahReset).toEqual({ sent: 1, failed: 0 });
  });

  it('hanya memproses antrean toko yang diminta dan mengirim berurutan', async () => {
    await db.telegram_outbox.bulkAdd([
      antrean('event-2', { created_at: '2026-12-23T06:01:00.000Z', next_attempt_at: '2026-12-23T06:01:00.000Z' }),
      antrean('event-1'),
      antrean('toko-lain', { store_id: 'toko-lain' }),
    ]);
    const urutan: string[] = [];

    await flushTelegramOutbox('toko-1', async (item): Promise<TelegramSendResult> => {
      urutan.push(item.id);
      return { ok: true };
    }, new Date(NOW.getTime() + 3600_000));

    expect(urutan).toEqual(['event-1', 'event-2']);
    expect((await db.telegram_outbox.toArray()).map((item) => item.id)).toEqual(['toko-lain']);
  });
});
