import { useLiveQuery } from 'dexie-react-hooks';
import { History, Package, Plus, Search, Trash2, UtensilsCrossed, X } from 'lucide-react';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { CurrencyInput } from '../components/CurrencyInput';
import { EmptyState } from '../components/EmptyState';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { useSession } from '../context/SessionContext';
import {
  ActionError,
  adjustStock,
  deleteMenu,
  deleteStockItem,
  produceStockItem,
  saveCategory,
  saveMenu,
  saveStockItem,
  type ActionErrorCode,
} from '../db/actions';
import { db } from '../db/dexie';
import { roundQty } from '../lib/calculations';
import { formatQty, formatRupiah, formatTanggal, parseQty, parseSignedQty, qtyToInput } from '../lib/format';
import { buildStockHistory, stockMovementLabel, stockMovementNoteText } from '../lib/stockHistory';
import { buildProductionPlan, describeProductionProblem } from '../lib/stockProduction';
import {
  DEFAULT_STOCK_CATEGORIES,
  groupStockItems,
  normalizeStockCategory,
  STOCK_CATEGORY_MAX_LENGTH,
  UNCATEGORIZED_STOCK,
} from '../lib/stockCategories';
import type { Category, MenuItem, MenuStockLink, StockItem, StockMovement, StockType } from '../types/models';

/** Bahan terhapus disembunyikan dari daftar stok, pilihan resep, dan kasir. */
export function activeStockItems(items: readonly StockItem[]): StockItem[] {
  return items.filter((item) => item.is_deleted !== true);
}

/** Menu terhapus disembunyikan dari daftar menu & modal dan layar Kasir. */
export function activeMenuItems(items: readonly MenuItem[]): MenuItem[] {
  return items.filter((item) => item.is_deleted !== true);
}

/** Membuang tautan resep ke bahan yang sudah dihapus agar tidak tampil sebagai opsi kosong. */
export function visibleMenuStockLinks(
  links: readonly MenuStockLink[],
  items: readonly StockItem[],
): MenuStockLink[] {
  const availableIds = new Set(items.map((item) => item.id));
  return links.filter((link) => availableIds.has(link.stock_item_id)).map((link) => ({ ...link }));
}

/** Filter kategori kosong berarti semua kategori. */
export const ALL_STOCK_CATEGORIES = '';

export type StockStatus = 'ok' | 'low' | 'out' | 'inactive';
export type StockStatusFilter = 'all' | StockStatus;
export type StockTypeFilter = 'all' | StockType;

/** Kunci kategori sama dengan label kelompok di groupStockItems, tanpa membedakan kapital. */
export function stockCategoryKey(item: StockItem): string {
  return normalizeStockCategory(item.category_name)?.toLocaleLowerCase('id') ?? UNCATEGORIZED_STOCK.toLocaleLowerCase('id');
}

/** Status bahan mengikuti urutan badge di kartu stok. */
export function stockStatus(item: StockItem): StockStatus {
  if (!item.is_active) return 'inactive';
  if (item.current_qty <= 0) return 'out';
  if (item.current_qty <= item.min_alert_qty) return 'low';
  return 'ok';
}

export interface StockFilterOptions {
  search?: string;
  category?: string;
  status?: StockStatusFilter;
  type?: StockTypeFilter;
}

/** Menyaring bahan stok berdasarkan nama, kategori, status, dan jenis untuk ditampilkan di tab Stok Bahan. */
export function filterStockItems(items: readonly StockItem[], options: StockFilterOptions = {}): StockItem[] {
  const keyword = (options.search ?? '').trim().toLocaleLowerCase('id');
  const category = options.category ?? ALL_STOCK_CATEGORIES;
  const status = options.status ?? 'all';
  const type = options.type ?? 'all';
  return items.filter(
    (item) =>
      (category === ALL_STOCK_CATEGORIES || stockCategoryKey(item) === category) &&
      (status === 'all' || stockStatus(item) === status) &&
      (type === 'all' ||
        (type === 'finished'
          ? item.stock_type === 'finished'
          : item.stock_type !== 'finished' && item.is_packaging !== true)) &&
      (keyword === '' || item.name.toLocaleLowerCase('id').includes(keyword)),
  );
}

const NO_CATEGORIES: Category[] = [];
const NO_MENUS: MenuItem[] = [];
const NO_STOCK: StockItem[] = [];
const NO_MOVEMENTS: StockMovement[] = [];
const STOCK_UNITS = ['potong', 'ekor', 'kg', 'gram', 'pcs'];
const HISTORY_PAGE_SIZE = 20;

// Kelas dasar tidak memuat ukuran, lebar, atau padding. Varian di bawahnya menambahkan itu,
// supaya tidak ada dua kelas yang saling bertabrakan (mis. px-4 dan px-2) pada satu elemen.
const PRIMARY_BASE =
  'rounded-xl bg-orange-700 font-semibold text-white transition hover:bg-orange-800 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100';
const PRIMARY_BUTTON = `min-h-12 w-full px-4 ${PRIMARY_BASE}`;
const PRIMARY_BUTTON_SMALL = `min-h-11 w-full px-4 ${PRIMARY_BASE}`;
const SECONDARY_BASE = 'rounded-xl bg-stone-100 font-medium text-stone-800 hover:bg-stone-200 disabled:opacity-50';
const SECONDARY_BUTTON = `min-h-11 px-4 ${SECONDARY_BASE}`;
const FIELD_BASE =
  'min-h-12 rounded-xl border border-stone-300 bg-white text-stone-900 outline-none focus:border-orange-700 focus:ring-2 focus:ring-orange-200';
const FIELD = `w-full px-4 text-base ${FIELD_BASE}`;
const LABEL = 'block text-sm font-semibold';
const HINT = 'mt-1 text-sm text-stone-600';
const CARD_BASE = 'rounded-2xl border border-stone-200 bg-white shadow-xs';
const CARD = `p-4 ${CARD_BASE}`;

const ERROR_MESSAGES: Partial<Record<ActionErrorCode, string>> = {
  NAMA_KOSONG: 'Nama belum diisi.',
  NOMINAL_TIDAK_VALID: 'Harga atau modal tidak benar. Tambahan potongan tidak boleh membuat harga minus.',
  PILIHAN_TIDAK_VALID: 'Nama potongan atau sambal ada yang kosong atau kembar.',
  JUMLAH_TIDAK_VALID: 'Jumlah stok tidak benar. Contoh: 1 atau 2,5',
  STOK_TIDAK_CUKUP: 'Jumlah pengurangan melebihi stok yang ada.',
  STOK_TIDAK_DITEMUKAN: 'Bahan stok tidak ditemukan.',
  INVALID_STOCK_CATEGORY: `Nama kategori bahan maksimal ${STOCK_CATEGORY_MAX_LENGTH} karakter.`,
  KATEGORI_TIDAK_DITEMUKAN: 'Pilih kategori dulu.',
  MENU_TIDAK_DITEMUKAN: 'Menu tidak ditemukan.',
  RESEP_PRODUKSI_TIDAK_VALID: 'Resep produksi tidak benar. Pilih bahan mentah aktif dengan jumlah lebih dari 0.',
  PRODUKSI_TIDAK_DIDUKUNG: 'Bahan ini belum diatur sebagai stok jadi dengan resep produksi.',
};

function describeError(error: unknown, fallback: string): string {
  const message = error instanceof ActionError ? ERROR_MESSAGES[error.code] : undefined;
  if (!message) console.error(fallback, error);
  return message ?? fallback;
}

interface FormSheetProps {
  title: string;
  onClose: () => void;
  onSubmit?: (event: FormEvent) => void;
  children: ReactNode;
}

/** Bottom sheet berisi formulir, memakai perilaku dialog yang sama dengan popup lain. */
function FormSheet({ title, onClose, onSubmit, children }: FormSheetProps) {
  return (
    <Sheet title={title} onClose={onClose}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit?.(event);
        }}
      >
        {children}
      </form>
    </Sheet>
  );
}

function FormError({ message }: { message: string }) {
  if (message === '') return null;
  return (
    <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
      {message}
    </p>
  );
}

function SheetActions({ isBusy, saveLabel = 'Simpan', onClose }: { isBusy: boolean; saveLabel?: string; onClose: () => void }) {
  return (
    <div className="mt-5 grid grid-cols-2 gap-3">
      <button type="button" onClick={onClose} disabled={isBusy} className={SECONDARY_BUTTON}>
        Batal
      </button>
      <button type="submit" disabled={isBusy} className={PRIMARY_BUTTON_SMALL}>
        {isBusy ? 'Menyimpan...' : saveLabel}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab Menu & Modal
// ---------------------------------------------------------------------------

interface VariantRow {
  key: string;
  name: string;
  priceDelta: number;
  hppDelta: number;
}

interface StockLinkRow {
  key: string;
  stockItemId: string;
  qtyText: string;
}

interface MenuFormSheetProps {
  /** null = menu baru. */
  menu: MenuItem | null;
  categories: Category[];
  stockItems: StockItem[];
  onDelete: (menu: MenuItem) => void;
  onClose: () => void;
}

function MenuFormSheet({ menu, categories, stockItems, onDelete, onClose }: MenuFormSheetProps) {
  const { store } = useSession();
  const { showToast } = useToast();
  const ids = { name: useId(), category: useId(), direct: useId(), ojol: useId(), hpp: useId(), sambal: useId() };

  const selectableCategories = categories.filter((category) => category.is_active || category.id === menu?.category_id);
  const [name, setName] = useState(menu?.name ?? '');
  const [categoryId, setCategoryId] = useState(menu?.category_id ?? selectableCategories[0]?.id ?? '');
  const [priceDirect, setPriceDirect] = useState(menu?.price_direct ?? 0);
  const [priceOjol, setPriceOjol] = useState(menu?.price_ojol ?? 0);
  const [hpp, setHpp] = useState(menu?.hpp ?? 0);
  const [variants, setVariants] = useState<VariantRow[]>(() =>
    (menu?.variants ?? []).map((variant) => ({
      key: crypto.randomUUID(),
      name: variant.name,
      priceDelta: variant.price_delta,
      hppDelta: variant.hpp_delta,
    })),
  );
  const [sambalOptions, setSambalOptions] = useState<string[]>(menu?.sambal_options ?? []);
  const [sambalDraft, setSambalDraft] = useState('');
  const [stockLinks, setStockLinks] = useState<StockLinkRow[]>(() =>
    visibleMenuStockLinks(menu?.stock_links ?? [], stockItems).map((link) => ({
      key: crypto.randomUUID(),
      stockItemId: link.stock_item_id,
      qtyText: qtyToInput(link.qty),
    })),
  );
  const [isAvailable, setIsAvailable] = useState(menu?.is_available ?? true);
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const stockById = new Map(stockItems.map((stock) => [stock.id, stock]));
  const linkedIds = new Set(stockLinks.map((link) => link.stockItemId));
  const profitDirect = priceDirect - hpp;
  const profitOjol = priceOjol - hpp;

  function addSambal() {
    const option = sambalDraft.trim();
    if (option === '') return;
    if (sambalOptions.some((existing) => existing.toLowerCase() === option.toLowerCase())) {
      setError(`Sambal "${option}" sudah ada.`);
      return;
    }
    setSambalOptions((current) => [...current, option]);
    setSambalDraft('');
    setError('');
  }

  function addStockLink() {
    const firstFree = stockItems.find((stock) => stock.is_active && !linkedIds.has(stock.id));
    if (!firstFree) return;
    setStockLinks((current) => [...current, { key: crypto.randomUUID(), stockItemId: firstFree.id, qtyText: '1' }]);
  }

  async function handleSubmit() {
    if (isBusy) return;
    const parsedLinks = stockLinks.map((link) => ({ stock_item_id: link.stockItemId, qty: parseQty(link.qtyText) }));
    if (parsedLinks.some((link) => link.qty === null)) {
      setError(ERROR_MESSAGES.JUMLAH_TIDAK_VALID ?? '');
      return;
    }
    // Sambal yang sudah diketik tapi belum ditekan "Tambah" ikut disimpan.
    const draft = sambalDraft.trim();
    const allSambal = draft !== '' ? [...sambalOptions, draft] : sambalOptions;

    setIsBusy(true);
    setError('');
    try {
      const saved = await saveMenu({
        storeId: store.id,
        menuId: menu?.id,
        categoryId,
        name,
        priceDirect,
        priceOjol,
        hpp,
        variants: variants.map((row) => ({ name: row.name, price_delta: row.priceDelta, hpp_delta: row.hppDelta })),
        sambalOptions: allSambal,
        stockLinks: parsedLinks.map((link) => ({ stock_item_id: link.stock_item_id, qty: link.qty ?? 0 })),
        isAvailable,
      });
      showToast(`Menu "${saved.name}" tersimpan`);
      onClose();
    } catch (cause) {
      setError(describeError(cause, 'Gagal menyimpan menu. Coba lagi.'));
      setIsBusy(false);
    }
  }

  return (
    <FormSheet title={menu ? 'Ubah Menu' : 'Tambah Menu'} onClose={onClose} onSubmit={handleSubmit}>
      <label htmlFor={ids.name} className={`mt-3 ${LABEL}`}>
        Nama Menu
      </label>
      <input
        id={ids.name}
        type="text"
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={60}
        autoComplete="off"
        placeholder="Contoh: Ayam Goreng Krispi"
        className={`mt-1 ${FIELD}`}
      />

      <label htmlFor={ids.category} className={`mt-4 ${LABEL}`}>
        Kategori
      </label>
      <select id={ids.category} value={categoryId} onChange={(event) => setCategoryId(event.target.value)} className={`mt-1 ${FIELD}`}>
        {selectableCategories.length === 0 && <option value="">Belum ada kategori</option>}
        {selectableCategories.map((category) => (
          <option key={category.id} value={category.id}>
            {category.name}
            {category.is_active ? '' : ' (nonaktif)'}
          </option>
        ))}
      </select>

      <label htmlFor={ids.direct} className={`mt-4 ${LABEL}`}>
        Harga Langsung
      </label>
      <div className="mt-1">
        <CurrencyInput id={ids.direct} value={priceDirect} onChange={setPriceDirect} />
      </div>
      <p className={HINT}>Untuk Makan Sini dan Bungkus</p>

      <label htmlFor={ids.ojol} className={`mt-4 ${LABEL}`}>
        Harga Ojol
      </label>
      <div className="mt-1">
        <CurrencyInput id={ids.ojol} value={priceOjol} onChange={setPriceOjol} />
      </div>
      <p className={HINT}>Untuk GoFood, GrabFood, dan ShopeeFood</p>

      <label htmlFor={ids.hpp} className={`mt-4 ${LABEL}`}>
        Modal per Porsi (HPP)
      </label>
      <div className="mt-1">
        <CurrencyInput id={ids.hpp} value={hpp} onChange={setHpp} />
      </div>
      <p className={HINT}>Perkiraan biaya bahan 1 porsi untuk hitung untung</p>

      <div
        role="status"
        className={`mt-3 rounded-xl border px-3 py-2 text-sm font-semibold tabular-nums ${
          profitDirect < 0 ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'
        }`}
      >
        <p>
          {profitDirect < 0
            ? `Rugi ${formatRupiah(-profitDirect)} / porsi`
            : `Perkiraan Untung Kotor: ${formatRupiah(profitDirect)} / porsi`}
        </p>
        <p className="font-normal">
          Lewat ojol: {profitOjol < 0 ? `rugi ${formatRupiah(-profitOjol)}` : formatRupiah(profitOjol)} / porsi, sebelum
          potongan komisi
        </p>
      </div>

      <fieldset className="mt-5">
        <legend className={LABEL}>Pilihan Potongan</legend>
        <p className={HINT}>Contoh: Dada, Paha Atas, Sayap. Kosongkan jika menu ini tidak punya pilihan potongan.</p>
        <ul className="mt-2 space-y-3">
          {variants.map((row, index) => (
            <li key={row.key} className="rounded-xl border border-stone-200 p-3">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={row.name}
                  onChange={(event) =>
                    setVariants((current) => current.map((item) => (item.key === row.key ? { ...item, name: event.target.value } : item)))
                  }
                  maxLength={30}
                  autoComplete="off"
                  aria-label={`Nama potongan ${index + 1}`}
                  placeholder="Nama potongan"
                  className={FIELD}
                />
                <button
                  type="button"
                  aria-label={`Hapus potongan ${row.name || index + 1}`}
                  onClick={() => setVariants((current) => current.filter((item) => item.key !== row.key))}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-red-700 hover:bg-red-50"
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <div>
                  <p className="mb-1 text-xs text-stone-600">Tambahan harga</p>
                  <CurrencyInput
                    ariaLabel={`Tambahan harga potongan ${row.name || index + 1}`}
                    value={row.priceDelta}
                    onChange={(value) =>
                      setVariants((current) => current.map((item) => (item.key === row.key ? { ...item, priceDelta: value } : item)))
                    }
                  />
                </div>
                <div>
                  <p className="mb-1 text-xs text-stone-600">Tambahan modal</p>
                  <CurrencyInput
                    ariaLabel={`Tambahan modal potongan ${row.name || index + 1}`}
                    value={row.hppDelta}
                    onChange={(value) =>
                      setVariants((current) => current.map((item) => (item.key === row.key ? { ...item, hppDelta: value } : item)))
                    }
                  />
                </div>
              </div>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => setVariants((current) => [...current, { key: crypto.randomUUID(), name: '', priceDelta: 0, hppDelta: 0 }])}
          className={`mt-2 w-full ${SECONDARY_BUTTON}`}
        >
          + Tambah Potongan
        </button>
      </fieldset>

      <fieldset className="mt-5">
        <legend className={LABEL}>Pilihan Sambal</legend>
        {sambalOptions.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-2">
            {sambalOptions.map((option) => (
              <li key={option} className="flex items-center rounded-full border border-stone-200 bg-stone-100 pl-3 text-sm font-semibold">
                {option}
                <button
                  type="button"
                  aria-label={`Hapus sambal ${option}`}
                  onClick={() => setSambalOptions((current) => current.filter((item) => item !== option))}
                  className="grid h-9 w-9 place-items-center rounded-full text-stone-600 hover:bg-stone-200"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 flex gap-2">
          <input
            id={ids.sambal}
            type="text"
            value={sambalDraft}
            onChange={(event) => setSambalDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addSambal();
              }
            }}
            maxLength={30}
            autoComplete="off"
            aria-label="Nama sambal baru"
            placeholder="Contoh: Sambal Bawang"
            className={FIELD}
          />
          <button type="button" onClick={addSambal} className={`shrink-0 ${SECONDARY_BUTTON}`}>
            Tambah
          </button>
        </div>
      </fieldset>

      <fieldset className="mt-5">
        <legend className={LABEL}>Bahan Stok yang Berkurang</legend>
        <p className={HINT}>Tiap 1 porsi terjual, stok bahan di bawah ini berkurang otomatis.</p>
        <ul className="mt-2 space-y-2">
          {stockLinks.map((link, index) => {
            const stock = stockById.get(link.stockItemId);
            const available = stockItems.filter(item => item.id === link.stockItemId || (item.is_active && !linkedIds.has(item.id)));
            return (
              <li key={link.key} className="flex items-center gap-2">
                <select
                  value={link.stockItemId}
                  onChange={(event) =>
                    setStockLinks((current) =>
                      current.map((item) => (item.key === link.key ? { ...item, stockItemId: event.target.value } : item)),
                    )
                  }
                  aria-label={`Bahan stok ${index + 1}`}
                  className={`min-w-0 flex-1 px-2 text-base ${FIELD_BASE}`}
                >
                  {groupStockItems(available).map(({ label, items }) => (
                    <optgroup key={label} label={label}>
                      {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </optgroup>
                  ))}
                </select>
                <input
                  type="text"
                  inputMode="decimal"
                  value={link.qtyText}
                  onChange={(event) =>
                    setStockLinks((current) =>
                      current.map((item) => (item.key === link.key ? { ...item, qtyText: event.target.value } : item)),
                    )
                  }
                  aria-label={`Jumlah ${stock?.name ?? 'bahan'} per porsi`}
                  className={`w-16 shrink-0 px-2 text-center text-base tabular-nums ${FIELD_BASE}`}
                />
                <span className="w-12 shrink-0 truncate text-sm text-stone-600">{stock?.unit ?? ''}</span>
                <button
                  type="button"
                  aria-label={`Hapus bahan ${stock?.name ?? index + 1}`}
                  onClick={() => setStockLinks((current) => current.filter((item) => item.key !== link.key))}
                  className="grid h-11 w-9 shrink-0 place-items-center rounded-xl text-red-700 hover:bg-red-50"
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
        <button
          type="button"
          onClick={addStockLink}
          disabled={!stockItems.some((stock) => stock.is_active && !linkedIds.has(stock.id))}
          className={`mt-2 w-full ${SECONDARY_BUTTON}`}
        >
          + Tambah Bahan
        </button>
      </fieldset>

      <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-stone-200 p-3">
        <input
          type="checkbox"
          checked={isAvailable}
          onChange={(event) => setIsAvailable(event.target.checked)}
          className="mt-0.5 h-6 w-6 shrink-0 accent-orange-700"
        />
        <span>
          <span className="block font-semibold">Menu dijual</span>
          <span className="block text-sm text-stone-600">Hilangkan centang jika menu ini sedang tidak dijual.</span>
        </span>
      </label>

      <FormError message={error} />
      <SheetActions isBusy={isBusy} saveLabel="Simpan Menu" onClose={onClose} />
      {menu && (
        <button
          type="button"
          onClick={() => onDelete(menu)}
          disabled={isBusy}
          className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
        >
          <Trash2 size={18} aria-hidden="true" />
          Hapus Menu
        </button>
      )}
    </FormSheet>
  );
}

export function DeleteMenuSheet({
  menu,
  onConfirm,
  onClose,
}: {
  menu: MenuItem;
  onConfirm: (menu: MenuItem) => Promise<void>;
  onClose: () => void;
}) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleDelete() {
    if (isBusy) return;
    setIsBusy(true);
    setError('');
    try {
      await onConfirm(menu);
      onClose();
    } catch (cause) {
      setError(describeError(cause, 'Gagal menghapus menu. Coba lagi.'));
      setIsBusy(false);
    }
  }

  return (
    <Sheet title="Hapus Menu" dismissible={!isBusy} onClose={onClose}>
      <p className="mt-3 text-sm text-stone-700">
        Menu <strong>{menu.name}</strong> akan dihapus dari daftar menu dan layar Kasir. Transaksi, laporan, dan struk
        yang sudah tercatat tetap tersimpan.
      </p>
      <FormError message={error} />
      <div className="mt-5 grid grid-cols-2 gap-3">
        <button type="button" onClick={onClose} disabled={isBusy} className={SECONDARY_BUTTON}>
          Batal
        </button>
        <button
          type="button"
          onClick={() => void handleDelete()}
          disabled={isBusy}
          className="min-h-11 rounded-xl bg-red-700 px-4 font-semibold text-white transition hover:bg-red-800 disabled:opacity-50"
        >
          {isBusy ? 'Menghapus...' : 'Hapus'}
        </button>
      </div>
    </Sheet>
  );
}

function CategorySheet({ categories, onClose }: { categories: Category[]; onClose: () => void }) {
  const { store } = useSession();
  const { showToast } = useToast();
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [error, setError] = useState('');

  async function run(task: () => Promise<Category>, successMessage: (category: Category) => string): Promise<boolean> {
    try {
      const category = await task();
      setError('');
      showToast(successMessage(category));
      return true;
    } catch (cause) {
      setError(describeError(cause, 'Gagal menyimpan kategori. Coba lagi.'));
      return false;
    }
  }

  async function handleAdd() {
    const added = await run(
      () => saveCategory({ storeId: store.id, name: newName }),
      (category) => `Kategori "${category.name}" ditambahkan`,
    );
    if (added) setNewName('');
  }

  async function handleRename(category: Category) {
    const saved = await run(
      () => saveCategory({ storeId: store.id, categoryId: category.id, name: draftName }),
      (item) => `Kategori "${item.name}" tersimpan`,
    );
    if (saved) setEditingId(null);
  }

  return (
    <FormSheet title="Kelola Kategori" onClose={onClose} onSubmit={handleAdd}>
      <ul className="mt-2 divide-y divide-stone-200">
        {categories.map((category) => (
          <li key={category.id} className="py-3">
            {editingId === category.id ? (
              <div className="flex gap-2">
                <input
                  type="text"
                  value={draftName}
                  onChange={(event) => setDraftName(event.target.value)}
                  onKeyDown={(event) => {
                    // Enter menyimpan nama ini, bukan mengirim formulir "Kategori Baru" di bawah.
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void handleRename(category);
                    }
                  }}
                  maxLength={30}
                  autoComplete="off"
                  autoFocus
                  aria-label={`Nama baru untuk ${category.name}`}
                  className={FIELD}
                />
                <button type="button" onClick={() => void handleRename(category)} className={`shrink-0 ${SECONDARY_BUTTON}`}>
                  Simpan
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <p className={`min-w-0 font-semibold break-words ${category.is_active ? '' : 'text-stone-500'}`}>
                  {category.name}
                  {!category.is_active && <span className="ml-2 text-xs font-normal">(nonaktif)</span>}
                </p>
                <div className="flex shrink-0 gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(category.id);
                      setDraftName(category.name);
                    }}
                    aria-label={`Ubah nama ${category.name}`}
                    className="min-h-11 rounded-xl px-3 text-sm font-medium text-stone-800 hover:bg-stone-100"
                  >
                    Ubah
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      run(
                        () =>
                          saveCategory({
                            storeId: store.id,
                            categoryId: category.id,
                            name: category.name,
                            isActive: !category.is_active,
                          }),
                        (item) => `Kategori "${item.name}" ${item.is_active ? 'diaktifkan' : 'dinonaktifkan'}`,
                      )
                    }
                    aria-label={`${category.is_active ? 'Nonaktifkan' : 'Aktifkan'} ${category.name}`}
                    className="min-h-11 rounded-xl px-3 text-sm font-medium text-stone-800 hover:bg-stone-100"
                  >
                    {category.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>

      <label className={`mt-3 ${LABEL}`}>
        Kategori Baru
        <div className="mt-1 flex gap-2">
          <input
            type="text"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            maxLength={30}
            autoComplete="off"
            placeholder="Contoh: Minuman"
            className={`font-normal ${FIELD}`}
          />
          <button type="submit" className={`shrink-0 ${SECONDARY_BUTTON}`}>
            Tambah
          </button>
        </div>
      </label>
      <FormError message={error} />
      <button type="button" onClick={onClose} className={`mt-5 ${PRIMARY_BUTTON}`}>
        Selesai
      </button>
    </FormSheet>
  );
}

interface MenuTabProps {
  categories: Category[];
  menus: MenuItem[];
  stockItems: StockItem[];
}

function MenuTab({ categories, menus, stockItems }: MenuTabProps) {
  const { store } = useSession();
  const { showToast } = useToast();
  // undefined = formulir tertutup, null = menu baru.
  const [formMenu, setFormMenu] = useState<MenuItem | null | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = useState<MenuItem | null>(null);
  const [isCategorySheetOpen, setIsCategorySheetOpen] = useState(false);

  const knownCategoryIds = new Set(categories.map((category) => category.id));
  const groups = [
    ...categories.map((category) => ({
      key: category.id,
      title: category.is_active ? category.name : `${category.name} (nonaktif)`,
      items: menus.filter((menu) => menu.category_id === category.id),
    })),
    { key: 'none', title: 'Tanpa Kategori', items: menus.filter((menu) => !knownCategoryIds.has(menu.category_id)) },
  ].filter((group) => group.items.length > 0);

  return (
    <div className="mt-3">
      <div className="grid grid-cols-2 gap-3">
        <button type="button" onClick={() => setFormMenu(null)} className={`flex items-center justify-center gap-1 ${PRIMARY_BUTTON}`}>
          <Plus size={20} aria-hidden="true" />
          Tambah Menu
        </button>
        <button type="button" onClick={() => setIsCategorySheetOpen(true)} className={`min-h-12 px-4 ${SECONDARY_BASE}`}>
          Kelola Kategori
        </button>
      </div>

      {menus.length === 0 ? (
        <div className={`mt-3 ${CARD_BASE}`}>
          <EmptyState
            variant="plain"
            icon={UtensilsCrossed}
            title="Belum ada menu"
            description="Tambahkan menu yang Anda jual supaya muncul di layar Kasir."
            action={
              <button type="button" onClick={() => setFormMenu(null)} className={`w-full ${SECONDARY_BUTTON}`}>
                Tambah Menu
              </button>
            }
          />
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.key} className="mt-4" aria-label={group.title}>
            <h3 className="text-sm font-bold text-stone-600">{group.title}</h3>
            <ul className="mt-2 space-y-2">
              {[...group.items]
                .sort((a, b) => a.name.localeCompare(b.name, 'id'))
                .map((menu) => {
                  const profit = menu.price_direct - menu.hpp;
                  return (
                    <li key={menu.id}>
                      <button
                        type="button"
                        onClick={() => setFormMenu(menu)}
                        aria-label={`Ubah menu ${menu.name}`}
                        className={`w-full text-left transition active:scale-[0.99] ${CARD} ${menu.is_available ? '' : 'opacity-60'}`}
                      >
                        <span className="flex items-start justify-between gap-2">
                          <span className="min-w-0 font-semibold break-words">{menu.name}</span>
                          {!menu.is_available && (
                            <span className="shrink-0 rounded-full border border-stone-200 bg-stone-100 px-2 py-0.5 text-xs font-semibold text-stone-700">
                              Tidak dijual
                            </span>
                          )}
                        </span>
                        <span className="mt-1 block text-sm tabular-nums text-stone-600">
                          Harga <strong className="font-bold text-stone-900">{formatRupiah(menu.price_direct)}</strong> • Ojol{' '}
                          <strong className="font-bold text-stone-900">{formatRupiah(menu.price_ojol)}</strong>
                        </span>
                        <span className="block text-sm tabular-nums text-stone-600">
                          Modal <strong className="font-bold text-stone-900">{formatRupiah(menu.hpp)}</strong> •{' '}
                          {profit < 0 ? (
                            <strong className="font-bold text-red-700">Rugi {formatRupiah(-profit)}</strong>
                          ) : (
                            <strong className="font-bold text-emerald-700">Untung {formatRupiah(profit)}</strong>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
            </ul>
          </section>
        ))
      )}

      {formMenu !== undefined && (
        <MenuFormSheet
          menu={formMenu}
          categories={categories}
          stockItems={stockItems}
          onDelete={(menu) => {
            setFormMenu(undefined);
            setDeleteTarget(menu);
          }}
          onClose={() => setFormMenu(undefined)}
        />
      )}
      {deleteTarget && (
        <DeleteMenuSheet
          menu={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onConfirm={async (menu) => {
            const deleted = await deleteMenu({ storeId: store.id, menuId: menu.id });
            showToast(`Menu "${deleted.name}" dihapus`);
          }}
        />
      )}
      {isCategorySheetOpen && <CategorySheet categories={categories} onClose={() => setIsCategorySheetOpen(false)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab Stok Bahan
// ---------------------------------------------------------------------------

function StockFormSheet({
  stock,
  categoryNames,
  stockItems,
  onClose,
}: {
  stock: StockItem | null;
  categoryNames: string[];
  stockItems: StockItem[];
  onClose: () => void;
}) {
  const { store } = useSession();
  const { showToast } = useToast();
  const categoryId = useId();
  const [categoryName, setCategoryName] = useState(stock?.category_name ?? '');
  const ids = { name: useId(), type: useId(), unit: useId(), min: useId(), initial: useId() };
  const [name, setName] = useState(stock?.name ?? '');
  const [unit, setUnit] = useState(stock?.unit ?? STOCK_UNITS[0]);
  const [minText, setMinText] = useState(stock ? qtyToInput(stock.min_alert_qty) : '10');
  const [initialText, setInitialText] = useState('0');
  const [isActive, setIsActive] = useState(stock?.is_active ?? true);
  const [isPackaging, setIsPackaging] = useState(stock?.is_packaging ?? false);
  const [stockType, setStockType] = useState<StockType>(stock?.stock_type ?? 'raw');
  const [productionLinks, setProductionLinks] = useState<StockLinkRow[]>(() =>
    visibleMenuStockLinks(stock?.production_inputs ?? [], stockItems).map((link) => ({
      key: crypto.randomUUID(),
      stockItemId: link.stock_item_id,
      qtyText: qtyToInput(link.qty),
    })),
  );
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const units = STOCK_UNITS.includes(unit) ? STOCK_UNITS : [...STOCK_UNITS, unit];
  const rawStockItems = stockItems.filter(
    (item) => item.id !== stock?.id && item.stock_type !== 'finished' && item.is_packaging !== true,
  );
  const linkedProductionIds = new Set(productionLinks.map((link) => link.stockItemId));
  const effectiveStockType: StockType = isPackaging ? 'raw' : stockType;

  function addProductionLink() {
    const firstFree = rawStockItems.find((item) => item.is_active && !linkedProductionIds.has(item.id));
    if (!firstFree) return;
    setProductionLinks((current) => [
      ...current,
      { key: crypto.randomUUID(), stockItemId: firstFree.id, qtyText: '1' },
    ]);
  }

  async function handleSubmit() {
    if (isBusy) return;
    const minAlertQty = parseQty(minText);
    const initialQty = stock ? 0 : parseQty(initialText);
    const parsedProduction = productionLinks.map((link) => ({
      stock_item_id: link.stockItemId,
      qty: parseQty(link.qtyText),
    }));
    if (
      minAlertQty === null ||
      initialQty === null ||
      (effectiveStockType === 'finished' && parsedProduction.some((link) => link.qty === null))
    ) {
      setError(ERROR_MESSAGES.JUMLAH_TIDAK_VALID ?? '');
      return;
    }
    setIsBusy(true);
    setError('');
    try {
      const saved = await saveStockItem({
        storeId: store.id,
        stockItemId: stock?.id,
        name,
        categoryName,
        unit,
        minAlertQty,
        initialQty,
        isActive,
        isPackaging,
        stockType: effectiveStockType,
        productionInputs:
          effectiveStockType === 'finished'
            ? parsedProduction.map((link) => ({ stock_item_id: link.stock_item_id, qty: link.qty ?? 0 }))
            : [],
      });
      showToast(`Bahan "${saved.name}" tersimpan`);
      onClose();
    } catch (cause) {
      setError(describeError(cause, 'Gagal menyimpan bahan stok. Coba lagi.'));
      setIsBusy(false);
    }
  }

  return (
    <FormSheet title={stock ? 'Ubah Bahan Stok' : 'Tambah Bahan Stok'} onClose={onClose} onSubmit={handleSubmit}>
      <label htmlFor={ids.name} className={`mt-3 ${LABEL}`}>
        Nama Bahan
      </label>
      <input
        id={ids.name}
        type="text"
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={40}
        autoComplete="off"
        placeholder="Contoh: Tepung Bumbu"
        className={`mt-1 ${FIELD}`}
      />

      <label htmlFor={categoryId} className={`mt-4 ${LABEL}`}>Kategori Bahan</label>
      <input
        id={categoryId}
        type="text"
        list={`${categoryId}-options`}
        value={categoryName}
        onChange={event => setCategoryName(event.target.value)}
        maxLength={STOCK_CATEGORY_MAX_LENGTH}
        placeholder={UNCATEGORIZED_STOCK}
        className={`mt-1 ${FIELD}`}
      />
      <datalist id={`${categoryId}-options`}>
        {categoryNames.map(label => <option key={label} value={label} />)}
      </datalist>
      <p className={HINT}>Pilih kategori yang ada atau ketik nama baru, misalnya Bumbu. Kategori ini dipakai saat memilih bahan untuk menu.</p>

      <label htmlFor={ids.type} className={`mt-4 ${LABEL}`}>
        Jenis Bahan
      </label>
      <select
        id={ids.type}
        value={effectiveStockType}
        onChange={(event) => setStockType(event.target.value as StockType)}
        disabled={isPackaging}
        className={`mt-1 ${FIELD} disabled:bg-stone-100 disabled:text-stone-500`}
      >
        <option value="raw">Bahan Mentah</option>
        <option value="finished">Stok Jadi (siap jual)</option>
      </select>
      <p className={HINT}>
        Stok jadi bisa ditambah lewat tombol Selesai Produksi dan dipakai sebagai bahan resep menu di Kasir.
      </p>

      <label htmlFor={ids.unit} className={`mt-4 ${LABEL}`}>
        Satuan
      </label>
      <select id={ids.unit} value={unit} onChange={(event) => setUnit(event.target.value)} className={`mt-1 ${FIELD}`}>
        {units.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>

      {!stock && (
        <>
          <label htmlFor={ids.initial} className={`mt-4 ${LABEL}`}>
            Stok Sekarang
          </label>
          <input
            id={ids.initial}
            type="text"
            inputMode="decimal"
            value={initialText}
            onChange={(event) => setInitialText(event.target.value)}
            className={`mt-1 tabular-nums ${FIELD}`}
          />
          <p className={HINT}>Boleh pecahan, misalnya 2,5</p>
        </>
      )}

      <label htmlFor={ids.min} className={`mt-4 ${LABEL}`}>
        Batas Peringatan
      </label>
      <input
        id={ids.min}
        type="text"
        inputMode="decimal"
        value={minText}
        onChange={(event) => setMinText(event.target.value)}
        className={`mt-1 tabular-nums ${FIELD}`}
      />
      <p className={HINT}>Muncul tanda "Menipis" jika stok sudah sama atau di bawah angka ini.</p>

      <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-stone-200 p-3">
        <input
          type="checkbox"
          checked={isPackaging}
          onChange={(event) => {
            const checked = event.target.checked;
            setIsPackaging(checked);
            if (checked) setStockType('raw');
          }}
          className="mt-0.5 h-6 w-6 shrink-0 accent-orange-700"
        />
        <span>
          <span className="block font-semibold">Kemasan / plastik</span>
          <span className="block text-sm text-stone-600">
            Kasir bisa memilih kemasan ini saat pembayaran. Pemakaiannya tidak dihitung per porsi otomatis.
          </span>
        </span>
      </label>

      {effectiveStockType === 'finished' && (
        <fieldset className="mt-5">
          <legend className={LABEL}>Resep Produksi</legend>
          <p className={HINT}>
            Tiap 1 {unit || 'satuan'} stok jadi, bahan mentah di bawah ini berkurang. Kosongkan jika stok jadi ditambah lewat
            Restock.
          </p>
          <ul className="mt-2 space-y-2">
            {productionLinks.map((link, index) => {
              const raw = rawStockItems.find((item) => item.id === link.stockItemId);
              const available = rawStockItems.filter(
                (item) => item.id === link.stockItemId || (item.is_active && !linkedProductionIds.has(item.id)),
              );
              return (
                <li key={link.key} className="flex items-center gap-2">
                  <select
                    value={link.stockItemId}
                    onChange={(event) =>
                      setProductionLinks((current) =>
                        current.map((item) =>
                          item.key === link.key ? { ...item, stockItemId: event.target.value } : item,
                        ),
                      )
                    }
                    aria-label={`Bahan mentah produksi ${index + 1}`}
                    className={`min-w-0 flex-1 px-2 text-base ${FIELD_BASE}`}
                  >
                    {groupStockItems(available).map(({ label, items }) => (
                      <optgroup key={label} label={label}>
                        {items.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={link.qtyText}
                    onChange={(event) =>
                      setProductionLinks((current) =>
                        current.map((item) =>
                          item.key === link.key ? { ...item, qtyText: event.target.value } : item,
                        ),
                      )
                    }
                    aria-label={`Jumlah ${raw?.name ?? 'bahan mentah'} per 1 hasil`}
                    className={`w-16 shrink-0 px-2 text-center text-base tabular-nums ${FIELD_BASE}`}
                  />
                  <span className="w-12 shrink-0 truncate text-sm text-stone-600">{raw?.unit ?? ''}</span>
                  <button
                    type="button"
                    aria-label={`Hapus bahan mentah ${raw?.name ?? index + 1}`}
                    onClick={() =>
                      setProductionLinks((current) => current.filter((item) => item.key !== link.key))
                    }
                    className="grid h-11 w-9 shrink-0 place-items-center rounded-xl text-red-700 hover:bg-red-50"
                  >
                    <X size={20} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            onClick={addProductionLink}
            disabled={!rawStockItems.some((item) => item.is_active && !linkedProductionIds.has(item.id))}
            className={`mt-2 w-full ${SECONDARY_BUTTON}`}
          >
            + Tambah Bahan Mentah
          </button>
        </fieldset>
      )}

      {stock && (
        <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-stone-200 p-3">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(event) => setIsActive(event.target.checked)}
            className="mt-0.5 h-6 w-6 shrink-0 accent-orange-700"
          />
          <span>
            <span className="block font-semibold">Bahan masih dipakai</span>
            <span className="block text-sm text-stone-600">
              {isPackaging
                ? 'Jika centang dihilangkan, kemasan ini tidak bisa dipilih kasir saat pembayaran.'
                : 'Jika centang dihilangkan, menu yang memakai bahan ini akan tampil "Habis" di Kasir.'}
            </span>
          </span>
        </label>
      )}

      <FormError message={error} />
      <SheetActions isBusy={isBusy} onClose={onClose} />
    </FormSheet>
  );
}

interface StockQtySheetProps {
  stock: StockItem;
  mode: 'restock' | 'adjustment';
  onClose: () => void;
}

export function StockQtySheet({ stock, mode, onClose }: StockQtySheetProps) {
  const { showToast } = useToast();
  const ids = { qty: useId(), note: useId() };
  const [qtyText, setQtyText] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const qty = mode === 'restock' ? parseQty(qtyText) : parseSignedQty(qtyText);
  const resultQty = qty === null ? null : roundQty(stock.current_qty + qty);
  const isInsufficient = mode === 'adjustment' && resultQty !== null && resultQty < 0;
  const canSave =
    qty !== null &&
    qty !== 0 &&
    resultQty !== null &&
    !isInsufficient;

  function setAdjustmentSign(sign: 1 | -1) {
    setQtyText((current) => {
      const magnitude = current.trim().replace(/^[+-]/, '');
      if (sign === 1) return magnitude;
      return magnitude === '' ? '-' : `-${magnitude}`;
    });
  }

  async function handleSubmit() {
    if (isBusy || qty === null || !canSave) return;
    setIsBusy(true);
    setError('');
    try {
      const updated =
        mode === 'restock'
          ? await adjustStock({ stockItemId: stock.id, reason: 'restock', addQty: qty, note })
          : await adjustStock({ stockItemId: stock.id, reason: 'adjustment', deltaQty: qty, note });
      showToast(
        mode === 'restock'
          ? `Stok ${stock.name} +${formatQty(qty)} ${stock.unit}`
          : `Stok ${stock.name} ${qty > 0 ? 'ditambah' : 'dikurangi'} ${formatQty(Math.abs(qty))} ${stock.unit} (sisa ${formatQty(updated.current_qty)} ${stock.unit})`,
      );
      onClose();
    } catch (cause) {
      setError(describeError(cause, 'Gagal menyimpan stok. Coba lagi.'));
      setIsBusy(false);
    }
  }

  return (
    <FormSheet title={`${mode === 'restock' ? 'Restock' : 'Penyesuaian Stok'}: ${stock.name}`} onClose={onClose} onSubmit={handleSubmit}>
      <p className="mt-2 text-sm text-stone-600">
        Stok sekarang:{' '}
        <strong className="font-bold tabular-nums text-stone-900">
          {formatQty(stock.current_qty)} {stock.unit}
        </strong>
      </p>

      <label htmlFor={ids.qty} className={`mt-4 ${LABEL}`}>
        {mode === 'restock' ? 'Jumlah yang Ditambahkan' : 'Jumlah Penyesuaian'}
      </label>
      <div className="mt-1 flex items-center gap-2">
        <input
          id={ids.qty}
          type="text"
          inputMode="decimal"
          value={qtyText}
          onChange={(event) => setQtyText(event.target.value)}
          autoFocus
          autoComplete="off"
          placeholder={mode === 'restock' ? '0' : 'Contoh: 5 atau -3'}
          className={`w-full px-4 text-lg font-bold tabular-nums ${FIELD_BASE}`}
        />
        <span className="shrink-0 text-stone-600">{stock.unit}</span>
      </div>
      <p className={HINT}>
        {mode === 'restock'
          ? 'Boleh pecahan, misalnya 2,5'
          : 'Angka positif menambah stok, angka negatif mengurangi stok. Boleh pecahan, misalnya -2,5'}
      </p>
      {mode === 'adjustment' && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setAdjustmentSign(1)}
            aria-pressed={qty !== null && qty > 0}
            className={`min-h-11 rounded-xl border px-3 text-sm font-semibold ${
              qty !== null && qty > 0
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-stone-200 bg-white text-stone-800 hover:bg-stone-50'
            }`}
          >
            + Tambah
          </button>
          <button
            type="button"
            onClick={() => setAdjustmentSign(-1)}
            aria-pressed={qty !== null && qty < 0}
            className={`min-h-11 rounded-xl border px-3 text-sm font-semibold ${
              qty !== null && qty < 0
                ? 'border-red-300 bg-red-50 text-red-700'
                : 'border-stone-200 bg-white text-stone-800 hover:bg-stone-50'
            }`}
          >
            − Kurangi
          </button>
        </div>
      )}

      <p
        role="status"
        className={`mt-3 rounded-xl border px-3 py-2 font-bold tabular-nums ${
          qtyText.trim() === '' || isInsufficient || qty === 0
            ? 'border-red-200 bg-red-50 text-red-700'
            : qty === null || resultQty === null
              ? 'border-amber-200 bg-amber-50 text-amber-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700'
        }`}
      >
        {qtyText.trim() === ''
          ? 'Ketik jumlahnya dulu'
          : isInsufficient
            ? `Stok tidak cukup. Stok sekarang ${formatQty(stock.current_qty)} ${stock.unit}`
            : qty === null || resultQty === null
              ? mode === 'restock'
                ? 'Jumlah tidak benar. Contoh: 50 atau 2,5'
                : 'Jumlah tidak benar. Contoh: 5 atau -2,5'
              : qty === 0
                ? 'Jumlah tidak boleh 0'
                : `Stok menjadi: ${formatQty(resultQty)} ${stock.unit}${
                    mode === 'adjustment' ? ` (${qty > 0 ? '+' : ''}${formatQty(qty)})` : ''
                  }`}
      </p>

      <label htmlFor={ids.note} className={`mt-4 ${LABEL}`}>
        Catatan <span className="font-normal text-stone-600">(boleh kosong)</span>
      </label>
      <input
        id={ids.note}
        type="text"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        maxLength={80}
        autoComplete="off"
        placeholder={mode === 'restock' ? 'Contoh: belanja pagi' : 'Contoh: 2 potong jatuh'}
        className={`mt-1 ${FIELD}`}
      />

      <FormError message={error} />
      <div className="mt-5 grid grid-cols-2 gap-3">
        <button type="button" onClick={onClose} disabled={isBusy} className={SECONDARY_BUTTON}>
          Batal
        </button>
        <button type="submit" disabled={isBusy || !canSave} className={PRIMARY_BUTTON_SMALL}>
          {isBusy ? 'Menyimpan...' : 'Simpan'}
        </button>
      </div>
    </FormSheet>
  );
}

interface ProductionSheetProps {
  stock: StockItem;
  stockItems: readonly StockItem[];
  onClose: () => void;
}

/** Catat hasil produksi: tambah stok jadi dan kurangi bahan mentah sesuai resep. */
export function ProductionSheet({ stock, stockItems, onClose }: ProductionSheetProps) {
  const { showToast } = useToast();
  const ids = { qty: useId(), note: useId() };
  const [qtyText, setQtyText] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const stockById = new Map(stockItems.map((item) => [item.id, item]));
  const qty = parseQty(qtyText);
  const plan = qty === null ? null : buildProductionPlan(stock, stockById, qty);
  const resultQty = qty === null ? null : roundQty(stock.current_qty + qty);
  const canSave = qty !== null && qty > 0 && plan?.canProduce === true && !isBusy;
  const problem = plan !== null && qty !== null && qty > 0 ? describeProductionProblem(plan) : null;
  const recipeText = (stock.production_inputs ?? [])
    .map((link) => {
      const raw = stockById.get(link.stock_item_id);
      return `${formatQty(link.qty)} ${raw?.unit ?? ''} ${raw?.name ?? 'bahan tidak ditemukan'}`.trim();
    })
    .join(', ');

  async function handleSubmit() {
    if (isBusy || qty === null || !plan?.canProduce) return;
    setIsBusy(true);
    setError('');
    try {
      const updated = await produceStockItem({ stockItemId: stock.id, qty, note });
      const detail = plan.items.map((item) => `${item.name} −${formatQty(item.neededQty)} ${item.unit}`).join(', ');
      showToast(`${updated.name} +${formatQty(qty)} ${updated.unit}${detail ? `, ${detail}` : ''}`);
      onClose();
    } catch (cause) {
      setError(describeError(cause, 'Gagal mencatat produksi. Coba lagi.'));
      setIsBusy(false);
    }
  }

  return (
    <FormSheet title={`Selesai Produksi: ${stock.name}`} onClose={onClose} onSubmit={handleSubmit}>
      <p className="mt-2 text-sm text-stone-600">
        Stok {stock.name} sekarang:{' '}
        <strong className="font-bold tabular-nums text-stone-900">
          {formatQty(stock.current_qty)} {stock.unit}
        </strong>
      </p>
      {recipeText !== '' && (
        <p className="mt-1 text-sm text-stone-600">
          Resep per 1 {stock.unit}: <strong className="font-semibold text-stone-800">{recipeText}</strong>
        </p>
      )}

      <label htmlFor={ids.qty} className={`mt-4 ${LABEL}`}>
        Jumlah yang Diproduksi
      </label>
      <div className="mt-1 flex items-center gap-2">
        <input
          id={ids.qty}
          type="text"
          inputMode="decimal"
          value={qtyText}
          onChange={(event) => setQtyText(event.target.value)}
          autoFocus
          autoComplete="off"
          placeholder="0"
          className={`w-full px-4 text-lg font-bold tabular-nums ${FIELD_BASE}`}
        />
        <span className="shrink-0 text-stone-600">{stock.unit}</span>
      </div>
      <p className={HINT}>Boleh pecahan, misalnya 2,5</p>

      <p
        role="status"
        className={`mt-3 rounded-xl border px-3 py-2 text-sm font-semibold tabular-nums ${
          qtyText.trim() === '' || qty === null || qty <= 0 || !plan?.canProduce
            ? 'border-amber-200 bg-amber-50 text-amber-800'
            : 'border-emerald-200 bg-emerald-50 text-emerald-700'
        }`}
      >
        {qtyText.trim() === ''
          ? 'Ketik jumlah yang diproduksi dulu'
          : qty === null
            ? 'Jumlah tidak benar. Contoh: 10 atau 2,5'
            : qty <= 0
              ? 'Jumlah harus lebih dari 0'
              : problem !== null
                ? problem
                : `Stok ${stock.name} menjadi: ${formatQty(resultQty ?? stock.current_qty)} ${stock.unit}`}
      </p>

      {qty !== null && qty > 0 && plan && (
        <div className="mt-3 rounded-xl border border-stone-200 p-3">
          <p className="text-xs font-semibold text-stone-600">Perubahan stok</p>
          <ul className="mt-2 space-y-2 text-sm">
            <li className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 font-semibold break-words">+ {stock.name}</span>
              <span className="shrink-0 font-bold tabular-nums text-emerald-700">
                +{formatQty(qty)} {stock.unit}
              </span>
            </li>
            {plan.items.map((item) => (
              <li key={item.stockItemId} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 break-words">− {item.name}</span>
                <span
                  className={`shrink-0 text-right font-bold tabular-nums ${item.isEnough ? 'text-stone-800' : 'text-red-700'}`}
                >
                  −{formatQty(item.neededQty)} {item.unit}
                  {item.isEnough && (
                    <span className="block text-xs font-normal text-stone-500">
                      Sisa {formatQty(item.remainingQty)} {item.unit}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <label htmlFor={ids.note} className={`mt-4 ${LABEL}`}>
        Catatan <span className="font-normal text-stone-600">(boleh kosong)</span>
      </label>
      <input
        id={ids.note}
        type="text"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        maxLength={80}
        autoComplete="off"
        placeholder="Contoh: batch pagi"
        className={`mt-1 ${FIELD}`}
      />

      <FormError message={error} />
      <div className="mt-5 grid grid-cols-2 gap-3">
        <button type="button" onClick={onClose} disabled={isBusy} className={SECONDARY_BUTTON}>
          Batal
        </button>
        <button type="submit" disabled={!canSave} className={PRIMARY_BUTTON_SMALL}>
          {isBusy ? 'Menyimpan...' : 'Simpan'}
        </button>
      </div>
    </FormSheet>
  );
}

interface StockHistoryListProps {
  movements: readonly StockMovement[];
  stock: StockItem;
  pageSize?: number;
}

/** Daftar mutasi stok satu bahan: penambahan/pengurangan, keterangan, waktu, dan sisa stok. */
export function StockHistoryList({ movements, stock, pageSize = HISTORY_PAGE_SIZE }: StockHistoryListProps) {
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const entries = buildStockHistory(movements, stock.current_qty);

  if (entries.length === 0) {
    return (
      <p className="mt-3 rounded-xl border border-stone-200 bg-stone-50 p-4 text-center text-sm text-stone-600">
        Belum ada riwayat penambahan atau pengurangan stok untuk bahan ini.
      </p>
    );
  }

  const visibleEntries = entries.slice(0, visibleCount);
  return (
    <>
      <ul className="mt-3 space-y-2">
        {visibleEntries.map(({ movement, balanceAfter }) => {
          const isIncrease = movement.delta_qty > 0;
          const note = stockMovementNoteText(movement);
          return (
            <li key={movement.id} className="rounded-xl border border-stone-200 p-3">
              <div className="flex items-baseline justify-between gap-3">
                <p className="min-w-0 font-semibold break-words">{stockMovementLabel(movement)}</p>
                <p className={`shrink-0 font-bold tabular-nums ${isIncrease ? 'text-emerald-700' : 'text-red-700'}`}>
                  {isIncrease ? '+' : '−'}
                  {formatQty(Math.abs(movement.delta_qty))} {stock.unit}
                </p>
              </div>
              {note !== '' && <p className="mt-1 text-sm break-words text-stone-700">{note}</p>}
              <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs text-stone-600">
                <span>{formatTanggal(movement.created_at)}</span>
                <span className="tabular-nums">
                  Sisa {formatQty(balanceAfter)} {stock.unit}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      {entries.length > visibleCount && (
        <button
          type="button"
          onClick={() => setVisibleCount((count) => count + pageSize)}
          className={`mt-3 w-full ${SECONDARY_BUTTON}`}
        >
          Tampilkan {Math.min(pageSize, entries.length - visibleCount)} Lagi
        </button>
      )}
    </>
  );
}

export function StockHistorySheet({ stock, onClose }: { stock: StockItem; onClose: () => void }) {
  const movements = useLiveQuery(
    () => db.stock_movements.where('stock_item_id').equals(stock.id).toArray(),
    [stock.id],
    NO_MOVEMENTS,
  );

  return (
    <Sheet
      title={`Riwayat Stok: ${stock.name}`}
      description={`Stok sekarang ${formatQty(stock.current_qty)} ${stock.unit}. Semua penambahan dan pengurangan tercatat di sini.`}
      onClose={onClose}
    >
      <StockHistoryList movements={movements} stock={stock} />
      <button type="button" onClick={onClose} className={`mt-4 ${PRIMARY_BUTTON}`}>
        Tutup
      </button>
    </Sheet>
  );
}

export function DeleteStockSheet({
  stock,
  onConfirm,
  onClose,
}: {
  stock: StockItem;
  onConfirm: (stock: StockItem) => Promise<void>;
  onClose: () => void;
}) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleDelete() {
    if (isBusy) return;
    setIsBusy(true);
    setError('');
    try {
      await onConfirm(stock);
      onClose();
    } catch (cause) {
      setError(describeError(cause, 'Gagal menghapus bahan stok. Coba lagi.'));
      setIsBusy(false);
    }
  }

  return (
    <Sheet title="Hapus Bahan" dismissible={!isBusy} onClose={onClose}>
      <p className="mt-3 text-sm text-stone-700">
        Bahan <strong>{stock.name}</strong> akan dihapus dari daftar stok, pilihan resep menu, dan kasir. Riwayat mutasi
        stok serta transaksi yang sudah tercatat tetap tersimpan.
      </p>
      <FormError message={error} />
      <div className="mt-5 grid grid-cols-2 gap-3">
        <button type="button" onClick={onClose} disabled={isBusy} className={SECONDARY_BUTTON}>
          Batal
        </button>
        <button
          type="button"
          onClick={() => void handleDelete()}
          disabled={isBusy}
          className="min-h-11 rounded-xl bg-red-700 px-4 font-semibold text-white transition hover:bg-red-800 disabled:opacity-50"
        >
          {isBusy ? 'Menghapus...' : 'Hapus'}
        </button>
      </div>
    </Sheet>
  );
}

type StockSheetState =
  | { kind: 'form'; stock: StockItem | null }
  | { kind: 'restock' | 'adjustment' | 'history' | 'production' | 'delete'; stock: StockItem }
  | null;

const STOCK_STATUS_FILTERS: { key: StockStatusFilter; label: string }[] = [
  { key: 'all', label: 'Semua' },
  { key: 'low', label: 'Menipis' },
  { key: 'out', label: 'Habis' },
  { key: 'ok', label: 'Aman' },
  { key: 'inactive', label: 'Tidak dipakai' },
];

const STOCK_TYPE_FILTERS: { key: StockTypeFilter; label: string }[] = [
  { key: 'all', label: 'Semua' },
  { key: 'raw', label: 'Mentah' },
  { key: 'finished', label: 'Jadi' },
];

function StockTab({ storeId, stockItems }: { storeId: string; stockItems: StockItem[] }) {
  const { showToast } = useToast();
  const [sheet, setSheet] = useState<StockSheetState>(null);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState(ALL_STOCK_CATEGORIES);
  const [statusFilter, setStatusFilter] = useState<StockStatusFilter>('all');
  const [typeFilter, setTypeFilter] = useState<StockTypeFilter>('all');

  const allGroups = groupStockItems(stockItems);
  const existingNames = allGroups.map(group => group.label).filter(label => label !== UNCATEGORIZED_STOCK);
  const categoryNames = [...existingNames, ...DEFAULT_STOCK_CATEGORIES.filter(label =>
    !existingNames.some(existing => existing.toLocaleLowerCase('id') === label.toLocaleLowerCase('id')),
  )];
  const categoryOptions = allGroups.map(group => ({ key: group.label.toLocaleLowerCase('id'), label: group.label }));
  // Kategori yang dipilih bisa hilang saat bahan diubah; kembalikan ke "Semua" agar daftar tidak kosong tanpa sebab.
  const activeCategory = categoryFilter === ALL_STOCK_CATEGORIES || categoryOptions.some(option => option.key === categoryFilter)
    ? categoryFilter
    : ALL_STOCK_CATEGORIES;
  const filteredItems = filterStockItems(stockItems, {
    search,
    category: activeCategory,
    status: statusFilter,
    type: typeFilter,
  });
  const groups = groupStockItems(filteredItems);
  const isFiltering =
    search.trim() !== '' ||
    activeCategory !== ALL_STOCK_CATEGORIES ||
    statusFilter !== 'all' ||
    typeFilter !== 'all';

  function resetFilters() {
    setSearch('');
    setCategoryFilter(ALL_STOCK_CATEGORIES);
    setStatusFilter('all');
    setTypeFilter('all');
  }

  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={() => setSheet({ kind: 'form', stock: null })}
        className={`flex items-center justify-center gap-1 ${PRIMARY_BUTTON}`}
      >
        <Plus size={20} aria-hidden="true" />
        Tambah Bahan Stok
      </button>

      {stockItems.length > 0 && (
        <>
          <div className="mt-3 flex min-h-12 items-center gap-2 rounded-xl border border-stone-300 bg-white px-4 focus-within:border-orange-700 focus-within:ring-2 focus-within:ring-orange-200">
            <Search size={20} className="shrink-0 text-stone-500" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Cari bahan stok"
              placeholder="Cari bahan..."
              autoComplete="off"
              className="w-full min-w-0 bg-transparent py-2 text-base text-stone-900 outline-none placeholder:text-stone-400"
            />
          </div>

          <p className="mt-3 text-xs font-semibold text-stone-600">Jenis Bahan</p>
          <div role="tablist" aria-label="Jenis bahan" className="-mx-4 mt-1 flex gap-2 overflow-x-auto px-4 pb-1">
            {STOCK_TYPE_FILTERS.map((option) => {
              const isSelected = option.key === typeFilter;
              return (
                <button
                  key={option.key}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setTypeFilter(option.key)}
                  className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold whitespace-nowrap ${
                    isSelected ? 'bg-orange-700 text-white' : 'bg-stone-100 text-stone-800'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <p className="mt-3 text-xs font-semibold text-stone-600">Kategori Bahan</p>
          <div role="tablist" aria-label="Kategori bahan" className="-mx-4 mt-1 flex gap-2 overflow-x-auto px-4 pb-1">
            {[{ key: ALL_STOCK_CATEGORIES, label: 'Semua' }, ...categoryOptions].map((option) => {
              const isSelected = option.key === activeCategory;
              return (
                <button
                  key={option.key || 'all'}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setCategoryFilter(option.key)}
                  className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold whitespace-nowrap ${
                    isSelected ? 'bg-orange-700 text-white' : 'bg-stone-100 text-stone-800'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <p className="mt-3 text-xs font-semibold text-stone-600">Status Stok</p>
          <div role="tablist" aria-label="Status stok" className="-mx-4 mt-1 flex gap-2 overflow-x-auto px-4 pb-1">
            {STOCK_STATUS_FILTERS.map((option) => {
              const isSelected = option.key === statusFilter;
              return (
                <button
                  key={option.key}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setStatusFilter(option.key)}
                  className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold whitespace-nowrap ${
                    isSelected ? 'bg-orange-700 text-white' : 'bg-stone-100 text-stone-800'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          {isFiltering && (
            <div className="mt-3 flex items-center justify-between gap-2 text-sm text-stone-600">
              <p>
                Menampilkan {filteredItems.length} dari {stockItems.length} bahan
              </p>
              <button
                type="button"
                onClick={resetFilters}
                className="min-h-9 shrink-0 rounded-lg px-2 font-semibold text-orange-700 hover:bg-orange-50"
              >
                Tampilkan Semua
              </button>
            </div>
          )}
        </>
      )}

      {stockItems.length === 0 ? (
        <div className={`mt-3 ${CARD_BASE}`}>
          <EmptyState
            variant="plain"
            icon={Package}
            title="Belum ada bahan stok"
            description="Catat bahan seperti ayam atau box nasi supaya stoknya terhitung otomatis."
            action={
              <button type="button" onClick={() => setSheet({ kind: 'form', stock: null })} className={`w-full ${SECONDARY_BUTTON}`}>
                Tambah Bahan Stok
              </button>
            }
          />
        </div>
      ) : groups.length === 0 ? (
        <div className={`mt-3 ${CARD_BASE}`}>
          <EmptyState
            variant="plain"
            icon={Search}
            title="Bahan tidak ditemukan"
            description="Coba kata lain atau ubah filter jenis, kategori, dan status."
            action={
              <button type="button" onClick={resetFilters} className={`w-full ${SECONDARY_BUTTON}`}>
                Tampilkan Semua Bahan
              </button>
            }
          />
        </div>
      ) : groups.map(({ label, items }) => (
        <section key={label} aria-label={label} className="mt-4">
          <h3 className="text-sm font-bold text-stone-600">{label}</h3>
          <ul className="mt-2 space-y-3">
          {items.map((stock) => {
            let badge: { text: string; style: string } | null = null;
            if (!stock.is_active) badge = { text: 'Tidak dipakai', style: 'bg-stone-100 text-stone-700 border-stone-200' };
            else if (stock.current_qty <= 0) badge = { text: 'Habis', style: 'bg-red-50 text-red-700 border-red-200' };
            else if (stock.current_qty <= stock.min_alert_qty) {
              badge = { text: 'Menipis', style: 'bg-amber-50 text-amber-800 border-amber-200' };
            }
            return (
              <li key={stock.id} className={`${CARD} ${stock.is_active ? '' : 'opacity-60'}`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 font-semibold break-words">
                    {stock.name}
                    {stock.is_packaging === true && (
                      <span className="ml-2 rounded-full bg-orange-50 px-2 py-0.5 text-xs font-semibold text-orange-700">
                        Kemasan
                      </span>
                    )}
                    {stock.stock_type === 'finished' && (
                      <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                        Jadi
                      </span>
                    )}
                  </p>
                  {badge && (
                    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-semibold ${badge.style}`}>{badge.text}</span>
                  )}
                </div>
                <p className="mt-1 text-2xl font-bold tabular-nums">
                  {formatQty(stock.current_qty)} <span className="text-base font-medium text-stone-600">{stock.unit}</span>
                </p>
                <p className="text-sm tabular-nums text-stone-600">
                  Batas peringatan: {formatQty(stock.min_alert_qty)} {stock.unit}
                </p>
                {stock.stock_type === 'finished' && (stock.production_inputs?.length ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => setSheet({ kind: 'production', stock })}
                    aria-label={`Selesai produksi ${stock.name}`}
                    className={`mt-3 flex min-h-11 w-full items-center justify-center gap-1 px-2 text-sm ${PRIMARY_BASE}`}
                  >
                    <Plus size={18} aria-hidden="true" />
                    Selesai Produksi
                  </button>
                )}
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSheet({ kind: 'restock', stock })}
                    aria-label={`Restock ${stock.name}`}
                    className="min-h-11 rounded-xl bg-orange-700 px-2 font-semibold text-white hover:bg-orange-800"
                  >
                    + Restock
                  </button>
                  <button
                    type="button"
                    onClick={() => setSheet({ kind: 'adjustment', stock })}
                    aria-label={`Penyesuaian stok ${stock.name}`}
                    className={`min-h-11 px-2 text-sm whitespace-nowrap ${SECONDARY_BASE}`}
                  >
                    Penyesuaian Stok
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setSheet({ kind: 'history', stock })}
                  aria-label={`Riwayat stok ${stock.name}`}
                  className="mt-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-stone-100 px-2 text-sm font-medium text-stone-800 hover:bg-stone-200"
                >
                  <History size={16} aria-hidden="true" />
                  Riwayat Stok
                </button>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSheet({ kind: 'form', stock })}
                    aria-label={`Ubah bahan ${stock.name}`}
                    className="min-h-11 rounded-xl px-2 text-sm font-medium text-stone-600 hover:bg-stone-100"
                  >
                    Ubah Bahan
                  </button>
                  <button
                    type="button"
                    onClick={() => setSheet({ kind: 'delete', stock })}
                    aria-label={`Hapus bahan ${stock.name}`}
                    className="flex min-h-11 items-center justify-center gap-1 rounded-xl px-2 text-sm font-medium text-red-700 hover:bg-red-50"
                  >
                    <Trash2 size={16} aria-hidden="true" />
                    Hapus Bahan
                  </button>
                </div>
              </li>
            );
          })}
          </ul>
        </section>
      ))}

      {sheet?.kind === 'form' && (
        <StockFormSheet
          stock={sheet.stock}
          categoryNames={categoryNames}
          stockItems={stockItems}
          onClose={() => setSheet(null)}
        />
      )}
      {(sheet?.kind === 'restock' || sheet?.kind === 'adjustment') && (
        <StockQtySheet stock={sheet.stock} mode={sheet.kind} onClose={() => setSheet(null)} />
      )}
      {sheet?.kind === 'history' && <StockHistorySheet stock={sheet.stock} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'production' && (
        <ProductionSheet stock={sheet.stock} stockItems={stockItems} onClose={() => setSheet(null)} />
      )}
      {sheet?.kind === 'delete' && (
        <DeleteStockSheet
          stock={sheet.stock}
          onClose={() => setSheet(null)}
          onConfirm={async (stock) => {
            const deleted = await deleteStockItem({ storeId, stockItemId: stock.id });
            showToast(`Bahan "${deleted.name}" dihapus`);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

type InventoryTab = 'menu' | 'stock';

const TABS: { key: InventoryTab; label: string }[] = [
  { key: 'menu', label: 'Menu & Modal' },
  { key: 'stock', label: 'Stok Bahan' },
];

/** Kelola kategori, menu, modal per porsi, dan stok bahan. Hanya bisa dibuka dalam Mode Pemilik (lihat App.tsx). */
export function InventoryPage() {
  const { store } = useSession();
  const [tab, setTab] = useState<InventoryTab>('menu');

  const categories = useLiveQuery(
    () => db.categories.where('store_id').equals(store.id).sortBy('sort_order'),
    [store.id],
    NO_CATEGORIES,
  );
  const menus = useLiveQuery(
    async () => activeMenuItems(await db.menu_items.where('store_id').equals(store.id).toArray()),
    [store.id],
    NO_MENUS,
  );
  const stockItems = useLiveQuery(
    async () => activeStockItems(await db.stock_items.where('store_id').equals(store.id).toArray()),
    [store.id],
    NO_STOCK,
  );

  return (
    <div className="pb-[calc(6rem+env(safe-area-inset-bottom))]">
      <h2 className="text-2xl font-bold tracking-tight">Stok</h2>

      <div role="tablist" aria-label="Bagian halaman Stok" className="mt-4 grid grid-cols-2 gap-2 rounded-2xl bg-stone-100 p-1">
        {TABS.map(({ key, label }) => {
          const isSelected = key === tab;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setTab(key)}
              className={`min-h-12 rounded-xl font-semibold ${
                isSelected ? 'bg-white text-orange-700 shadow-xs' : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {tab === 'menu' ? (
        <MenuTab categories={categories} menus={menus} stockItems={stockItems} />
      ) : (
        <StockTab storeId={store.id} stockItems={stockItems} />
      )}
    </div>
  );
}
