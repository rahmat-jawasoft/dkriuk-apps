import type { SupabaseClient } from '@supabase/supabase-js';
import { db } from '../db/dexie';
import type { TelegramOutboxItem } from '../types/models';
import { describeTelegramError, TELEGRAM_PERMANENT_ERRORS } from './telegram';

export type TelegramSendResult =
  | { ok: true; skipped?: boolean }
  | { ok: false; code?: string; status?: number };

export type TelegramSender = (item: TelegramOutboxItem) => Promise<TelegramSendResult>;

const BACKOFF_MS = [5_000, 30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000, 60 * 60_000];

/** Jeda retry bertahap: makin lama gagal, makin jarang dicoba. */
export function nextAttemptAt(attempts: number, now = new Date()): string {
  const delay = BACKOFF_MS[Math.min(Math.max(0, attempts), BACKOFF_MS.length - 1)];
  return new Date(now.getTime() + delay).toISOString();
}

async function parseInvokeResult(response: Response | undefined, error: unknown, data: unknown): Promise<TelegramSendResult> {
  if (!error) return { ok: true, skipped: (data as { skipped?: boolean } | null)?.skipped === true };
  if (!response) return { ok: false, code: 'SERVER_TIDAK_TERJANGKAU' };
  const status = response.status;
  if (status === undefined || status === 0 || status >= 500) {
    return { ok: false, code: 'SERVER_TIDAK_TERJANGKAU', status };
  }
  let code: string | undefined;
  try {
    const body = await response.clone().json() as { code?: unknown };
    if (typeof body.code === 'string') code = body.code;
  } catch { /* Respons bukan JSON. */ }
  if (status === 401 || status === 403) code = 'PEMILIK_TIDAK_VALID';
  return { ok: false, code: code ?? 'GAGAL_KIRIM_TELEGRAM', status };
}

/** Kirim satu item antrean lewat Edge Function send-telegram dengan sesi pemilik yang sedang aktif. */
export function sendViaSupabase(client: SupabaseClient): TelegramSender {
  return async (item) => {
    try {
      const { data, error, response } = await client.functions.invoke('send-telegram', {
        body: {
          mode: 'report',
          eventId: item.id,
          storeId: item.store_id,
          orderId: item.order_id,
          kind: item.kind,
          messages: item.messages,
        },
      });
      return await parseInvokeResult(response, error, data);
    } catch {
      return { ok: false, code: 'SERVER_TIDAK_TERJANGKAU' };
    }
  };
}

/** Kirim pesan tes ke Chat ID yang tersimpan di toko. */
export async function sendTelegramTest(client: SupabaseClient, storeId: string): Promise<TelegramSendResult> {
  try {
    const { data, error, response } = await client.functions.invoke('send-telegram', {
      body: { mode: 'test', storeId },
    });
    return await parseInvokeResult(response, error, data);
  } catch {
    return { ok: false, code: 'SERVER_TIDAK_TERJANGKAU' };
  }
}

const inFlight = new Set<string>();

export interface FlushResult {
  sent: number;
  failed: number;
}

/**
 * Kirim semua baris antrean yang sudah jatuh tempo untuk satu toko. Baris berhasil dihapus;
 * yang gagal dicoba lagi bertahap, kecuali error permanen yang ditandai needs_attention.
 * Satu toko hanya diproses oleh satu pengiriman dalam satu waktu.
 */
export function flushTelegramOutbox(storeId: string, send: TelegramSender, now = new Date()): Promise<FlushResult> {
  if (inFlight.has(storeId)) return Promise.resolve({ sent: 0, failed: 0 });
  inFlight.add(storeId);
  const run = async (): Promise<FlushResult> => {
    const result: FlushResult = { sent: 0, failed: 0 };
    const batas = now.getTime();
    const rows = (await db.telegram_outbox.where('store_id').equals(storeId).toArray())
      .filter((item) => item.needs_attention !== true && Date.parse(item.next_attempt_at) <= batas)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));

    for (const item of rows) {
      let outcome: TelegramSendResult;
      try {
        outcome = await send(item);
      } catch {
        outcome = { ok: false, code: 'SERVER_TIDAK_TERJANGKAU' };
      }
      if (outcome.ok) {
        await db.telegram_outbox.delete(item.id);
        result.sent += 1;
        continue;
      }
      const code = outcome.code ?? 'GAGAL_KIRIM_TELEGRAM';
      const permanent = TELEGRAM_PERMANENT_ERRORS.has(code);
      await db.telegram_outbox.update(item.id, {
        attempts: item.attempts + 1,
        next_attempt_at: nextAttemptAt(item.attempts, now),
        last_error: describeTelegramError(code),
        needs_attention: permanent || undefined,
      });
      result.failed += 1;
    }
    return result;
  };
  return run().finally(() => inFlight.delete(storeId));
}

/** Reset baris yang berhenti karena error permanen supaya bisa dicoba lagi setelah perbaikan. */
export async function retryTelegramOutbox(storeId: string, now = new Date()): Promise<void> {
  const rows = await db.telegram_outbox.where('store_id').equals(storeId).toArray();
  const timestamp = now.toISOString();
  await db.telegram_outbox.bulkUpdate(
    rows.map((row) => ({
      key: row.id,
      changes: { attempts: 0, next_attempt_at: timestamp, last_error: null, needs_attention: undefined },
    })),
  );
}
