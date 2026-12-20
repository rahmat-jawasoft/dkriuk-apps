import { useLiveQuery } from 'dexie-react-hooks';
import { Download, ReceiptText } from 'lucide-react';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { EmptyState } from '../components/EmptyState';
import { ReceiptModal } from '../components/ReceiptModal';
import { RevenueBarChart, TopItemsChart } from '../components/ReportCharts';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { useSession } from '../context/SessionContext';
import { ActionError, voidOrder, type ActionErrorCode } from '../db/actions';
import { db } from '../db/dexie';
import {
  calculateFinanceSummary,
  groupRevenueByDay,
  groupRevenueByHour,
  summarizeSales,
  summarizeTopItems,
} from '../lib/calculations';
import { buildReportCsv, downloadCsv, reportFileName } from '../lib/csv';
import {
  CHANNEL_LABELS,
  formatRupiah,
  formatTanggal,
  formatTanggalSaja,
  getCustomRange,
  getReportRange,
  parseDateInput,
  PAYMENT_METHOD_LABELS,
  toDateInput,
  type ReportRangePreset,
} from '../lib/format';
import type { Expense, Order, OrderChannel, PaymentMethod } from '../types/models';

const NO_ORDERS: Order[] = [];
const NO_EXPENSES: Expense[] = [];
/** Riwayat ditampilkan bertahap supaya "Bulan Ini" dengan ribuan pesanan tetap ringan di HP. */
const PAGE_SIZE = 30;

type RangeKey = ReportRangePreset | 'custom';

const RANGE_PILLS: { key: RangeKey; label: string }[] = [
  { key: 'today', label: 'Hari Ini' },
  { key: 'yesterday', label: 'Kemarin' },
  { key: 'last7', label: '7 Hari' },
  { key: 'month', label: 'Bulan Ini' },
  { key: 'custom', label: 'Pilih' },
];
const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'qris', 'ojol'];
const CHANNELS: OrderChannel[] = ['dine_in', 'takeaway', 'gofood', 'grabfood', 'shopeefood'];

const CARD = 'rounded-2xl border border-stone-200 bg-white p-4 shadow-xs';
const SECONDARY_BUTTON = 'min-h-11 rounded-xl bg-stone-100 px-4 font-medium text-stone-800 hover:bg-stone-200 disabled:opacity-50';
const FIELD =
  'min-h-12 w-full rounded-xl border border-stone-300 bg-white px-3 text-base text-stone-900 outline-none focus:border-orange-700 focus:ring-2 focus:ring-orange-200';

const VOID_ERROR_MESSAGES: Partial<Record<ActionErrorCode, string>> = {
  ALASAN_KOSONG: 'Isi dulu alasan dibatalkan.',
  PESANAN_SUDAH_DIBATALKAN: 'Pesanan ini sudah dibatalkan.',
  PESANAN_TIDAK_DITEMUKAN: 'Pesanan tidak ditemukan.',
};

/** Ringkasan isi pesanan dalam satu baris, mis. "2x Ayam Goreng Krispi, 1x Es Teh Manis". */
function describeItems(order: Order): string {
  return order.items.map((item) => `${item.qty}x ${item.name}`).join(', ');
}

interface VoidOrderSheetProps {
  order: Order;
  onClose: () => void;
}

function VoidOrderSheet({ order, onClose }: VoidOrderSheetProps) {
  const { showToast } = useToast();
  const reasonFieldId = useId();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const shift = useLiveQuery(() => db.shifts.get(order.shift_id), [order.shift_id]);
  const isShiftClosed = shift?.status === 'closed';

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isBusy || reason.trim() === '') return;
    setIsBusy(true);
    setError('');
    try {
      const voided = await voidOrder(order.id, reason);
      showToast(`Pesanan ${voided.order_number} dibatalkan. Stok dikembalikan.`);
      onClose();
    } catch (cause) {
      const message = cause instanceof ActionError ? VOID_ERROR_MESSAGES[cause.code] : undefined;
      if (!message) console.error('Gagal membatalkan pesanan', cause);
      setError(message ?? 'Gagal membatalkan pesanan. Coba lagi.');
      setIsBusy(false);
    }
  }

  return (
    <Sheet
      title="Batalkan Pesanan (Void)"
      description="Pesanan dibatalkan dan stok otomatis dikembalikan"
      onClose={onClose}
    >
      <form noValidate onSubmit={handleSubmit}>
        <div className="mt-3 rounded-xl border border-stone-200 bg-stone-100 p-3">
          <div className="flex items-baseline justify-between gap-3">
            <p className="font-semibold tabular-nums">{order.order_number}</p>
            <p className="text-xl font-bold tabular-nums">{formatRupiah(order.total_revenue)}</p>
          </div>
          <p className="mt-1 text-sm text-stone-600">
            {formatTanggal(order.created_at)} • {PAYMENT_METHOD_LABELS[order.payment_method]}
          </p>
          <p className="mt-1 text-sm break-words text-stone-600">{describeItems(order)}</p>
        </div>

        {isShiftClosed && (
          <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            Pesanan ini dari kasir yang sudah ditutup. Catatan uang laci saat tutup kasir itu <strong>tidak diubah otomatis</strong>.
          </p>
        )}
        {!isShiftClosed && order.payment_method === 'cash' && (
          <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            Kembalikan uang <strong className="tabular-nums">{formatRupiah(order.total_revenue)}</strong> ke pembeli. Uang Tunai
            Seharusnya di laci ikut berkurang.
          </p>
        )}

        <label htmlFor={reasonFieldId} className="mt-4 block text-sm font-semibold">
          Alasan Dibatalkan
        </label>
        <textarea
          id={reasonFieldId}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={2}
          maxLength={200}
          autoFocus
          placeholder="Contoh: salah input, pembeli batal"
          className={`mt-1 py-2 ${FIELD}`}
        />

        {error !== '' && (
          <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
            {error}
          </p>
        )}

        <div className="mt-5 grid grid-cols-2 gap-3">
          <button type="button" onClick={onClose} disabled={isBusy} className={SECONDARY_BUTTON}>
            Kembali
          </button>
          {/* px-2 + nowrap: dengan px-4 teks "Batalkan Pesanan" terpotong dua baris di layar 375px. */}
          <button
            type="submit"
            disabled={isBusy || reason.trim() === ''}
            className="min-h-11 rounded-xl bg-red-600 px-2 font-semibold whitespace-nowrap text-white hover:bg-red-700 disabled:opacity-50"
          >
            {isBusy ? 'Membatalkan...' : 'Batalkan Pesanan'}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function SummaryRow({ label, hint, value, strong }: { label: string; hint?: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-start justify-between gap-3 ${strong ? 'border-t border-stone-200 pt-2' : ''}`}>
      <dt className="min-w-0">
        <span className={strong ? 'font-bold' : 'text-stone-800'}>{label}</span>
        {hint && <span className="block text-xs text-stone-600">{hint}</span>}
      </dt>
      <dd className={`shrink-0 font-bold tabular-nums ${strong ? 'text-lg' : ''}`}>{value}</dd>
    </div>
  );
}

interface OrderCardProps {
  order: Order;
  onVoid: () => void;
  onShowReceipt: () => void;
}

function OrderCard({ order, onVoid, onShowReceipt }: OrderCardProps) {
  const isVoided = order.status === 'voided';
  return (
    <li className={CARD}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold tabular-nums">{order.order_number}</p>
          {(isVoided || order.extra_sauce === true) && (
            <span className="mt-1 flex flex-wrap gap-1">
              {isVoided && (
                <span className="inline-block rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
                  Dibatalkan
                </span>
              )}
              {order.extra_sauce === true && (
                <span className="inline-block rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                  Saus Lebih
                </span>
              )}
            </span>
          )}
        </div>
        <p className={`shrink-0 font-bold tabular-nums ${isVoided ? 'text-stone-500 line-through' : ''}`}>
          {formatRupiah(order.total_revenue)}
        </p>
      </div>
      <p className="mt-1 text-xs text-stone-600">
        {formatTanggal(order.created_at)} • {CHANNEL_LABELS[order.channel]} • {PAYMENT_METHOD_LABELS[order.payment_method]} •{' '}
        {order.cashier_name}
      </p>
      <p className="mt-1 line-clamp-2 text-sm break-words text-stone-800">{describeItems(order)}</p>
      {isVoided && order.void_reason && <p className="mt-1 text-sm break-words text-red-700">Alasan: {order.void_reason}</p>}

      <div className={`mt-3 grid gap-2 ${isVoided ? 'grid-cols-1' : 'grid-cols-2'}`}>
        <button type="button" onClick={onShowReceipt} aria-label={`Lihat struk ${order.order_number}`} className={SECONDARY_BUTTON}>
          Lihat Struk
        </button>
        {!isVoided && (
          <button
            type="button"
            onClick={onVoid}
            aria-label={`Batalkan pesanan ${order.order_number}`}
            className="min-h-11 rounded-xl border border-red-200 bg-red-50 px-4 font-semibold text-red-700 hover:bg-red-100"
          >
            Batalkan
          </button>
        )}
      </div>
    </li>
  );
}

interface ReportsPageProps {
  /** Pindah ke tab Kasir (dipakai tombol di keadaan kosong). */
  onGoToPos: () => void;
}

/** Laporan omzet dan untung, riwayat transaksi, batalkan pesanan, dan unduh CSV. Hanya terbuka dalam Mode Pemilik (lihat App.tsx). */
export function ReportsPage({ onGoToPos }: ReportsPageProps) {
  const { store } = useSession();
  const { showToast } = useToast();
  const fromFieldId = useId();
  const toFieldId = useId();

  // "Sekarang" diambil sekali saat halaman dibuka; halaman ini dipasang ulang tiap kali tab Laporan dibuka.
  const [now] = useState(() => new Date());
  const today = toDateInput(now);
  const [rangeKey, setRangeKey] = useState<RangeKey>('today');
  const [fromText, setFromText] = useState(today);
  const [toText, setToText] = useState(today);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [voidTarget, setVoidTarget] = useState<Order | null>(null);
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);

  // Semua batas hari memakai waktu LOKAL (Aturan 8). null = tanggal pilihan belum lengkap.
  const range = useMemo(() => {
    if (rangeKey !== 'custom') return getReportRange(rangeKey, now);
    const from = parseDateInput(fromText);
    const to = parseDateInput(toText);
    return from && to ? getCustomRange(from, to) : null;
  }, [rangeKey, now, fromText, toText]);
  const startIso = range?.start.toISOString() ?? null;
  const endIso = range?.end.toISOString() ?? null;

  const orders = useLiveQuery(
    async () => {
      if (!startIso || !endIso) return NO_ORDERS;
      const rows = await db.orders
        .where('created_at')
        .between(startIso, endIso, true, true)
        .filter((order) => order.store_id === store.id)
        .toArray();
      return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    [store.id, startIso, endIso],
    NO_ORDERS,
  );
  const expenses = useLiveQuery(
    async () => {
      if (!startIso || !endIso) return NO_EXPENSES;
      const rows = await db.expenses
        .where('created_at')
        .between(startIso, endIso, true, true)
        .filter((expense) => expense.store_id === store.id)
        .toArray();
      return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    [store.id, startIso, endIso],
    NO_EXPENSES,
  );

  const summary = useMemo(() => calculateFinanceSummary(orders, expenses), [orders, expenses]);
  const breakdown = useMemo(() => summarizeSales(orders), [orders]);
  // Satu hari menampilkan omzet per jam; rentang lebih panjang per hari lokal.
  const isSingleDay = range !== null && toDateInput(range.start) === toDateInput(range.end);
  const revenueBuckets = useMemo(
    () => (range === null ? [] : isSingleDay ? groupRevenueByHour(orders, range) : groupRevenueByDay(orders, range)),
    [orders, range, isSingleDay],
  );
  const topItems = useMemo(() => summarizeTopItems(orders, 5), [orders]);

  let rangeLabel = 'Pilih tanggal dulu';
  if (range) {
    const from = formatTanggalSaja(range.start);
    const to = formatTanggalSaja(range.end);
    rangeLabel = from === to ? from : `${from} – ${to}`;
  }
  const hasData = orders.length > 0 || expenses.length > 0;
  const isLoss = summary.estimasiLabaBersih < 0;

  function selectRange(key: RangeKey) {
    setRangeKey(key);
    setVisibleCount(PAGE_SIZE);
  }

  function handleDownload() {
    if (!range || !hasData) return;
    try {
      downloadCsv(reportFileName(range), buildReportCsv({ storeName: store.name, range, summary, breakdown, orders, expenses }));
      showToast('Laporan CSV diunduh');
    } catch (cause) {
      console.error('Gagal membuat laporan CSV', cause);
      showToast('Gagal membuat laporan. Coba lagi.', 'error');
    }
  }

  return (
    <div className="pb-[calc(6rem+env(safe-area-inset-bottom))]">
      <h2 className="text-2xl font-bold tracking-tight">Laporan</h2>

      <div role="radiogroup" aria-label="Rentang tanggal" className="-mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {RANGE_PILLS.map(({ key, label }) => {
          const isSelected = key === rangeKey;
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => selectRange(key)}
              className={`min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold whitespace-nowrap ${
                isSelected ? 'border-orange-700 bg-orange-700 text-white' : 'border-stone-200 bg-white text-stone-800'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {rangeKey === 'custom' && (
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={fromFieldId} className="block text-sm font-semibold">
              Dari Tanggal
            </label>
            <input
              id={fromFieldId}
              type="date"
              value={fromText}
              max={today}
              onChange={(event) => {
                setFromText(event.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
              className={`mt-1 ${FIELD}`}
            />
          </div>
          <div>
            <label htmlFor={toFieldId} className="block text-sm font-semibold">
              Sampai Tanggal
            </label>
            <input
              id={toFieldId}
              type="date"
              value={toText}
              max={today}
              onChange={(event) => {
                setToText(event.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
              className={`mt-1 ${FIELD}`}
            />
          </div>
        </div>
      )}

      <p className="mt-3 text-sm font-semibold text-stone-600" aria-live="polite">
        {rangeLabel}
      </p>

      <div className="mt-2 grid gap-3">
        <section className="rounded-2xl border border-stone-200 bg-white px-4 py-3 shadow-xs" aria-label="Omzet Kotor">
          <div className="flex items-baseline justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm text-stone-600">Omzet Kotor</p>
              <p className="text-xs text-stone-600">{breakdown.completedCount} pesanan selesai</p>
            </div>
            <p className="shrink-0 text-xl font-bold tabular-nums">{formatRupiah(summary.omzetKotor)}</p>
          </div>
        </section>
        <section
          className={`rounded-2xl border px-4 py-3 shadow-xs ${
            isLoss ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'
          }`}
          aria-label="Estimasi Untung Bersih"
        >
          <div className="flex items-baseline justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold">{isLoss ? 'Estimasi Rugi' : 'Estimasi Untung Bersih'}</p>
              <p className="text-xs">Setelah modal, komisi, dan beban</p>
            </div>
            <p className="shrink-0 text-2xl font-bold tabular-nums">{formatRupiah(Math.abs(summary.estimasiLabaBersih))}</p>
          </div>
        </section>
      </div>

      <section className="mt-3" aria-label="Grafik Laporan">
        <h3 className="font-bold">Grafik</h3>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <RevenueBarChart title={isSingleDay ? 'Omzet per Jam' : 'Omzet per Hari'} buckets={revenueBuckets} />
          <TopItemsChart items={topItems} />
        </div>
      </section>

      <section className={`mt-3 ${CARD}`} aria-label="Hitungan Untung">
        <h3 className="font-bold">Hitungan Untung</h3>
        <dl className="mt-2 space-y-2 text-sm">
          <SummaryRow label="Omzet Kotor" hint="Semua penjualan yang tidak dibatalkan" value={formatRupiah(summary.omzetKotor)} />
          <SummaryRow
            label="Total Modal (HPP)"
            hint="Perkiraan biaya bahan dari semua porsi terjual"
            value={formatRupiah(-summary.totalHpp)}
          />
          <SummaryRow label="Untung Kotor" value={formatRupiah(summary.labaKotor)} strong />
          <SummaryRow
            label="Potongan Komisi Ojol"
            hint="Bagian yang diambil GoFood/GrabFood/ShopeeFood dari tiap pesanan"
            value={formatRupiah(-summary.komisiOjol)}
          />
          <SummaryRow
            label="Beban Operasional"
            hint="Gas, gaji, dan pengeluaran lain selain bahan baku"
            value={formatRupiah(-summary.bebanOperasional)}
          />
          <SummaryRow label="Estimasi Untung Bersih" value={formatRupiah(summary.estimasiLabaBersih)} strong />
        </dl>
      </section>

      <section className={`mt-3 ${CARD}`} aria-label="Belanja Bahan Baku">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="font-bold text-stone-900">Belanja Bahan Baku</h3>
          <p className="shrink-0 text-lg font-bold tabular-nums text-stone-900">{formatRupiah(summary.belanjaBahanBaku)}</p>
        </div>
        <p className="mt-1 text-sm text-stone-600">
          Uang keluar untuk belanja bahan. Tidak dikurangkan lagi dari untung karena modal bahan sudah dihitung per porsi.
        </p>
      </section>

      <section className={`mt-3 ${CARD}`} aria-label="Rincian Pembayaran dan Saluran">
        <div className="grid gap-4 sm:grid-cols-2">
          <div aria-label="Per Cara Bayar">
            <h3 className="font-bold">Per Cara Bayar</h3>
            <dl className="mt-2 space-y-2 text-sm">
              {PAYMENT_METHODS.map((method) => (
                <SummaryRow
                  key={method}
                  label={PAYMENT_METHOD_LABELS[method]}
                  hint={`${breakdown.byPaymentMethod[method].count} pesanan`}
                  value={formatRupiah(breakdown.byPaymentMethod[method].total)}
                />
              ))}
            </dl>
          </div>
          <div className="border-t border-stone-200 pt-3 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4" aria-label="Per Saluran">
            <h3 className="font-bold">Per Saluran</h3>
            <dl className="mt-2 space-y-2 text-sm">
              {CHANNELS.map((channel) => (
                <SummaryRow
                  key={channel}
                  label={CHANNEL_LABELS[channel]}
                  hint={`${breakdown.byChannel[channel].count} pesanan`}
                  value={formatRupiah(breakdown.byChannel[channel].total)}
                />
              ))}
            </dl>
          </div>
        </div>
      </section>

      <button
        type="button"
        onClick={handleDownload}
        disabled={!range || !hasData}
        className={`mt-3 flex w-full items-center justify-center gap-2 ${SECONDARY_BUTTON}`}
      >
        <Download size={18} aria-hidden="true" />
        Unduh Laporan CSV
      </button>

      <h3 className="mt-6 font-bold">
        Riwayat Transaksi <span className="font-normal text-stone-600">({orders.length})</span>
      </h3>
      {breakdown.voidedCount > 0 && <p className="text-sm text-stone-600">{breakdown.voidedCount} di antaranya dibatalkan.</p>}

      {orders.length === 0 ? (
        <div className="mt-2">
          <EmptyState
            icon={ReceiptText}
            title="Belum ada pesanan"
            description={`Tidak ada pesanan pada ${range ? rangeLabel : 'tanggal ini'}.`}
            action={
              <button type="button" onClick={onGoToPos} className={`w-full ${SECONDARY_BUTTON}`}>
                Catat Pesanan di Kasir
              </button>
            }
          />
        </div>
      ) : (
        <>
          <ul className="mt-2 space-y-3">
            {orders.slice(0, visibleCount).map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                onVoid={() => setVoidTarget(order)}
                onShowReceipt={() => setReceiptOrder(order)}
              />
            ))}
          </ul>
          {orders.length > visibleCount && (
            <button
              type="button"
              onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
              className={`mt-3 w-full ${SECONDARY_BUTTON}`}
            >
              Tampilkan {Math.min(PAGE_SIZE, orders.length - visibleCount)} Lagi
            </button>
          )}
        </>
      )}

      {voidTarget && <VoidOrderSheet order={voidTarget} onClose={() => setVoidTarget(null)} />}
      {receiptOrder && (
        <ReceiptModal store={store} order={receiptOrder} closeLabel="Kembali ke Laporan" onClose={() => setReceiptOrder(null)} />
      )}
    </div>
  );
}
