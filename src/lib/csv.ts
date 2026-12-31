import type { Expense, ExpenseCategory, Order } from '../types/models';
import { getEffectivePaymentMethod, type FinanceSummary, type SalesBreakdown } from './calculations';
import { CHANNEL_LABELS, localDateKey, PAYMENT_METHOD_LABELS, toDateInput, type DateRange } from './format';

export type CsvCell = string | number;

const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  bahan_baku: 'Belanja Bahan Baku',
  operasional: 'Operasional',
  gaji: 'Gaji',
  lainnya: 'Lainnya',
};

/**
 * CSV Formula Injection Guard: teks yang diawali = + - @ tab atau enter diberi awalan ' supaya
 * Excel tidak menjalankannya sebagai rumus (mis. nama menu atau catatan "=HYPERLINK(...)").
 * Nilai bertipe number berasal dari hitungan aplikasi sendiri, bukan ketikan pengguna, jadi ditulis apa adanya
 * supaya angka negatif tetap terbaca sebagai angka di Excel.
 */
export function sanitizeCsvCell(value: CsvCell): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/** Sel siap tulis: disanitasi, lalu diapit tanda kutip jika berisi koma, tanda kutip, atau baris baru. */
export function toCsvCell(value: CsvCell): string {
  const text = sanitizeCsvCell(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: readonly (readonly CsvCell[])[]): string {
  return rows.map((row) => row.map(toCsvCell).join(',')).join('\r\n');
}

/** Tanggal dan jam LOKAL yang bisa diurutkan di Excel, mis. "2026-12-04 16:59". */
function toLocalDateTime(iso: string): string {
  const date = new Date(iso);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${toDateInput(date)} ${hh}:${mm}`;
}

/** Semua item satu pesanan dalam satu sel, mis. "2x Ayam Krispi (Dada, Sambal Bawang) [sambal dipisah]; 1x Es Teh". */
function describeItems(order: Pick<Order, 'items' | 'extra_sauce'>): string {
  const items = order.items
    .map((item) => {
      const options = [item.variant_name, item.sambal_option].filter(Boolean).join(', ');
      return `${item.qty}x ${item.name}${options !== '' ? ` (${options})` : ''}${item.note !== '' ? ` [${item.note}]` : ''}`;
    })
    .join('; ');
  return order.extra_sauce === true ? `${items} [Saus Lebih]` : items;
}

export interface ReportCsvInput {
  storeName: string;
  range: DateRange;
  summary: FinanceSummary;
  breakdown: SalesBreakdown;
  orders: readonly Order[];
  expenses: readonly Expense[];
}

/** Isi file laporan: ringkasan keuangan, rekap per cara bayar dan saluran, daftar transaksi, dan daftar belanja. */
export function buildReportCsv({ storeName, range, summary, breakdown, orders, expenses }: ReportCsvInput): string {
  const rows: CsvCell[][] = [
    ['Laporan', storeName],
    ['Periode', `${toDateInput(range.start)} s.d. ${toDateInput(range.end)}`],
    [],
    ['RINGKASAN'],
    ['Omzet Kotor', summary.omzetKotor],
    ['Total Modal (HPP)', summary.totalHpp],
    ['Untung Kotor', summary.labaKotor],
    ['Potongan Komisi Ojol', summary.komisiOjol],
    ['Beban Operasional', summary.bebanOperasional],
    ['Estimasi Untung Bersih', summary.estimasiLabaBersih],
    ['Belanja Bahan Baku (arus kas)', summary.belanjaBahanBaku],
    ['Pesanan Selesai', breakdown.completedCount],
    ['Pesanan Dibatalkan', breakdown.voidedCount],
    [],
    ['PER CARA BAYAR'],
    ['Cara Bayar', 'Jumlah Pesanan', 'Omzet'],
  ];
  for (const method of ['cash', 'qris', 'ojol'] as const) {
    rows.push([PAYMENT_METHOD_LABELS[method], breakdown.byPaymentMethod[method].count, breakdown.byPaymentMethod[method].total]);
  }

  rows.push([], ['PER SALURAN'], ['Saluran', 'Jumlah Pesanan', 'Omzet']);
  for (const channel of ['dine_in', 'takeaway', 'gofood', 'grabfood', 'shopeefood'] as const) {
    rows.push([CHANNEL_LABELS[channel], breakdown.byChannel[channel].count, breakdown.byChannel[channel].total]);
  }

  rows.push(
    [],
    ['TRANSAKSI'],
    [
      'No. Pesanan',
      'Tanggal',
      'Saluran',
      'Cara Bayar',
      'Status',
      'Kasir',
      'Item',
      'Total',
      'Modal (HPP)',
      'Potongan Komisi',
      'Tunai Diterima',
      'Kembalian',
      'Alasan Batal',
    ],
  );
  for (const order of orders) {
    rows.push([
      order.order_number,
      toLocalDateTime(order.created_at),
      CHANNEL_LABELS[order.channel],
      PAYMENT_METHOD_LABELS[getEffectivePaymentMethod(order)],
      order.status === 'voided' ? 'Dibatalkan' : 'Selesai',
      order.cashier_name,
      describeItems(order),
      order.total_revenue,
      order.total_hpp,
      order.commission_amount,
      order.cash_received,
      order.change_amount,
      order.void_reason ?? '',
    ]);
  }

  rows.push([], ['BELANJA'], ['Tanggal', 'Nama Belanja', 'Jenis', 'Nominal', 'Dari Laci Kasir', 'Dicatat Oleh']);
  for (const expense of expenses) {
    rows.push([
      toLocalDateTime(expense.created_at),
      expense.title,
      EXPENSE_CATEGORY_LABELS[expense.category],
      expense.amount,
      expense.paid_from_drawer ? 'Ya' : 'Tidak',
      expense.created_by,
    ]);
  }

  return toCsv(rows);
}

/** Nama file memakai tanggal LOKAL rentangnya, mis. laporan-kiosku-261201-261204.csv. */
export function reportFileName(range: DateRange): string {
  const from = localDateKey(range.start);
  const to = localDateKey(range.end);
  return `laporan-kiosku-${from === to ? from : `${from}-${to}`}.csv`;
}

/** Mengunduh teks CSV lewat browser. Awalan BOM membuat Excel membaca huruf sebagai UTF-8. */
export function downloadCsv(fileName: string, csv: string): void {
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
