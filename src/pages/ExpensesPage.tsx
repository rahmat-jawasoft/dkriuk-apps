import { useLiveQuery } from 'dexie-react-hooks';
import { Plus, ShoppingBasket } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { CurrencyInput } from '../components/CurrencyInput';
import { EmptyState } from '../components/EmptyState';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { useSession } from '../context/SessionContext';
import { ActionError, addExpense, getOpenShift } from '../db/actions';
import { db } from '../db/dexie';
import { endOfLocalDay, formatRupiah, formatTanggal, startOfLocalDay } from '../lib/format';
import type { Expense, ExpenseCategory } from '../types/models';

const NO_EXPENSES: Expense[] = [];

const CATEGORIES: { key: ExpenseCategory; label: string; hint: string; badge: string }[] = [
  {
    key: 'bahan_baku',
    label: 'Belanja Bahan Baku',
    hint: 'Ayam, tepung, minyak, sambal, kemasan',
    badge: 'bg-brand-soft text-brand-ink border-brand-border',
  },
  {
    key: 'operasional',
    label: 'Operasional',
    hint: 'Gas, listrik, sewa tempat, parkir',
    badge: 'bg-surface-muted text-ink-muted border-line',
  },
  {
    key: 'gaji',
    label: 'Gaji',
    hint: 'Upah karyawan atau kasir',
    badge: 'bg-surface-muted text-ink-muted border-line',
  },
  {
    key: 'lainnya',
    label: 'Lainnya',
    hint: 'Pengeluaran lain di luar tiga jenis di atas',
    badge: 'bg-surface-muted text-ink-muted border-line',
  },
];

const CATEGORY_BY_KEY = new Map(CATEGORIES.map((category) => [category.key, category]));

const PRIMARY_BUTTON = 'btn btn-primary w-full min-h-12';
const SECONDARY_BUTTON = 'btn btn-secondary w-full';
const FIELD = 'field';

interface ExpenseFormSheetProps {
  hasOpenShift: boolean;
  onClose: () => void;
}

function ExpenseFormSheet({ hasOpenShift, onClose }: ExpenseFormSheetProps) {
  const { store, activeStaff } = useSession();
  const { showToast } = useToast();
  const nameFieldId = useId();
  const amountFieldId = useId();
  const drawerFieldId = useId();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('bahan_baku');
  const [amount, setAmount] = useState(0);
  const [paidFromDrawer, setPaidFromDrawer] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  const canSave = title.trim() !== '' && amount > 0;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isBusy || !canSave) return;
    setIsBusy(true);
    try {
      const expense = await addExpense({
        storeId: store.id,
        category,
        title,
        amount,
        paidFromDrawer: hasOpenShift && paidFromDrawer,
        createdBy: activeStaff?.name ?? '-',
      });
      showToast(`"${expense.title}" ${formatRupiah(expense.amount)} tersimpan`);
      onClose();
    } catch (error) {
      let message = 'Gagal menyimpan. Coba lagi.';
      if (error instanceof ActionError && error.code === 'NAMA_KOSONG') message = 'Isi dulu nama belanjanya.';
      else if (error instanceof ActionError && error.code === 'NOMINAL_TIDAK_VALID') message = 'Isi dulu nominalnya.';
      else console.error('Gagal menyimpan pengeluaran', error);
      showToast(message, 'error');
      setIsBusy(false);
    }
  }

  return (
    <Sheet title="Catat Belanja / Pengeluaran" onClose={onClose}>
      <form onSubmit={handleSubmit}>
        <label htmlFor={nameFieldId} className="mt-3 block text-sm font-semibold">
          Nama Belanja
        </label>
        <input
          id={nameFieldId}
          type="text"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={80}
          autoFocus
          autoComplete="off"
          placeholder="Contoh: Beli ayam 15 kg"
          className={`mt-1 ${FIELD}`}
        />

        <fieldset className="mt-4">
          <legend className="text-sm font-semibold">Jenis Pengeluaran</legend>
          <div className="mt-1 space-y-2">
            {CATEGORIES.map((item) => {
              const isSelected = item.key === category;
              return (
                <label
                  key={item.key}
                  className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border px-4 py-2 transition-[background-color,border-color,transform] duration-150 active:scale-[0.99] ${
                    isSelected ? 'border-brand bg-brand-soft' : 'border-line bg-surface'
                  }`}
                >
                  <input
                    type="radio"
                    name="expense-category"
                    value={item.key}
                    checked={isSelected}
                    onChange={() => setCategory(item.key)}
                    className="h-5 w-5 shrink-0 accent-brand"
                  />
                  <span className="min-w-0">
                    <span className="block font-semibold">{item.label}</span>
                    <span className="block text-sm text-muted">{item.hint}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <label htmlFor={amountFieldId} className="mt-4 block text-sm font-semibold">
          Nominal
        </label>
        <div className="mt-1">
          <CurrencyInput id={amountFieldId} value={amount} onChange={setAmount} />
        </div>

        <label
          htmlFor={drawerFieldId}
          className={`mt-4 flex items-start gap-3 rounded-xl border border-line p-3 transition-colors duration-150 ${
            hasOpenShift ? 'cursor-pointer bg-surface' : 'bg-surface-muted'
          }`}
        >
          <input
            id={drawerFieldId}
            type="checkbox"
            checked={hasOpenShift && paidFromDrawer}
            disabled={!hasOpenShift}
            onChange={(event) => setPaidFromDrawer(event.target.checked)}
            className="mt-0.5 h-6 w-6 shrink-0 accent-brand"
          />
          <span className="min-w-0">
            <span className="block font-semibold">Ambil Uang dari Laci Kasir</span>
            <span className="block text-sm text-muted">
              {hasOpenShift
                ? 'Centang jika bayar pakai uang laci jualan hari ini'
                : 'Kasir belum dibuka, jadi belanja ini dicatat bukan dari uang laci.'}
            </span>
          </span>
        </label>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <button type="button" onClick={onClose} disabled={isBusy} className={SECONDARY_BUTTON}>
            Batal
          </button>
          <button type="submit" disabled={isBusy || !canSave} className={`min-h-11 ${PRIMARY_BUTTON}`}>
            {isBusy ? 'Menyimpan...' : 'Simpan'}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function ExpenseCard({ expense }: { expense: Expense }) {
  const category = CATEGORY_BY_KEY.get(expense.category);
  return (
    <li className="card">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 font-semibold break-words">{expense.title}</p>
        <p className="shrink-0 font-bold tabular-nums">{formatRupiah(expense.amount)}</p>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${category?.badge ?? ''}`}>
          {category?.label ?? expense.category}
        </span>
        {expense.paid_from_drawer && (
          <span className="rounded-full border border-warning-border bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning">
            Dari laci kasir
          </span>
        )}
      </div>
      <p className="mt-2 text-xs text-muted">
        {formatTanggal(expense.created_at)} • {expense.created_by}
      </p>
    </li>
  );
}

export function ExpensesPage() {
  const { store } = useSession();
  const [isFormOpen, setIsFormOpen] = useState(false);

  // undefined = masih membaca Dexie, null = kasir belum dibuka.
  const openShift = useLiveQuery(async () => (await getOpenShift(store.id)) ?? null, [store.id]);
  const openShiftId = openShift?.id ?? null;

  // Pengeluaran hari ini (batas hari LOKAL, Aturan 8) ditambah pengeluaran shift yang sedang buka
  // (shift bisa dibuka kemarin malam dan belum ditutup).
  const expenses = useLiveQuery(
    async () => {
      const now = new Date();
      const today = await db.expenses
        .where('created_at')
        .between(startOfLocalDay(now).toISOString(), endOfLocalDay(now).toISOString(), true, true)
        .filter((expense) => expense.store_id === store.id)
        .toArray();
      const ofOpenShift = openShiftId ? await db.expenses.where('shift_id').equals(openShiftId).toArray() : [];

      const byId = new Map<string, Expense>();
      for (const expense of [...today, ...ofOpenShift]) byId.set(expense.id, expense);
      return [...byId.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    [store.id, openShiftId],
    NO_EXPENSES,
  );

  const total = expenses.reduce((sum, expense) => sum + expense.amount, 0);
  const totalFromDrawer = expenses.reduce((sum, expense) => sum + (expense.paid_from_drawer ? expense.amount : 0), 0);
  const totalByCategory = CATEGORIES.map((category) => ({
    ...category,
    total: expenses.reduce((sum, expense) => sum + (expense.category === category.key ? expense.amount : 0), 0),
  })).filter((category) => category.total > 0);

  return (
    <div className="page-shell-with-fab">
      <h2 className="page-title">Belanja</h2>

      <section className="card mt-4" aria-label="Ringkasan belanja hari ini">
        <p className="text-sm text-muted">Total Belanja Hari Ini</p>
        <p className="mt-1 text-2xl font-bold tabular-nums">{formatRupiah(total)}</p>
        {totalByCategory.length > 0 && (
          <dl className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
            {totalByCategory.map((category) => (
              <div key={category.key} className="flex justify-between gap-3">
                <dt className="text-muted">{category.label}</dt>
                <dd className="font-bold tabular-nums">{formatRupiah(category.total)}</dd>
              </div>
            ))}
            {totalFromDrawer > 0 && (
              <div className="flex justify-between gap-3 border-t border-line pt-2">
                <dt className="text-muted">Diambil dari laci kasir</dt>
                <dd className="font-bold tabular-nums">{formatRupiah(totalFromDrawer)}</dd>
              </div>
            )}
          </dl>
        )}
      </section>

      {expenses.length === 0 ? (
        <div className="mt-3">
          <EmptyState
            icon={ShoppingBasket}
            title="Belum ada belanja hari ini"
            description="Catat tiap kali beli bahan atau keluar uang, supaya untung terhitung benar."
            action={
              <button type="button" onClick={() => setIsFormOpen(true)} className={SECONDARY_BUTTON}>
                Catat Belanja
              </button>
            }
          />
        </div>
      ) : (
        <ul className="mt-3 space-y-3">
          {expenses.map((expense) => (
            <ExpenseCard key={expense.id} expense={expense} />
          ))}
        </ul>
      )}

      {/* Aksi utama di thumb zone: selalu terjangkau jempol di atas menu bawah. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 mx-auto flex max-w-lg justify-end px-4">
        <button
          type="button"
          onClick={() => setIsFormOpen(true)}
          aria-label="Catat Belanja / Pengeluaran"
          title="Catat Belanja / Pengeluaran"
          className="btn btn-primary pointer-events-auto h-14 w-14 rounded-full p-0 shadow-lg"
        >
          <Plus size={24} aria-hidden="true" />
        </button>
      </div>

      {isFormOpen && <ExpenseFormSheet hasOpenShift={openShift != null} onClose={() => setIsFormOpen(false)} />}
    </div>
  );
}
