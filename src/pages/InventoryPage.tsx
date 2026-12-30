import { useLiveQuery } from 'dexie-react-hooks';
import { History, Package, Plus, Search, Trash2, UtensilsCrossed, X } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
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
  markStockReady,
  saveCategory,
  saveMenu,
  saveStockItem,
  type ActionErrorCode,
} from '../db/actions';
import { db } from '../db/dexie';
import { roundQty } from '../lib/calculations';
import {
  formatQty,
  formatRupiah,
  formatTanggal,
  formatTanggalSaja,
  getCustomRange,
  getReportRange,
  parseDateInput,
  parseQty,
  parseSignedQty,
  qtyToInput,
  toDateInput,
  type ReportRangePreset,
} from '../lib/format';
import {
  buildStockHistory,
  stockMovementLabel,
  stockMovementNoteText,
  type StockHistoryRange,
} from '../lib/stockHistory';
import {
  DEFAULT_STOCK_CATEGORIES,
  groupStockItems,
  isChickenStock,
  normalizeStockCategory,
  STOCK_CATEGORY_MAX_LENGTH,
  UNCATEGORIZED_STOCK,
  usesRawReadyStock,
} from '../lib/stockCategories';
import type { Category, MenuItem, MenuStockLink, StockItem, StockMovement, StockQtyField } from '../types/models';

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

/** Kunci kategori sama dengan label kelompok di groupStockItems, tanpa membedakan kapital. */
export function stockCategoryKey(item: StockItem): string {
  return normalizeStockCategory(item.category_name)?.toLocaleLowerCase('id') ?? UNCATEGORIZED_STOCK.toLocaleLowerCase('id');
}

/** Status bahan mengikuti urutan badge di kartu stok; mengacu ke stok siap jual (current_qty). */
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
}

/** Menyaring bahan stok berdasarkan nama, kategori, dan status untuk ditampilkan di tab Stok Bahan. */
export function filterStockItems(items: readonly StockItem[], options: StockFilterOptions = {}): StockItem[] {
  const keyword = (options.search ?? '').trim().toLocaleLowerCase('id');
  const category = options.category ?? ALL_STOCK_CATEGORIES;
  const status = options.status ?? 'all';
  return items.filter(
    (item) =>
      (category === ALL_STOCK_CATEGORIES || stockCategoryKey(item) === category) &&
      (status === 'all' || stockStatus(item) === status) &&
      (keyword === '' || item.name.toLocaleLowerCase('id').includes(keyword)),
  );
}

const NO_CATEGORIES: Category[] = [];
const NO_MENUS: MenuItem[] = [];
const NO_STOCK: StockItem[] = [];
const NO_MOVEMENTS: StockMovement[] = [];
const STOCK_UNITS = ['potong', 'ekor', 'kg', 'gram', 'pcs'];
const HISTORY_PAGE_SIZE = 20;

type StockHistoryRangeKey = ReportRangePreset | 'all' | 'custom';

const STOCK_HISTORY_RANGE_PILLS: { key: StockHistoryRangeKey; label: string }[] = [
  { key: 'today', label: 'Hari Ini' },
  { key: 'yesterday', label: 'Kemarin' },
  { key: 'last7', label: '7 Hari' },
  { key: 'month', label: 'Bulan Ini' },
  { key: 'custom', label: 'Pilih' },
  { key: 'all', label: 'Semua' },
];

// Kelas dasar tidak memuat ukuran, lebar, atau padding. Varian di bawahnya menambahkan itu,
// supaya tidak ada dua kelas yang saling bertabrakan (mis. px-4 dan px-2) pada satu elemen.
const PRIMARY_BUTTON = 'btn btn-primary w-full min-h-12';
const PRIMARY_BUTTON_SMALL = 'btn btn-primary w-full';
const SECONDARY_BUTTON = 'btn btn-secondary';
const SECONDARY_BASE = SECONDARY_BUTTON;
const FIELD = 'field';
const FIELD_BASE = FIELD;
const CARD_BASE = 'card';
const LABEL = 'block text-sm font-semibold';
const HINT = 'mt-1 text-sm text-muted';
const CARD = 'card';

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
  STOK_TIDAK_BISA_SIAP_JUAL: 'Hanya stok ayam yang bisa ditandai siap jual.',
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
    <p role="alert" className="alert alert-danger mt-4">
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
          profitDirect < 0 ? 'border-danger-border bg-danger-soft text-danger' : 'border-success-border bg-success-soft text-success'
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
            <li key={row.key} className="rounded-xl border border-line p-3">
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
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-danger hover:bg-danger-soft"
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <div>
                  <p className="mb-1 text-xs text-muted">Tambahan harga</p>
                  <CurrencyInput
                    ariaLabel={`Tambahan harga potongan ${row.name || index + 1}`}
                    value={row.priceDelta}
                    onChange={(value) =>
                      setVariants((current) => current.map((item) => (item.key === row.key ? { ...item, priceDelta: value } : item)))
                    }
                  />
                </div>
                <div>
                  <p className="mb-1 text-xs text-muted">Tambahan modal</p>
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
              <li key={option} className="flex items-center rounded-full border border-line bg-surface-muted pl-3 text-sm font-semibold">
                {option}
                <button
                  type="button"
                  aria-label={`Hapus sambal ${option}`}
                  onClick={() => setSambalOptions((current) => current.filter((item) => item !== option))}
                  className="grid h-11 w-11 place-items-center rounded-full text-muted transition-[background-color,transform] duration-150 hover:bg-line active:scale-95"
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
                <span className="w-12 shrink-0 truncate text-sm text-muted">{stock?.unit ?? ''}</span>
                <button
                  type="button"
                  aria-label={`Hapus bahan ${stock?.name ?? index + 1}`}
                  onClick={() => setStockLinks((current) => current.filter((item) => item.key !== link.key))}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-danger transition-[background-color,transform] duration-150 hover:bg-danger-soft active:scale-95"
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

      <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-surface p-3 transition-colors duration-150 hover:bg-surface-muted">
        <input
          type="checkbox"
          checked={isAvailable}
          onChange={(event) => setIsAvailable(event.target.checked)}
          className="mt-0.5 h-6 w-6 shrink-0 accent-brand"
        />
        <span>
          <span className="block font-semibold">Menu dijual</span>
          <span className="block text-sm text-muted">Hilangkan centang jika menu ini sedang tidak dijual.</span>
        </span>
      </label>

      <FormError message={error} />
      <SheetActions isBusy={isBusy} saveLabel="Simpan Menu" onClose={onClose} />
      {menu && (
        <button
          type="button"
          onClick={() => onDelete(menu)}
          disabled={isBusy}
          className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-danger-border bg-danger-soft px-4 font-semibold text-danger hover:bg-danger-tint disabled:opacity-50"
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
      <p className="mt-3 text-sm text-ink-muted">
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
          className="min-h-11 rounded-xl bg-danger px-4 font-semibold text-white transition hover:bg-danger-hover disabled:opacity-50"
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
      <ul className="mt-2 divide-y divide-line">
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
                <p className={`min-w-0 font-semibold break-words ${category.is_active ? '' : 'text-subtle'}`}>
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
                    className="min-h-11 rounded-xl px-3 text-sm font-medium text-ink-soft hover:bg-surface-muted"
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
                    className="min-h-11 rounded-xl px-3 text-sm font-medium text-ink-soft hover:bg-surface-muted"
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
  /** Bertambah saat tombol tambah di thumb zone ditekan. */
  openAddSignal: number;
}

function MenuTab({ categories, menus, stockItems, openAddSignal }: MenuTabProps) {
  const { store } = useSession();
  const { showToast } = useToast();
  // undefined = formulir tertutup, null = menu baru.
  const [formMenu, setFormMenu] = useState<MenuItem | null | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = useState<MenuItem | null>(null);
  const [isCategorySheetOpen, setIsCategorySheetOpen] = useState(false);

  useEffect(() => {
    if (openAddSignal > 0) setFormMenu(null);
  }, [openAddSignal]);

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
      <button
        type="button"
        onClick={() => setIsCategorySheetOpen(true)}
        className={`w-full min-h-11 ${SECONDARY_BASE}`}
      >
        Kelola Kategori
      </button>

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
            <h3 className="section-label">{group.title}</h3>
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
                            <span className="shrink-0 rounded-full border border-line bg-surface-muted px-2 py-0.5 text-xs font-semibold text-ink-muted">
                              Tidak dijual
                            </span>
                          )}
                        </span>
                        <span className="mt-1 block text-sm tabular-nums text-muted">
                          Harga <strong className="font-bold text-ink">{formatRupiah(menu.price_direct)}</strong> • Ojol{' '}
                          <strong className="font-bold text-ink">{formatRupiah(menu.price_ojol)}</strong>
                        </span>
                        <span className="block text-sm tabular-nums text-muted">
                          Modal <strong className="font-bold text-ink">{formatRupiah(menu.hpp)}</strong> •{' '}
                          {profit < 0 ? (
                            <strong className="font-bold text-danger">Rugi {formatRupiah(-profit)}</strong>
                          ) : (
                            <strong className="font-bold text-success">Untung {formatRupiah(profit)}</strong>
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
  onClose,
}: {
  stock: StockItem | null;
  categoryNames: string[];
  onClose: () => void;
}) {
  const { store } = useSession();
  const { showToast } = useToast();
  const categoryId = useId();
  const [categoryName, setCategoryName] = useState(stock?.category_name ?? '');
  const ids = { name: useId(), unit: useId(), min: useId(), initial: useId() };
  const [name, setName] = useState(stock?.name ?? '');
  const [unit, setUnit] = useState(stock?.unit ?? STOCK_UNITS[0]);
  const [minText, setMinText] = useState(stock ? qtyToInput(stock.min_alert_qty) : '10');
  const [initialText, setInitialText] = useState('0');
  const [isActive, setIsActive] = useState(stock?.is_active ?? true);
  const [isPackaging, setIsPackaging] = useState(stock?.is_packaging ?? false);
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const units = STOCK_UNITS.includes(unit) ? STOCK_UNITS : [...STOCK_UNITS, unit];
  const splitStock = !isPackaging && isChickenStock({ name, category_name: categoryName });

  async function handleSubmit() {
    if (isBusy) return;
    const minAlertQty = parseQty(minText);
    const initialQty = stock ? 0 : parseQty(initialText);
    if (minAlertQty === null || initialQty === null) {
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
            {splitStock ? 'Stok Mentah Sekarang' : 'Stok Sekarang'}
          </label>
          <input
            id={ids.initial}
            type="text"
            inputMode="decimal"
            value={initialText}
            onChange={(event) => setInitialText(event.target.value)}
            className={`mt-1 tabular-nums ${FIELD}`}
          />
          <p className={HINT}>
            {splitStock
              ? 'Boleh pecahan, misalnya 2,5. Setelah disimpan, tandai jumlah yang siap jual agar tampil di Kasir.'
              : 'Boleh pecahan, misalnya 2,5'}
          </p>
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

      <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-surface p-3 transition-colors duration-150 hover:bg-surface-muted">
        <input
          type="checkbox"
          checked={isPackaging}
          onChange={(event) => setIsPackaging(event.target.checked)}
          className="mt-0.5 h-6 w-6 shrink-0 accent-brand"
        />
        <span>
          <span className="block font-semibold">Kemasan / plastik</span>
          <span className="block text-sm text-muted">
            Kasir bisa memilih kemasan ini saat pembayaran. Pemakaiannya tidak dihitung per porsi otomatis.
          </span>
        </span>
      </label>

      {stock && (
        <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-surface p-3 transition-colors duration-150 hover:bg-surface-muted">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(event) => setIsActive(event.target.checked)}
            className="mt-0.5 h-6 w-6 shrink-0 accent-brand"
          />
          <span>
            <span className="block font-semibold">Bahan masih dipakai</span>
            <span className="block text-sm text-muted">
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
  const [stockField, setStockField] = useState<StockQtyField>('raw');
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const splitStock = usesRawReadyStock(stock);
  const activeField: StockQtyField = splitStock
    ? mode === 'restock' ? 'raw' : stockField
    : 'ready';
  const availableQty = activeField === 'raw' ? stock.raw_qty ?? 0 : stock.current_qty;
  const fieldName = splitStock ? (activeField === 'raw' ? 'Stok mentah' : 'Siap jual') : 'Stok';
  const qty = mode === 'restock' ? parseQty(qtyText) : parseSignedQty(qtyText);
  const resultQty = qty === null ? null : roundQty(availableQty + qty);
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
      if (mode === 'restock') {
        await adjustStock({ stockItemId: stock.id, reason: 'restock', addQty: qty, note });
      } else {
        await adjustStock({
          stockItemId: stock.id,
          reason: 'adjustment',
          deltaQty: qty,
          note,
          stockField: activeField,
        });
      }
      showToast(
        mode === 'restock'
          ? `${fieldName} ${stock.name} +${formatQty(qty)} ${stock.unit}`
          : `${fieldName} ${stock.name} ${qty > 0 ? 'ditambah' : 'dikurangi'} ${formatQty(Math.abs(qty))} ${stock.unit} (sisa ${formatQty(resultQty ?? 0)} ${stock.unit})`,
      );
      onClose();
    } catch (cause) {
      setError(describeError(cause, 'Gagal menyimpan stok. Coba lagi.'));
      setIsBusy(false);
    }
  }

  return (
    <FormSheet title={`${mode === 'restock' ? 'Restock' : 'Penyesuaian Stok'}: ${stock.name}`} onClose={onClose} onSubmit={handleSubmit}>
      {splitStock ? (
        <div className="mt-2 grid grid-cols-2 gap-2 text-sm text-muted">
          <p>
            Stok mentah sekarang:{' '}
            <strong className="font-bold tabular-nums text-ink">
              {formatQty(stock.raw_qty ?? 0)} {stock.unit}
            </strong>
          </p>
          <p>
            Siap jual sekarang:{' '}
            <strong className="font-bold tabular-nums text-ink">
              {formatQty(stock.current_qty)} {stock.unit}
            </strong>
          </p>
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted">
          Stok sekarang:{' '}
          <strong className="font-bold tabular-nums text-ink">
            {formatQty(stock.current_qty)} {stock.unit}
          </strong>
        </p>
      )}

      {mode === 'restock' && splitStock && (
        <p className={HINT}>Restock menambah stok mentah. Setelah itu tandai jumlah yang siap jual.</p>
      )}

      {mode === 'adjustment' && splitStock && (
        <>
          <p className="mt-4 section-label">Pilih Stok yang Disesuaikan</p>
          <div className="mt-1 grid grid-cols-2 gap-2">
            {(['raw', 'ready'] as const).map((field) => {
              const isSelected = stockField === field;
              return (
                <button
                  key={field}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setStockField(field)}
                  className={`min-h-11 rounded-xl border px-3 text-sm font-semibold transition-[background-color,border-color,transform] duration-150 active:scale-95 ${
                    isSelected
                      ? 'border-brand bg-brand-soft text-brand'
                      : 'border-line bg-surface text-ink hover:bg-surface-muted'
                  }`}
                >
                  {field === 'raw' ? 'Stok Mentah' : 'Siap Jual'}
                </button>
              );
            })}
          </div>
        </>
      )}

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
        <span className="shrink-0 text-muted">{stock.unit}</span>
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
            className={`min-h-11 rounded-xl border px-3 text-sm font-semibold transition-[background-color,border-color,transform] duration-150 active:scale-95 ${
              qty !== null && qty > 0
                ? 'border-success-border bg-success-soft text-success'
                : 'border-line bg-surface text-ink hover:bg-surface-muted'
            }`}
          >
            + Tambah
          </button>
          <button
            type="button"
            onClick={() => setAdjustmentSign(-1)}
            aria-pressed={qty !== null && qty < 0}
            className={`min-h-11 rounded-xl border px-3 text-sm font-semibold transition-[background-color,border-color,transform] duration-150 active:scale-95 ${
              qty !== null && qty < 0
                ? 'border-danger-border bg-danger-soft text-danger'
                : 'border-line bg-surface text-ink hover:bg-surface-muted'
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
            ? 'border-danger-border bg-danger-soft text-danger'
            : qty === null || resultQty === null
              ? 'border-warning-border bg-warning-soft text-warning'
              : 'border-success-border bg-success-soft text-success'
        }`}
      >
        {qtyText.trim() === ''
          ? 'Ketik jumlahnya dulu'
          : isInsufficient
            ? `${fieldName} tidak cukup. ${fieldName} sekarang ${formatQty(availableQty)} ${stock.unit}`
            : qty === null || resultQty === null
              ? mode === 'restock'
                ? 'Jumlah tidak benar. Contoh: 50 atau 2,5'
                : 'Jumlah tidak benar. Contoh: 5 atau -2,5'
              : qty === 0
                ? 'Jumlah tidak boleh 0'
                : `${fieldName} menjadi: ${formatQty(resultQty)} ${stock.unit}${
                    mode === 'adjustment' ? ` (${qty > 0 ? '+' : ''}${formatQty(qty)})` : ''
                  }`}
      </p>

      <label htmlFor={ids.note} className={`mt-4 ${LABEL}`}>
        Catatan <span className="font-normal text-muted">(boleh kosong)</span>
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

interface MarkReadySheetProps {
  stock: StockItem;
  onClose: () => void;
}

/** Pindahkan jumlah dari stok mentah menjadi stok siap jual yang dipakai Kasir. */
export function MarkReadySheet({ stock, onClose }: MarkReadySheetProps) {
  const { showToast } = useToast();
  const ids = { qty: useId(), note: useId() };
  const [qtyText, setQtyText] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const rawQty = stock.raw_qty ?? 0;
  const qty = parseQty(qtyText);
  const isTooMuch = qty !== null && qty > rawQty + 1e-9;
  const canSave = qty !== null && qty > 0 && !isTooMuch;
  const nextRawQty = qty === null || isTooMuch ? rawQty : roundQty(rawQty - qty);
  const nextReadyQty = qty === null || isTooMuch ? stock.current_qty : roundQty(stock.current_qty + qty);

  async function handleSubmit() {
    if (isBusy || qty === null || !canSave) return;
    setIsBusy(true);
    setError('');
    try {
      const updated = await markStockReady({ stockItemId: stock.id, qty, note });
      showToast(
        `${updated.name}: ${formatQty(qty)} ${updated.unit} ditandai siap jual (sisa mentah ${formatQty(updated.raw_qty ?? 0)} ${updated.unit})`,
      );
      onClose();
    } catch (cause) {
      setError(describeError(cause, 'Gagal menandai stok siap jual. Coba lagi.'));
      setIsBusy(false);
    }
  }

  return (
    <FormSheet title={`Tandai Siap Jual: ${stock.name}`} onClose={onClose} onSubmit={handleSubmit}>
      <div className="mt-2 grid grid-cols-2 gap-2 text-sm text-muted">
        <p>
          Stok mentah sekarang:{' '}
          <strong className="font-bold tabular-nums text-ink">
            {formatQty(rawQty)} {stock.unit}
          </strong>
        </p>
        <p>
          Siap jual sekarang:{' '}
          <strong className="font-bold tabular-nums text-ink">
            {formatQty(stock.current_qty)} {stock.unit}
          </strong>
        </p>
      </div>

      <label htmlFor={ids.qty} className={`mt-4 ${LABEL}`}>
        Jumlah dari Stok Mentah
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
        <span className="shrink-0 text-muted">{stock.unit}</span>
      </div>
      <p className={HINT}>Boleh pecahan, misalnya 2,5. Stok mentah berkurang dan stok siap jual bertambah.</p>

      <p
        role="status"
        className={`mt-3 rounded-xl border px-3 py-2 text-sm font-semibold tabular-nums ${
          qtyText.trim() === '' || qty === null || qty <= 0 || isTooMuch
            ? 'border-warning-border bg-warning-soft text-warning'
            : 'border-success-border bg-success-soft text-success'
        }`}
      >
        {qtyText.trim() === ''
          ? 'Ketik jumlah yang dijadikan siap jual dulu'
          : qty === null
            ? 'Jumlah tidak benar. Contoh: 10 atau 2,5'
            : qty <= 0
              ? 'Jumlah harus lebih dari 0'
              : isTooMuch
                ? `Stok mentah tidak cukup. Sisa ${formatQty(rawQty)} ${stock.unit}`
                : `Stok mentah menjadi: ${formatQty(nextRawQty)} ${stock.unit} • Siap jual menjadi: ${formatQty(nextReadyQty)} ${stock.unit}`}
      </p>

      <label htmlFor={ids.note} className={`mt-4 ${LABEL}`}>
        Catatan <span className="font-normal text-muted">(boleh kosong)</span>
      </label>
      <input
        id={ids.note}
        type="text"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        maxLength={80}
        autoComplete="off"
        placeholder="Contoh: goreng batch pagi"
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

interface StockHistoryListProps {
  movements: readonly StockMovement[];
  stock: StockItem;
  pageSize?: number;
  /** Tanggal acuan untuk filter "Hari Ini" dan preset lain (default: sekarang). */
  now?: Date;
}

function stockHistoryRangeLabel(range: StockHistoryRange | null): string {
  if (range === null) return 'Pilih tanggal dulu';
  if (range === 'all') return 'Semua Tanggal';
  const from = formatTanggalSaja(range.start);
  const to = formatTanggalSaja(range.end);
  return from === to ? from : `${from} – ${to}`;
}

/** Daftar mutasi stok satu bahan: penambahan/pengurangan, keterangan, waktu, dan sisa stok. */
export function StockHistoryList({ movements, stock, pageSize = HISTORY_PAGE_SIZE, now = new Date() }: StockHistoryListProps) {
  const fromFieldId = useId();
  const toFieldId = useId();
  const today = toDateInput(now);
  const [rangeKey, setRangeKey] = useState<StockHistoryRangeKey>('today');
  const [fromText, setFromText] = useState(today);
  const [toText, setToText] = useState(today);
  const [visibleCount, setVisibleCount] = useState(pageSize);

  let range: StockHistoryRange | null;
  if (rangeKey === 'all') range = 'all';
  else if (rangeKey === 'custom') {
    const from = parseDateInput(fromText);
    const to = parseDateInput(toText);
    range = from && to ? getCustomRange(from, to) : null;
  } else range = getReportRange(rangeKey, now);

  const rangeLabel = stockHistoryRangeLabel(range);
  const splitStock = usesRawReadyStock(stock);
  const historyMovements = splitStock
    ? movements
    : movements.map((movement) =>
        movement.stock_field === 'ready' ? movement : { ...movement, stock_field: 'ready' as const },
      );
  const entries =
    range === null
      ? []
      : buildStockHistory(historyMovements, stock.current_qty, splitStock ? stock.raw_qty ?? 0 : 0, range);

  function selectRange(key: StockHistoryRangeKey) {
    setRangeKey(key);
    setVisibleCount(pageSize);
  }

  let emptyMessage = `Tidak ada riwayat stok pada ${rangeLabel}.`;
  if (movements.length === 0) {
    emptyMessage = 'Belum ada riwayat penambahan atau pengurangan stok untuk bahan ini.';
  } else if (range === null) {
    emptyMessage = 'Pilih tanggal dulu untuk melihat riwayat stok.';
  }

  const visibleEntries = entries.slice(0, visibleCount);
  return (
    <>
      {movements.length > 0 && (
        <div className="mt-3">
          <div
            role="radiogroup"
            aria-label="Rentang tanggal riwayat stok"
            className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 pb-1"
          >
            {STOCK_HISTORY_RANGE_PILLS.map(({ key, label }) => {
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
                <label htmlFor={fromFieldId} className={LABEL}>
                  Dari Tanggal
                </label>
                <input
                  id={fromFieldId}
                  type="date"
                  value={fromText}
                  max={today}
                  onChange={(event) => {
                    setFromText(event.target.value);
                    setVisibleCount(pageSize);
                  }}
                  className={`mt-1 ${FIELD}`}
                />
              </div>
              <div>
                <label htmlFor={toFieldId} className={LABEL}>
                  Sampai Tanggal
                </label>
                <input
                  id={toFieldId}
                  type="date"
                  value={toText}
                  max={today}
                  onChange={(event) => {
                    setToText(event.target.value);
                    setVisibleCount(pageSize);
                  }}
                  className={`mt-1 ${FIELD}`}
                />
              </div>
            </div>
          )}
          <p className="mt-3 text-sm font-semibold text-muted" aria-live="polite">
            {rangeLabel}
          </p>
        </div>
      )}

      {entries.length === 0 ? (
        <p className="mt-3 rounded-xl border border-line bg-surface-muted p-4 text-center text-sm text-muted">
          {emptyMessage}
        </p>
      ) : (
        <>
          <ul className="mt-3 space-y-2">
            {visibleEntries.map(({ movement, balanceAfter, field }) => {
              const isIncrease = movement.delta_qty > 0;
              const note = stockMovementNoteText(movement);
              const fieldLabel = splitStock ? (field === 'raw' ? 'Stok Mentah' : 'Siap Jual') : 'Stok';
              return (
                <li key={movement.id} className="rounded-xl border border-line p-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="min-w-0 font-semibold break-words">{stockMovementLabel(movement)}</p>
                    <p className={`shrink-0 font-bold tabular-nums ${isIncrease ? 'text-success' : 'text-danger'}`}>
                      {isIncrease ? '+' : '−'}
                      {formatQty(Math.abs(movement.delta_qty))} {stock.unit}
                    </p>
                  </div>
                  {note !== '' && <p className="mt-1 text-sm break-words text-ink-muted">{note}</p>}
                  <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs text-muted">
                    <span>{formatTanggal(movement.created_at)}</span>
                    <span className="tabular-nums">
                      Sisa {fieldLabel} {formatQty(balanceAfter)} {stock.unit}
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
      description={
        usesRawReadyStock(stock)
          ? `Stok mentah ${formatQty(stock.raw_qty ?? 0)} ${stock.unit} • Siap jual ${formatQty(stock.current_qty)} ${stock.unit}. Riwayat hari ini tampil otomatis; pilih filter tanggal untuk melihat hari sebelumnya.`
          : `Stok sekarang ${formatQty(stock.current_qty)} ${stock.unit}. Riwayat hari ini tampil otomatis; pilih filter tanggal untuk melihat hari sebelumnya.`
      }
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
      <p className="mt-3 text-sm text-ink-muted">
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
          className="min-h-11 rounded-xl bg-danger px-4 font-semibold text-white transition hover:bg-danger-hover disabled:opacity-50"
        >
          {isBusy ? 'Menghapus...' : 'Hapus'}
        </button>
      </div>
    </Sheet>
  );
}

type StockSheetState =
  | { kind: 'form'; stock: StockItem | null }
  | { kind: 'restock' | 'adjustment' | 'ready' | 'history' | 'delete'; stock: StockItem }
  | null;

const STOCK_STATUS_FILTERS: { key: StockStatusFilter; label: string }[] = [
  { key: 'all', label: 'Semua' },
  { key: 'low', label: 'Menipis' },
  { key: 'out', label: 'Habis' },
  { key: 'ok', label: 'Aman' },
  { key: 'inactive', label: 'Tidak dipakai' },
];

function StockTab({
  storeId,
  stockItems,
  openAddSignal,
}: {
  storeId: string;
  stockItems: StockItem[];
  openAddSignal: number;
}) {
  const { showToast } = useToast();
  const [sheet, setSheet] = useState<StockSheetState>(null);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState(ALL_STOCK_CATEGORIES);
  const [statusFilter, setStatusFilter] = useState<StockStatusFilter>('all');

  useEffect(() => {
    if (openAddSignal > 0) setSheet({ kind: 'form', stock: null });
  }, [openAddSignal]);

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
  });
  const groups = groupStockItems(filteredItems);
  const isFiltering =
    search.trim() !== '' ||
    activeCategory !== ALL_STOCK_CATEGORIES ||
    statusFilter !== 'all';

  function resetFilters() {
    setSearch('');
    setCategoryFilter(ALL_STOCK_CATEGORIES);
    setStatusFilter('all');
  }

  return (
    <div className="mt-3">
      {stockItems.length > 0 && (
        <>
          <div className="mt-3 flex min-h-12 items-center gap-2 rounded-xl border border-line-strong bg-surface px-4 transition-[border-color,box-shadow] duration-150 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand-border">
            <Search size={20} className="shrink-0 text-subtle" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Cari bahan stok"
              placeholder="Cari bahan..."
              autoComplete="off"
              className="w-full min-w-0 bg-transparent py-2 text-base text-ink outline-none placeholder:text-subtle"
            />
          </div>

          <p className="section-label mt-4">Kategori Bahan</p>
          <div role="tablist" aria-label="Kategori bahan" className="no-scrollbar -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1">
            {[{ key: ALL_STOCK_CATEGORIES, label: 'Semua' }, ...categoryOptions].map((option) => {
              const isSelected = option.key === activeCategory;
              return (
                <button
                  key={option.key || 'all'}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setCategoryFilter(option.key)}
                  className={`chip ${isSelected ? 'chip-active' : 'border-transparent bg-surface-muted'}`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <p className="section-label mt-4">Status Stok</p>
          <div role="tablist" aria-label="Status stok" className="no-scrollbar -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1">
            {STOCK_STATUS_FILTERS.map((option) => {
              const isSelected = option.key === statusFilter;
              return (
                <button
                  key={option.key}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setStatusFilter(option.key)}
                  className={`chip ${isSelected ? 'chip-active' : 'border-transparent bg-surface-muted'}`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          {isFiltering && (
            <div className="mt-3 flex items-center justify-between gap-2 text-sm text-muted">
              <p>
                Menampilkan {filteredItems.length} dari {stockItems.length} bahan
              </p>
              <button
                type="button"
                onClick={resetFilters}
                className="btn btn-ghost min-h-11 shrink-0 px-2 text-brand hover:bg-brand-soft"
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
            description="Coba kata lain atau ubah filter kategori dan status."
            action={
              <button type="button" onClick={resetFilters} className={`w-full ${SECONDARY_BUTTON}`}>
                Tampilkan Semua Bahan
              </button>
            }
          />
        </div>
      ) : groups.map(({ label, items }) => (
        <section key={label} aria-label={label} className="mt-4">
          <h3 className="section-label">{label}</h3>
          <ul className="mt-2 space-y-3">
          {items.map((stock) => {
            const splitStock = usesRawReadyStock(stock);
            let badge: { text: string; style: string } | null = null;
            if (!stock.is_active) badge = { text: 'Tidak dipakai', style: 'bg-surface-muted text-ink-muted border-line' };
            else if (stock.current_qty <= 0) badge = { text: 'Habis', style: 'bg-danger-soft text-danger border-danger-border' };
            else if (stock.current_qty <= stock.min_alert_qty) {
              badge = { text: 'Menipis', style: 'bg-warning-soft text-warning border-warning-border' };
            }
            return (
              <li key={stock.id} className={`${CARD} ${stock.is_active ? '' : 'opacity-60'}`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 font-semibold break-words">
                    {stock.name}
                    {stock.is_packaging === true && (
                      <span className="ml-2 rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand">
                        Kemasan
                      </span>
                    )}
                  </p>
                  {badge && (
                    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-semibold ${badge.style}`}>{badge.text}</span>
                  )}
                </div>
                {splitStock ? (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <div className="rounded-xl bg-surface-muted p-3">
                      <p className="text-xs font-semibold text-muted">Stok Mentah</p>
                      <p className="mt-1 text-2xl font-bold tabular-nums">
                        {formatQty(stock.raw_qty ?? 0)}{' '}
                        <span className="text-base font-medium text-muted">{stock.unit}</span>
                      </p>
                    </div>
                    <div className="rounded-xl bg-success-soft p-3">
                      <p className="text-xs font-semibold text-success">Siap Jual</p>
                      <p className="mt-1 text-2xl font-bold tabular-nums">
                        {formatQty(stock.current_qty)}{' '}
                        <span className="text-base font-medium text-muted">{stock.unit}</span>
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="mt-1 text-2xl font-bold tabular-nums">
                    {formatQty(stock.current_qty)} <span className="text-base font-medium text-muted">{stock.unit}</span>
                  </p>
                )}
                <p className="mt-2 text-sm tabular-nums text-muted">
                  Batas peringatan: {formatQty(stock.min_alert_qty)} {stock.unit}
                </p>
                {splitStock && (
                  <button
                    type="button"
                    onClick={() => setSheet({ kind: 'ready', stock })}
                    aria-label={`Tandai siap jual ${stock.name}`}
                    className="btn btn-primary mt-3 w-full px-2"
                  >
                    Tandai Siap Jual
                  </button>
                )}
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSheet({ kind: 'restock', stock })}
                    aria-label={`Restock ${stock.name}`}
                    className={`min-h-11 px-2 text-sm whitespace-nowrap ${SECONDARY_BASE}`}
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
                  className="mt-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-surface-muted px-2 text-sm font-medium text-ink-soft hover:bg-line"
                >
                  <History size={16} aria-hidden="true" />
                  Riwayat Stok
                </button>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSheet({ kind: 'form', stock })}
                    aria-label={`Ubah bahan ${stock.name}`}
                    className="min-h-11 rounded-xl px-2 text-sm font-medium text-muted hover:bg-surface-muted"
                  >
                    Ubah Bahan
                  </button>
                  <button
                    type="button"
                    onClick={() => setSheet({ kind: 'delete', stock })}
                    aria-label={`Hapus bahan ${stock.name}`}
                    className="flex min-h-11 items-center justify-center gap-1 rounded-xl px-2 text-sm font-medium text-danger hover:bg-danger-soft"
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
          onClose={() => setSheet(null)}
        />
      )}
      {(sheet?.kind === 'restock' || sheet?.kind === 'adjustment') && (
        <StockQtySheet stock={sheet.stock} mode={sheet.kind} onClose={() => setSheet(null)} />
      )}
      {sheet?.kind === 'ready' && <MarkReadySheet stock={sheet.stock} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'history' && <StockHistorySheet stock={sheet.stock} onClose={() => setSheet(null)} />}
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
  const [openAddSignal, setOpenAddSignal] = useState(0);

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
    <div className="page-shell-with-fab">
      <h2 className="page-title">Stok</h2>

      <div role="tablist" aria-label="Bagian halaman Stok" className="mt-4 grid grid-cols-2 gap-2 rounded-2xl bg-surface-muted p-1">
        {TABS.map(({ key, label }) => {
          const isSelected = key === tab;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => {
                setTab(key);
                // Reset sinyal agar tab yang baru dipasang tidak langsung membuka formulir.
                setOpenAddSignal(0);
              }}
              className={`min-h-12 rounded-xl font-semibold transition-[background-color,color,box-shadow,transform] duration-150 active:scale-[0.98] ${
                isSelected ? 'bg-surface text-brand shadow-xs' : 'text-muted hover:text-ink'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {tab === 'menu' ? (
        <MenuTab categories={categories} menus={menus} stockItems={stockItems} openAddSignal={openAddSignal} />
      ) : (
        <StockTab storeId={store.id} stockItems={stockItems} openAddSignal={openAddSignal} />
      )}

      {/* Aksi utama di thumb zone, label mengikuti tab yang aktif. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 mx-auto flex max-w-lg justify-end px-4">
        <button
          type="button"
          onClick={() => setOpenAddSignal((count) => count + 1)}
          aria-label={tab === 'menu' ? 'Tambah Menu' : 'Tambah Bahan Stok'}
          title={tab === 'menu' ? 'Tambah Menu' : 'Tambah Bahan Stok'}
          className="btn btn-primary pointer-events-auto h-14 w-14 rounded-full p-0 shadow-lg"
        >
          <Plus size={24} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
