import { useLiveQuery } from 'dexie-react-hooks';
import { Download, ReceiptText, Search } from 'lucide-react';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { EmptyState } from '../components/EmptyState';
import { ReceiptModal } from '../components/ReceiptModal';
import { RevenueBarChart, TopItemsChart } from '../components/ReportCharts';
import { OrderCard, describeItems } from '../components/ReportOrderCard';
import { MaterialsSpendCard, ProfitSummaryCard, SalesBreakdownCard } from '../components/ReportSummary';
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
  filterAndSortOrders,
  type HistorySort,
  type HistoryStatusFilter,
} from '../lib/reportHistory';
import {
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
import type { Expense, Order } from '../types/models';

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
const SECONDARY_BUTTON = 'btn btn-secondary';
const FIELD = 'field';

const VOID_ERROR_MESSAGES: Partial<Record<ActionErrorCode, string>> = {
  ALASAN_KOSONG: 'Isi dulu alasan dibatalkan.',
  PESANAN_SUDAH_DIBATALKAN: 'Pesanan ini sudah dibatalkan.',
  PESANAN_TIDAK_DITEMUKAN: 'Pesanan tidak ditemukan.',
};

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
        <div className="mt-3 rounded-xl border border-line bg-surface-muted p-3">
          <div className="flex items-baseline justify-between gap-3">
            <p className="font-semibold tabular-nums">{order.order_number}</p>
            <p className="text-xl font-bold tabular-nums">{formatRupiah(order.total_revenue)}</p>
          </div>
          <p className="mt-1 text-sm text-muted">
            {formatTanggal(order.created_at)} • {PAYMENT_METHOD_LABELS[order.payment_method]}
          </p>
          <p className="mt-1 text-sm break-words text-muted">{describeItems(order)}</p>
        </div>

        {isShiftClosed && (
          <p className="alert alert-warning mt-3 p-3">
            Pesanan ini dari kasir yang sudah ditutup. Catatan uang laci saat tutup kasir itu <strong>tidak diubah otomatis</strong>.
          </p>
        )}
        {!isShiftClosed && order.payment_method === 'cash' && (
          <p className="alert alert-warning mt-3 p-3">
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
          <p role="alert" className="alert alert-danger mt-3">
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
            className="btn btn-danger px-2 whitespace-nowrap"
          >
            {isBusy ? 'Membatalkan...' : 'Batalkan Pesanan'}
          </button>
        </div>
      </form>
    </Sheet>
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
  const historySearchId = useId();
  const historyStatusId = useId();
  const historySortId = useId();

  // "Sekarang" diambil sekali saat halaman dibuka; halaman ini dipasang ulang tiap kali tab Laporan dibuka.
  const [now] = useState(() => new Date());
  const today = toDateInput(now);
  const [rangeKey, setRangeKey] = useState<RangeKey>('today');
  const [fromText, setFromText] = useState(today);
  const [toText, setToText] = useState(today);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [historySearch, setHistorySearch] = useState('');
  const [historyStatus, setHistoryStatus] = useState<HistoryStatusFilter>('all');
  const [historySort, setHistorySort] = useState<HistorySort>('newest');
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

  const historyOrders = useMemo(
    () => filterAndSortOrders(orders, { search: historySearch, status: historyStatus, sort: historySort }),
    [orders, historySearch, historyStatus, historySort],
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
    <div className="page-shell">
      <h2 className="page-title">Laporan</h2>

      <div role="radiogroup" aria-label="Rentang tanggal" className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {RANGE_PILLS.map(({ key, label }) => {
          const isSelected = key === rangeKey;
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => selectRange(key)}
              className={`chip ${isSelected ? 'chip-active' : ''}`}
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

      <p className="mt-4 text-sm font-semibold text-muted" aria-live="polite">
        {rangeLabel}
      </p>

      <div className="mt-2">
        <ProfitSummaryCard summary={summary} completedCount={breakdown.completedCount} />
      </div>

      <section className="mt-3" aria-label="Grafik Laporan">
        <div className="grid gap-3 sm:grid-cols-2">
          <RevenueBarChart title={isSingleDay ? 'Omzet per Jam' : 'Omzet per Hari'} buckets={revenueBuckets} />
          <TopItemsChart items={topItems} />
        </div>
      </section>

      <div className="mt-3 grid gap-3">
        <MaterialsSpendCard amount={summary.belanjaBahanBaku} />
        <SalesBreakdownCard breakdown={breakdown} />
      </div>

      <button
        type="button"
        onClick={handleDownload}
        disabled={!range || !hasData}
        className={`mt-4 flex w-full ${SECONDARY_BUTTON}`}
      >
        <Download size={18} aria-hidden="true" />
        Unduh Laporan CSV
      </button>

      <h3 className="section-title mt-6">
        Riwayat Transaksi{' '}
        <span className="font-normal text-muted">
          ({historyOrders.length === orders.length ? orders.length : `${historyOrders.length} dari ${orders.length}`})
        </span>
      </h3>
      {breakdown.voidedCount > 0 && <p className="text-sm text-muted">{breakdown.voidedCount} di antaranya dibatalkan.</p>}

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
          <div className="mt-2 space-y-2">
            <div className="relative">
              <Search
                size={18}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-subtle"
                aria-hidden="true"
              />
              <label htmlFor={historySearchId} className="sr-only">
                Cari transaksi
              </label>
              <input
                id={historySearchId}
                type="search"
                value={historySearch}
                onChange={(event) => {
                  setHistorySearch(event.target.value);
                  setVisibleCount(PAGE_SIZE);
                }}
                placeholder="Cari nomor, menu, kasir..."
                autoComplete="off"
                className="field pr-3 pl-10"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor={historyStatusId} className="sr-only">
                  Filter status transaksi
                </label>
                <select
                  id={historyStatusId}
                  value={historyStatus}
                  onChange={(event) => {
                    setHistoryStatus(event.target.value as HistoryStatusFilter);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className="field text-sm"
                >
                  <option value="all">Semua Status</option>
                  <option value="completed">Selesai</option>
                  <option value="voided">Dibatalkan</option>
                </select>
              </div>
              <div>
                <label htmlFor={historySortId} className="sr-only">
                  Urutkan transaksi
                </label>
                <select
                  id={historySortId}
                  value={historySort}
                  onChange={(event) => {
                    setHistorySort(event.target.value as HistorySort);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className="field text-sm"
                >
                  <option value="newest">Terbaru</option>
                  <option value="oldest">Terlama</option>
                  <option value="highest">Total Tertinggi</option>
                  <option value="lowest">Total Terendah</option>
                </select>
              </div>
            </div>
          </div>

          {historyOrders.length === 0 ? (
            <p className="card mt-3 text-center text-sm text-muted">
              Tidak ada transaksi yang cocok dengan pencarian atau filter.
            </p>
          ) : (
            <>
              <ul className="mt-3 space-y-3">
                {historyOrders.slice(0, visibleCount).map((order) => (
                  <OrderCard
                    key={order.id}
                    order={order}
                    onVoid={() => setVoidTarget(order)}
                    onShowReceipt={() => setReceiptOrder(order)}
                  />
                ))}
              </ul>
              {historyOrders.length > visibleCount && (
                <button
                  type="button"
                  onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
                  className={`mt-3 w-full ${SECONDARY_BUTTON}`}
                >
                  Tampilkan {Math.min(PAGE_SIZE, historyOrders.length - visibleCount)} Lagi
                </button>
              )}
            </>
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
