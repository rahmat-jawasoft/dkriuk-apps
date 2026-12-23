import type { Order, Store, TelegramOutboxItem } from '../types/models';
import { CHANNEL_LABELS, formatRupiah, formatTanggal, PAYMENT_METHOD_LABELS } from './format';

/** Batas panjang text pada Telegram Bot API sendMessage. */
export const TELEGRAM_MESSAGE_LIMIT = 4096;

const PREFIX_RESERVE = 24;

export type TelegramErrorCode =
  | 'CHAT_BELUM_DIATUR'
  | 'CHAT_TIDAK_DITEMUKAN'
  | 'BOT_DIBLOKIR'
  | 'TOKEN_TIDAK_VALID'
  | 'BOT_TOKEN_BELUM_DIATUR'
  | 'PESAN_TERLALU_PANJANG'
  | 'TERLALU_SERING'
  | 'PEMILIK_TIDAK_VALID'
  | 'GAGAL_KIRIM_TELEGRAM'
  | 'SERVER_TIDAK_TERJANGKAU';

export const TELEGRAM_ERROR_MESSAGES: Record<TelegramErrorCode, string> = {
  CHAT_BELUM_DIATUR: 'Chat ID Telegram belum diisi di Pengaturan.',
  CHAT_TIDAK_DITEMUKAN: 'Chat Telegram tidak ditemukan. Periksa Chat ID dan pastikan Anda sudah mengirim pesan ke bot.',
  BOT_DIBLOKIR: 'Bot Telegram diblokir atau dibatasi. Buka obrolan dengan bot, lalu kirim /start lagi.',
  TOKEN_TIDAK_VALID: 'Token bot Telegram tidak berlaku. Periksa secret TELEGRAM_BOT_TOKEN di Supabase.',
  BOT_TOKEN_BELUM_DIATUR: 'Token bot Telegram belum dipasang di server.',
  PESAN_TERLALU_PANJANG: 'Rincian pesanan terlalu panjang untuk satu pesan Telegram.',
  TERLALU_SERING: 'Telegram membatasi pengiriman. Laporan akan dicoba lagi sebentar.',
  PEMILIK_TIDAK_VALID: 'Sesi pemilik tidak berlaku untuk mengirim laporan. Masuk lagi dengan akun toko.',
  GAGAL_KIRIM_TELEGRAM: 'Telegram gagal menerima laporan. Akan dicoba lagi otomatis.',
  SERVER_TIDAK_TERJANGKAU: 'Server laporan tidak bisa dihubungi. Laporan akan dicoba lagi otomatis.',
};

/** Error yang tidak membaik dengan retry otomatis; pemilik perlu memperbaiki pengaturan. */
export const TELEGRAM_PERMANENT_ERRORS: ReadonlySet<string> = new Set<TelegramErrorCode>([
  'CHAT_BELUM_DIATUR',
  'CHAT_TIDAK_DITEMUKAN',
  'BOT_DIBLOKIR',
  'TOKEN_TIDAK_VALID',
  'BOT_TOKEN_BELUM_DIATUR',
  'PESAN_TERLALU_PANJANG',
  'PEMILIK_TIDAK_VALID',
]);

export function describeTelegramError(code?: string | null): string {
  if (code && code in TELEGRAM_ERROR_MESSAGES) return TELEGRAM_ERROR_MESSAGES[code as TelegramErrorCode];
  return TELEGRAM_ERROR_MESSAGES.GAGAL_KIRIM_TELEGRAM;
}

export function escapeTelegramHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function isTelegramConfigured(store: Pick<Store, 'telegram_enabled' | 'telegram_chat_id'>): boolean {
  return store.telegram_enabled === true &&
    typeof store.telegram_chat_id === 'string' &&
    store.telegram_chat_id.trim() !== '';
}

/** Memecah baris menjadi beberapa pesan yang masing-masing <= 4096 karakter, memotong di batas baris. */
export function splitTelegramMessages(lines: readonly string[], limit = TELEGRAM_MESSAGE_LIMIT): string[] {
  const full = lines.join('\n');
  if (full.length <= limit) return [full];

  const maxPart = limit - PREFIX_RESERVE;
  const parts: string[] = [];
  let current = '';
  for (const line of lines) {
    let sisa = line;
    while (sisa.length > maxPart) {
      if (current !== '') {
        parts.push(current);
        current = '';
      }
      parts.push(sisa.slice(0, maxPart));
      sisa = sisa.slice(maxPart);
    }
    const candidate = current === '' ? sisa : `${current}\n${sisa}`;
    if (candidate.length > maxPart && current !== '') {
      parts.push(current);
      current = sisa;
    } else {
      current = candidate;
    }
  }
  if (current !== '') parts.push(current);
  return parts.map((part, index) => `(Bagian ${index + 1}/${parts.length})\n${part}`);
}

/**
 * Laporan pembayaran/void untuk Pemilik (HTML Telegram). Memuat seluruh angka internal:
 * kasir, HPP, untung kotor, komisi ojol, dan laba bersih. Teks dari pengguna selalu di-escape.
 */
export function buildTelegramReport(
  store: Pick<Store, 'name'>,
  order: Order,
  kind: 'payment' | 'void',
): string[] {
  const lines: string[] = [
    kind === 'void' ? '<b>❌ PESANAN DIBATALKAN</b>' : '<b>💳 PEMBAYARAN BARU</b>',
    `<b>${escapeTelegramHtml(store.name)}</b>`,
  ];
  if (kind === 'void') lines.push(`Alasan: ${escapeTelegramHtml(order.void_reason ?? '')}`);
  lines.push(
    '',
    `No. Order: <code>${escapeTelegramHtml(order.order_number)}</code>`,
    `Waktu: ${escapeTelegramHtml(formatTanggal(order.created_at))}`,
    `Kasir: ${escapeTelegramHtml(order.cashier_name)}`,
    `Saluran: ${escapeTelegramHtml(CHANNEL_LABELS[order.channel])}`,
    `Bayar: ${escapeTelegramHtml(PAYMENT_METHOD_LABELS[order.payment_method])}`,
    '',
    '<b>Rincian Pembelian</b>',
  );

  for (const item of order.items) {
    const options = [item.variant_name, item.sambal_option].filter(Boolean).join(', ');
    lines.push(`${item.qty}x ${escapeTelegramHtml(item.name)}`);
    if (options !== '') lines.push(`   ${escapeTelegramHtml(options)}`);
    if (item.note !== '') lines.push(`   Catatan: ${escapeTelegramHtml(item.note)}`);
    lines.push(`   ${item.qty} x ${formatRupiah(item.unit_price)} = ${formatRupiah(item.subtotal_revenue)}`);
  }
  if (order.extra_sauce === true) lines.push('Tambahan: Saus Lebih');

  lines.push('', `<b>Total: ${formatRupiah(order.total_revenue)}</b>`);
  if (order.payment_method === 'cash') {
    lines.push(`Tunai: ${formatRupiah(order.cash_received)}`, `Kembalian: ${formatRupiah(order.change_amount)}`);
  }
  lines.push(
    '',
    `HPP: ${formatRupiah(order.total_hpp)}`,
    `Untung Kotor: ${formatRupiah(order.total_revenue - order.total_hpp)}`,
    `Komisi Ojol: ${formatRupiah(order.commission_amount)}`,
    `Laba Bersih: ${formatRupiah(order.total_revenue - order.total_hpp - order.commission_amount)}`,
  );

  return splitTelegramMessages(lines);
}

/** Satu baris antrean lokal untuk dikirim ke Edge Function send-telegram. */
export function buildTelegramOutboxItem(
  store: Pick<Store, 'id' | 'name'>,
  order: Order,
  kind: 'payment' | 'void',
  now = new Date(),
): TelegramOutboxItem {
  const timestamp = now.toISOString();
  return {
    id: crypto.randomUUID(),
    store_id: store.id,
    kind,
    order_id: order.id,
    messages: buildTelegramReport(store, order, kind),
    created_at: timestamp,
    attempts: 0,
    next_attempt_at: timestamp,
    last_error: null,
  };
}
