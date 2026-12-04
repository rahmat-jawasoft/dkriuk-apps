import { useLiveQuery } from 'dexie-react-hooks';
import { CircleCheck, Wallet, X } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { CurrencyInput } from '../components/CurrencyInput';
import { useToast } from '../components/Toast';
import { useSession } from '../context/SessionContext';
import { ActionError, closeShift, getOpenShift, openShift } from '../db/actions';
import { db } from '../db/dexie';
import { calculateCashDiff, calculateExpectedDrawerCash } from '../lib/calculations';
import { formatRupiah, formatTanggal } from '../lib/format';
import type { Expense, Order, Shift } from '../types/models';

const NO_ORDERS: Order[] = [];
const NO_EXPENSES: Expense[] = [];

const PRIMARY_BUTTON =
  'min-h-12 w-full rounded-xl bg-orange-600 px-4 font-semibold text-white transition hover:bg-orange-700 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100';
const SECONDARY_BUTTON =
  'min-h-11 w-full rounded-xl bg-stone-100 px-4 font-medium text-stone-800 hover:bg-stone-200 disabled:opacity-50';
const DANGER_BUTTON =
  'min-h-11 w-full rounded-xl bg-red-600 px-4 font-semibold text-white hover:bg-red-700 disabled:opacity-50';
const FIELD =
  'min-h-12 w-full rounded-xl border border-stone-300 bg-white px-4 text-base text-stone-900 outline-none focus:border-orange-600 focus:ring-2 focus:ring-orange-200';

/** Kalimat selisih laci: negatif = kurang, positif = lebih, 0 = pas. */
function describeCashDiff(diff: number): string {
  if (diff === 0) return 'Pas, tidak ada selisih';
  return diff > 0 ? `Lebih ${formatRupiah(diff)}` : `Kurang ${formatRupiah(Math.abs(diff))}`;
}

function cashDiffStyle(diff: number): string {
  return diff < 0 ? 'bg-red-50 text-red-700 border-red-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200';
}

function LastClosedShiftCard({ shift }: { shift: Shift }) {
  const diff = shift.cash_diff ?? 0;
  return (
    <section className="mt-4 rounded-2xl border border-stone-200 bg-white p-4 shadow-xs" aria-label="Tutup kasir terakhir">
      <h3 className="font-bold">Tutup Kasir Terakhir</h3>
      <p className="mt-0.5 text-sm text-stone-600">
        {shift.cashier_name} • {formatTanggal(shift.closed_at ?? shift.updated_at)}
      </p>
      <dl className="mt-3 space-y-1 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-stone-600">Uang Tunai Seharusnya</dt>
          <dd className="font-bold tabular-nums">{formatRupiah(shift.closing_cash_expected ?? 0)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-stone-600">Uang di Laci Saat Dihitung</dt>
          <dd className="font-bold tabular-nums">{formatRupiah(shift.closing_cash_actual ?? 0)}</dd>
        </div>
      </dl>
      <p className={`mt-3 rounded-xl border px-3 py-2 text-sm font-bold tabular-nums ${cashDiffStyle(diff)}`}>
        {describeCashDiff(diff)}
      </p>
      {shift.notes !== '' && <p className="mt-2 text-sm text-stone-600">Catatan: {shift.notes}</p>}
    </section>
  );
}

function ClosedShiftView() {
  const { store, staffList, activeStaff, setActiveStaffId } = useSession();
  const { showToast } = useToast();
  const cashierFieldId = useId();
  const cashFieldId = useId();
  const [chosenCashierId, setChosenCashierId] = useState<string | null>(null);
  const [openingCash, setOpeningCash] = useState(0);
  const [isBusy, setIsBusy] = useState(false);

  const lastClosedShift = useLiveQuery(
    () =>
      db.shifts
        .orderBy('opened_at')
        .reverse()
        .filter((shift) => shift.store_id === store.id && shift.status === 'closed')
        .first(),
    [store.id],
  );

  const cashier =
    staffList.find((staff) => staff.id === chosenCashierId) ?? activeStaff ?? staffList[0] ?? null;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isBusy || !cashier) return;
    setIsBusy(true);
    try {
      await openShift({
        storeId: store.id,
        cashierId: cashier.id,
        cashierName: cashier.name,
        openingCash,
      });
      if (cashier.id !== activeStaff?.id) setActiveStaffId(cashier.id);
      showToast('Kasir dibuka. Selamat berjualan!');
    } catch (error) {
      const alreadyOpen = error instanceof ActionError && error.code === 'SHIFT_SUDAH_DIBUKA';
      if (!alreadyOpen) console.error('Gagal membuka kasir', error);
      showToast(alreadyOpen ? 'Kasir sudah dibuka.' : 'Gagal membuka kasir. Coba lagi.', 'error');
      setIsBusy(false);
    }
  }

  return (
    <div className="pb-24">
      <h2 className="text-xl font-bold">Shift</h2>

      <form onSubmit={handleSubmit} className="mt-4 rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
        <div className="text-center">
          <div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl border border-amber-200 bg-amber-50 text-amber-800">
            <Wallet size={32} aria-hidden="true" />
          </div>
          <h3 className="mt-3 text-lg font-bold">Kasir Belum Dibuka</h3>
          <p className="mt-1 text-sm text-stone-600">Buka kasir dulu sebelum mulai jualan hari ini.</p>
        </div>

        <label htmlFor={cashierFieldId} className="mt-5 block text-sm font-semibold">
          Nama Kasir
        </label>
        <select
          id={cashierFieldId}
          value={cashier?.id ?? ''}
          onChange={(event) => setChosenCashierId(event.target.value)}
          disabled={staffList.length === 0}
          className={`mt-1 ${FIELD}`}
        >
          {staffList.length === 0 && <option value="">Belum ada kasir aktif</option>}
          {staffList.map((staff) => (
            <option key={staff.id} value={staff.id}>
              {staff.name}
            </option>
          ))}
        </select>

        <label htmlFor={cashFieldId} className="mt-4 block text-sm font-semibold">
          Uang Modal Awal di Laci
        </label>
        <div className="mt-1">
          <CurrencyInput id={cashFieldId} value={openingCash} onChange={setOpeningCash} />
        </div>
        <p className="mt-1 text-sm text-stone-600">Uang kembalian yang disiapkan sebelum jualan</p>

        <button type="submit" disabled={isBusy || !cashier} className={`mt-5 ${PRIMARY_BUTTON}`}>
          {isBusy ? 'Membuka kasir...' : 'Buka Kasir Hari Ini'}
        </button>
      </form>

      {lastClosedShift && <LastClosedShiftCard shift={lastClosedShift} />}
    </div>
  );
}

function StatCard({ label, value, note }: { label: string; value: number; note?: string }) {
  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-3 shadow-xs">
      <p className="text-xs text-stone-600">{label}</p>
      <p className="mt-1 font-bold tabular-nums">{formatRupiah(value)}</p>
      {note && <p className="mt-0.5 text-[11px] text-stone-600 tabular-nums">{note}</p>}
    </div>
  );
}

interface CloseShiftSheetProps {
  shift: Shift;
  closingCashExpected: number;
  onClose: () => void;
}

function CloseShiftSheet({ shift, closingCashExpected, onClose }: CloseShiftSheetProps) {
  const { showToast } = useToast();
  const titleId = useId();
  const cashFieldId = useId();
  const notesFieldId = useId();
  const [closingCashActual, setClosingCashActual] = useState(0);
  const [hasCounted, setHasCounted] = useState(false);
  const [notes, setNotes] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const diff = calculateCashDiff(closingCashActual, closingCashExpected);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isBusy || !hasCounted) return;
    setIsBusy(true);
    try {
      const closed = await closeShift({ shiftId: shift.id, closingCashActual, notes });
      showToast(`Kasir ditutup. ${describeCashDiff(closed.cash_diff ?? 0)}.`);
      onClose();
    } catch (error) {
      console.error('Gagal menutup kasir', error);
      showToast('Gagal menutup kasir. Coba lagi.', 'error');
      setIsBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={handleSubmit}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-lg font-bold">
            Tutup Kasir &amp; Hitung Laci
          </h2>
          <button
            type="button"
            aria-label="Tutup"
            onClick={onClose}
            className="grid h-11 w-11 place-items-center rounded-xl text-stone-600 hover:bg-stone-100"
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>

        <div className="mt-3 rounded-xl border border-stone-200 bg-stone-100 p-3">
          <p className="text-sm text-stone-600">Uang Tunai Seharusnya</p>
          <p className="text-xl font-bold tabular-nums">{formatRupiah(closingCashExpected)}</p>
          <p className="text-xs text-stone-600">Modal awal + jual tunai − belanja dari laci</p>
        </div>

        <label htmlFor={cashFieldId} className="mt-4 block text-sm font-semibold">
          Uang Tunai di Laci Sekarang
        </label>
        <div className="mt-1">
          <CurrencyInput
            id={cashFieldId}
            value={closingCashActual}
            autoFocus
            onChange={(value) => {
              setClosingCashActual(value);
              setHasCounted(true);
            }}
          />
        </div>
        <p className="mt-1 text-sm text-stone-600">Hitung semua uang kertas dan koin di laci, lalu ketik jumlahnya.</p>

        {hasCounted && (
          <p role="status" className={`mt-3 rounded-xl border px-3 py-2 font-bold tabular-nums ${cashDiffStyle(diff)}`}>
            {describeCashDiff(diff)}
          </p>
        )}

        <label htmlFor={notesFieldId} className="mt-4 block text-sm font-semibold">
          Catatan <span className="font-normal text-stone-600">(boleh kosong)</span>
        </label>
        <textarea
          id={notesFieldId}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          rows={2}
          maxLength={300}
          placeholder="Contoh: kurang 5 ribu karena salah kembalian"
          className={`mt-1 py-2 ${FIELD}`}
        />

        <div className="mt-5 grid grid-cols-2 gap-3">
          <button type="button" onClick={onClose} disabled={isBusy} className={SECONDARY_BUTTON}>
            Batal
          </button>
          <button type="submit" disabled={isBusy || !hasCounted} className={DANGER_BUTTON}>
            {isBusy ? 'Menutup...' : 'Tutup Kasir'}
          </button>
        </div>
      </form>
    </div>
  );
}

function OpenShiftView({ shift }: { shift: Shift }) {
  const [isCloseSheetOpen, setIsCloseSheetOpen] = useState(false);

  const orders = useLiveQuery(() => db.orders.where('shift_id').equals(shift.id).toArray(), [shift.id], NO_ORDERS);
  const expenses = useLiveQuery(
    () => db.expenses.where('shift_id').equals(shift.id).toArray(),
    [shift.id],
    NO_EXPENSES,
  );

  const { penjualanTunai, pengeluaranDariLaci, closingCashExpected } = calculateExpectedDrawerCash(
    shift,
    orders,
    expenses,
  );
  let penjualanQris = 0;
  let penjualanOjol = 0;
  for (const order of orders) {
    if (order.status !== 'completed') continue;
    if (order.payment_method === 'qris') penjualanQris += order.total_revenue;
    if (order.payment_method === 'ojol') penjualanOjol += order.total_revenue;
  }

  return (
    <div className="pb-24">
      <h2 className="text-xl font-bold">Shift</h2>

      <div className="mt-4 flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-700">
        <CircleCheck size={32} className="shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <h3 className="text-lg font-bold">Kasir Sedang Buka</h3>
          <p className="text-sm">
            {shift.cashier_name} • sejak {formatTanggal(shift.opened_at)}
          </p>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <StatCard label="Modal Awal" value={shift.opening_cash} />
        <StatCard label="Jual Tunai" value={penjualanTunai} />
        <StatCard
          label="Jual QRIS/Ojol"
          value={penjualanQris + penjualanOjol}
          note={`QRIS ${formatRupiah(penjualanQris)} • Ojol ${formatRupiah(penjualanOjol)}`}
        />
        <StatCard label="Belanja dari Laci" value={pengeluaranDariLaci} />
      </div>

      <div className="mt-3 rounded-2xl border border-orange-200 bg-orange-50 p-4">
        <p className="text-sm font-semibold text-stone-800">Uang Tunai Seharusnya</p>
        <p className="mt-1 text-3xl font-bold tabular-nums text-stone-900">{formatRupiah(closingCashExpected)}</p>
        <p className="mt-1 text-sm text-stone-600">Modal awal + jual tunai − belanja dari laci</p>
      </div>

      <button type="button" onClick={() => setIsCloseSheetOpen(true)} className={`mt-4 min-h-12 ${DANGER_BUTTON}`}>
        Tutup Kasir &amp; Hitung Laci
      </button>

      {isCloseSheetOpen && (
        <CloseShiftSheet
          shift={shift}
          closingCashExpected={closingCashExpected}
          onClose={() => setIsCloseSheetOpen(false)}
        />
      )}
    </div>
  );
}

export function ShiftPage() {
  const { store } = useSession();
  // undefined = masih membaca Dexie, null = kasir belum dibuka.
  const openShiftRecord = useLiveQuery(async () => (await getOpenShift(store.id)) ?? null, [store.id]);

  if (openShiftRecord === undefined) {
    return (
      <div className="pb-24">
        <h2 className="text-xl font-bold">Shift</h2>
        <p className="mt-4 text-stone-600">Memuat...</p>
      </div>
    );
  }

  return openShiftRecord ? <OpenShiftView shift={openShiftRecord} /> : <ClosedShiftView />;
}
