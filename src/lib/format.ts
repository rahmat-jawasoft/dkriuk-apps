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
