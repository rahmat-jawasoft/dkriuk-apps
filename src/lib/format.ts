import type { OrderChannel, PaymentMethod } from '../types/models';

/** Nama saluran penjualan yang tampil di layar dan struk. */
export const CHANNEL_LABELS: Record<OrderChannel, string> = {
  dine_in: 'Makan Sini',
  takeaway: 'Bungkus',
  gofood: 'GoFood',
  grabfood: 'GrabFood',
  shopeefood: 'ShopeeFood',
};

/** Nama metode bayar yang tampil di layar dan struk. */
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Tunai',
  qris: 'QRIS',
  ojol: 'Ojol',
};

const rupiahFormatter = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

const tanggalFormatter = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** 15000 -> "Rp 15.000". Angka negatif -> "-Rp 5.000". */
export function formatRupiah(amount: number): string {
  const rounded = Math.round(amount);
  const digits = rupiahFormatter.format(Math.abs(rounded));
  return rounded < 0 ? `-Rp ${digits}` : `Rp ${digits}`;
}

/** Tanggal + jam dalam waktu lokal perangkat, mis. "4 Des 2026, 05.00". */
export function formatTanggal(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return tanggalFormatter.format(date);
}

/** "0812-3456-789" -> "628123456789" untuk link wa.me. */
export function normalizeWaPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

/** Jam 00.00.00 pada hari LOKAL dari tanggal yang diberikan. */
export function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

/** Jam 23.59.59,999 pada hari LOKAL dari tanggal yang diberikan. */
export function endOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

/** Tanggal LOKAL dalam format YYMMDD, mis. 4 Desember 2026 -> "261204". */
export function localDateKey(date: Date): string {
  const yy = String(date.getFullYear() % 100).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yy}${mm}${dd}`;
}

const qtyFormatter = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 });

/** Jumlah stok untuk ditampilkan: 2.5 -> "2,5", 1000 -> "1.000". */
export function formatQty(value: number): string {
  return qtyFormatter.format(value);
}

/** Jumlah stok untuk diisikan ke kolom input: 2.5 -> "2,5", 1000 -> "1000" (tanpa pemisah ribuan). */
export function qtyToInput(value: number): string {
  return String(value).replace('.', ',');
}

/**
 * Membaca jumlah stok yang diketik. Koma dan titik sama-sama dianggap tanda desimal
 * ("2,5" dan "2.5" -> 2.5), paling banyak 3 angka di belakangnya. Tidak ada pemisah ribuan.
 * Mengembalikan null jika bukan angka yang benar.
 */
export function parseQty(text: string): number | null {
  const cleaned = text.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,3})?$/.test(cleaned)) return null;
  return Number(cleaned);
}

/** Seperti parseQty, tetapi menerima tanda + atau - di depan untuk penyesuaian stok. */
export function parseSignedQty(text: string): number | null {
  const trimmed = text.trim();
  const sign = trimmed.startsWith('-') ? -1 : 1;
  const value = parseQty(trimmed.replace(/^[+-]/, ''));
  return value === null ? null : sign * value;
}

const tanggalSajaFormatter = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });

/** Tanggal tanpa jam dalam waktu lokal, mis. "4 Des 2026". */
export function formatTanggalSaja(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return tanggalSajaFormatter.format(date);
}

/** Tanggal LOKAL untuk <input type="date">, mis. "2026-12-04". */
export function toDateInput(date: Date): string {
  const yyyy = String(date.getFullYear()).padStart(4, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/** Membaca nilai <input type="date"> ("2026-12-04") sebagai jam 00.00 LOKAL. null jika bukan tanggal yang benar. */
export function parseDateInput(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  // new Date(2026, 1, 31) bergeser ke Maret; tanggal seperti itu ditolak.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

export type ReportRangePreset = 'today' | 'yesterday' | 'last7' | 'month';

export interface DateRange {
  /** Jam 00.00.00 hari pertama (waktu lokal). */
  start: Date;
  /** Jam 23.59.59,999 hari terakhir (waktu lokal). */
  end: Date;
}

/**
 * Rentang laporan dengan batas hari LOKAL (Aturan 8).
 * "7 Hari" = hari ini dan 6 hari sebelumnya. "Bulan Ini" = tanggal 1 sampai hari ini.
 */
export function getReportRange(preset: ReportRangePreset, now: Date): DateRange {
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();
  switch (preset) {
    case 'today':
      return { start: startOfLocalDay(now), end: endOfLocalDay(now) };
    case 'yesterday': {
      const yesterday = new Date(year, month, day - 1);
      return { start: startOfLocalDay(yesterday), end: endOfLocalDay(yesterday) };
    }
    case 'last7':
      return { start: new Date(year, month, day - 6), end: endOfLocalDay(now) };
    case 'month':
      return { start: new Date(year, month, 1), end: endOfLocalDay(now) };
  }
}

/** Rentang dari dua tanggal pilihan pengguna. Urutannya boleh terbalik. */
export function getCustomRange(from: Date, to: Date): DateRange {
  const [first, last] = from.getTime() <= to.getTime() ? [from, to] : [to, from];
  return { start: startOfLocalDay(first), end: endOfLocalDay(last) };
}
