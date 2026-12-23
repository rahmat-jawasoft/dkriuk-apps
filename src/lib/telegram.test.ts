import { describe, expect, it } from 'vitest';
import type { Order } from '../types/models';
import {
  buildTelegramOutboxItem,
  buildTelegramReport,
  describeTelegramError,
  escapeTelegramHtml,
  isTelegramConfigured,
  TELEGRAM_MESSAGE_LIMIT,
} from './telegram';

const NOW = '2026-12-23T06:00:00.000Z';

function order(fields: Partial<Order> = {}): Order {
  return {
    id: 'order-1',
    store_id: 'toko-1',
    shift_id: 'shift-1',
    order_number: 'AG-261223-001',
    channel: 'dine_in',
    payment_method: 'cash',
    items: [
      {
        cart_key: 'paket',
        menu_item_id: 'paket',
        name: 'Paket Nasi <Ayam>',
        variant_name: 'Paha Atas',
        sambal_option: 'Sambal Bawang',
        note: 'Tanpa & lalapan',
        qty: 2,
        unit_price: 15000,
        unit_hpp: 9000,
        subtotal_revenue: 30000,
        subtotal_hpp: 18000,
        stock_links: [],
      },
    ],
    total_revenue: 30000,
    total_hpp: 18000,
    commission_amount: 0,
    cash_received: 50000,
    change_amount: 20000,
    status: 'completed',
    void_reason: null,
    cashier_name: 'Budi & Tim',
    created_at: NOW,
    updated_at: NOW,
    ...fields,
  };
}

describe('laporan Telegram', () => {
  it('isTelegramConfigured mensyaratkan aktif dan chat ID terisi', () => {
    expect(isTelegramConfigured({ telegram_enabled: true, telegram_chat_id: '123456789' })).toBe(true);
    expect(isTelegramConfigured({ telegram_enabled: false, telegram_chat_id: '123456789' })).toBe(false);
    expect(isTelegramConfigured({ telegram_enabled: true, telegram_chat_id: '  ' })).toBe(false);
    expect(isTelegramConfigured({})).toBe(false);
  });

  it('escapeTelegramHtml mengamankan karakter khusus', () => {
    expect(escapeTelegramHtml('A&B <C> "D"')).toBe('A&amp;B &lt;C&gt; "D"');
  });

  it('buildTelegramReport memuat rincian, kasir, pembayaran, dan seluruh angka internal', () => {
    const pesan = buildTelegramReport({ name: 'Kiosku & Co' }, order(), 'payment').join('\n');

    expect(pesan).toContain('PEMBAYARAN BARU');
    expect(pesan).toContain('<b>Kiosku &amp; Co</b>');
    expect(pesan).toContain('AG-261223-001');
    expect(pesan).toContain('Kasir: Budi &amp; Tim');
    expect(pesan).toContain('2x Paket Nasi &lt;Ayam&gt;');
    expect(pesan).toContain('Paha Atas, Sambal Bawang');
    expect(pesan).toContain('Catatan: Tanpa &amp; lalapan');
    expect(pesan).toContain('2 x Rp 15.000 = Rp 30.000');
    expect(pesan).toContain('<b>Total: Rp 30.000</b>');
    expect(pesan).toContain('Tunai: Rp 50.000');
    expect(pesan).toContain('Kembalian: Rp 20.000');
    expect(pesan).toContain('HPP: Rp 18.000');
    expect(pesan).toContain('Untung Kotor: Rp 12.000');
    expect(pesan).toContain('Komisi Ojol: Rp 0');
    expect(pesan).toContain('Laba Bersih: Rp 12.000');
  });

  it('buildTelegramReport untuk void menampilkan tanda batal dan alasan', () => {
    const pesan = buildTelegramReport(
      { name: 'Kiosku' },
      order({ status: 'voided', void_reason: 'Salah <input>' }),
      'void',
    ).join('\n');

    expect(pesan).toContain('PESANAN DIBATALKAN');
    expect(pesan).toContain('Alasan: Salah &lt;input&gt;');
    expect(pesan).toContain('<b>Total: Rp 30.000</b>');
  });

  it('splitTelegramMessages memecah laporan panjang dan tiap bagian tidak melebihi batas', () => {
    const banyakItem = Array.from({ length: 120 }, (_, index) => ({
      ...order().items[0],
      cart_key: `item-${index}`,
      name: `Menu Panjang Nomor ${index + 1}`,
      subtotal_revenue: 15000,
    }));
    const bagian = buildTelegramReport({ name: 'Kiosku' }, order({ items: banyakItem }), 'payment');

    expect(bagian.length).toBeGreaterThan(1);
    expect(bagian.every((text) => text.length <= TELEGRAM_MESSAGE_LIMIT)).toBe(true);
    expect(bagian[0]).toContain('Bagian 1/');
  });

  it('describeTelegramError menerjemahkan kode error ke pesan Indonesia', () => {
    expect(describeTelegramError('CHAT_TIDAK_DITEMUKAN')).toContain('Chat ID');
    expect(describeTelegramError('BOT_DIBLOKIR')).toContain('diblokir');
    expect(describeTelegramError('KODE_BARU')).toContain('gagal');
  });

  it('buildTelegramOutboxItem menyiapkan satu baris antrean lengkap', () => {
    const baris = buildTelegramOutboxItem({ id: 'toko-1', name: 'Kiosku' }, order(), 'payment', new Date(NOW));

    expect(baris).toMatchObject({
      store_id: 'toko-1',
      kind: 'payment',
      order_id: 'order-1',
      created_at: NOW,
      next_attempt_at: NOW,
      attempts: 0,
      last_error: null,
    });
    expect(baris.id).toMatch(/^[\da-f-]{36}$/i);
    expect(baris.messages[0]).toContain('AG-261223-001');
  });
});
