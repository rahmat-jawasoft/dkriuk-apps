import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowRight, FileText, Minus, Plus, Save, Search, ShoppingCart, Trash, Wallet } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { CheckoutModal, type PackagingSelection } from '../components/CheckoutModal';
import { EmptyState } from '../components/EmptyState';
import { OrderCrosscheckModal } from '../components/OrderCrosscheckModal';
import { OrderDraftListModal, type OrderDraftView } from '../components/OrderDraftListModal';
import { ReadyStockSummaryCard } from '../components/ReadyStockSummaryCard';
import { ReceiptModal } from '../components/ReceiptModal';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { VariantModal, type VariantSelection } from '../components/VariantModal';
import { WelcomeChecklist } from '../components/WelcomeChecklist';
import { useSession } from '../context/SessionContext';
import {
  ActionError,
  completeOrder,
  deleteOrderDraft,
  getOpenShift,
  listOrderDrafts,
  saveOrderDraft,
  type ActionErrorCode,
} from '../db/actions';
import { db } from '../db/dexie';
import {
  applyStockUsage,
  buildCartKey,
  buildPackagingPlan,
  getAvailablePortions,
  getUnitPrice,
  isMenuSoldOut,
  isOjolChannel,
  sumIngredientUsage,
} from '../lib/calculations';
import { CHANNEL_LABELS, formatRupiah, getReportRange } from '../lib/format';
import { summarizeReadyStock } from '../lib/readyStockSummary';
import type {
  Category,
  MenuItem,
  Order,
  OrderChannel,
  OrderDraft,
  PaymentMethod,
  StockItem,
  StockMovement,
} from '../types/models';

// Saluran yang disembunyikan (Makan Sini, GoFood, GrabFood) tetap dikenali di data lama dan laporan.
const CHANNELS: OrderChannel[] = ['takeaway', 'shopeefood'];
const ALL_CATEGORIES = 'all';

const NO_CATEGORIES: Category[] = [];
const NO_MENUS: MenuItem[] = [];
const NO_STOCK: StockItem[] = [];
const NO_DRAFTS: OrderDraft[] = [];
const NO_MOVEMENTS: StockMovement[] = [];

const ORDER_ERROR_MESSAGES: Partial<Record<ActionErrorCode, string>> = {
  SHIFT_BELUM_DIBUKA: 'Kasir belum dibuka. Buka kasir dulu.',
  STOK_TIDAK_CUKUP: 'Stok tidak cukup. Kurangi jumlah pesanan.',
  MENU_TIDAK_TERSEDIA: 'Ada menu yang sudah tidak tersedia.',
  PILIHAN_TIDAK_VALID: 'Pilihan potongan atau sambal sudah berubah. Hapus lalu pilih lagi.',
  UANG_KURANG: 'Uang yang diterima masih kurang.',
  KERANJANG_KOSONG: 'Keranjang masih kosong.',
  KEMASAN_TIDAK_VALID: 'Pilihan kemasan sudah berubah. Buka Ubah lalu pilih lagi.',
};

/** Satu baris keranjang. Harga tidak disimpan di sini: dihitung dari menu dan saluran yang sedang dipilih. */
interface CartLine {
  id: string;
  menuItemId: string;
  variantName: string | null;
  sambalOption: string | null;
  note: string;
  qty: number;
}

interface PricedLine extends CartLine {
  menu: MenuItem;
  unitPrice: number;
  subtotal: number;
}

function cartKeyOf(line: CartLine): string {
  return buildCartKey(line.menuItemId, line.variantName, line.sambalOption, line.note);
}

/** Menggabungkan baris yang menu, varian, sambal, dan catatannya sama. */
function mergeDuplicateLines(lines: CartLine[]): CartLine[] {
  const byKey = new Map<string, CartLine>();
  for (const line of lines) {
    const key = cartKeyOf(line);
    const existing = byKey.get(key);
    byKey.set(key, existing ? { ...existing, qty: existing.qty + line.qty } : line);
  }
  return [...byKey.values()];
}

interface MenuCardProps {
  menu: MenuItem;
  categoryLabel?: string;
  price: number;
  /** Porsi yang masih bisa ditambahkan (sudah dikurangi isi keranjang); null = tidak melacak stok. */
  portions: number | null;
  isSoldOut: boolean;
  isLowStock: boolean;
  qtyInCart: number;
  onTap: () => void;
}

function MenuCard({ menu, categoryLabel, price, portions, isSoldOut, isLowStock, qtyInCart, onTap }: MenuCardProps) {
  let badge: { text: string; style: string } | null = null;
  if (isSoldOut) badge = { text: 'Habis', style: 'border-danger-border bg-danger-soft text-danger' };
  else if (portions !== null) {
    badge = {
      text: `Stok: ${portions}`,
      style: isLowStock
        ? 'border-warning-border bg-warning-soft text-warning'
        : 'border-line bg-surface-muted text-muted',
    };
  }

  return (
    <button
      type="button"
      onClick={onTap}
      disabled={isSoldOut}
      className={`flex min-h-28 flex-col rounded-2xl border bg-surface p-3 text-left shadow-xs transition-[transform,border-color,box-shadow] duration-150 hover:shadow-sm active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100 ${
        qtyInCart > 0 ? 'border-brand' : 'border-line'
      }`}
    >
      <span className="flex min-h-6 w-full items-start justify-between gap-1">
        {qtyInCart > 0 ? (
          <span className="badge animate-pop border-brand bg-brand font-bold tabular-nums text-white">
            {qtyInCart}x<span className="sr-only"> di keranjang</span>
          </span>
        ) : (
          <span />
        )}
        {badge && <span className={`badge tabular-nums ${badge.style}`}>{badge.text}</span>}
      </span>
      {categoryLabel && (
        <span className="mt-1 max-w-full self-start rounded-md bg-brand-soft px-2 py-0.5 text-xs font-semibold wrap-anywhere text-brand-ink">
          <span className="sr-only">Kategori: </span>{categoryLabel}
        </span>
      )}
      <span className="mt-1 line-clamp-2 font-semibold text-ink">{menu.name}</span>
      <span className="mt-auto pt-2 text-base font-bold tabular-nums text-brand">{formatRupiah(price)}</span>
    </button>
  );
}

interface CartDrawerProps {
  lines: PricedLine[];
  total: number;
  canIncrease: (line: PricedLine) => boolean;
  onChangeQty: (lineId: string, delta: number) => void;
  onRemove: (lineId: string) => void;
  onChangeNote: (lineId: string, note: string) => void;
  onNoteDone: () => void;
  onSaveDraft: (label: string) => Promise<boolean>;
  onClear: () => void;
  onClose: () => void;
}

function CartDrawer({
  lines,
  total,
  canIncrease,
  onChangeQty,
  onRemove,
  onChangeNote,
  onNoteDone,
  onSaveDraft,
  onClear,
  onClose,
}: CartDrawerProps) {
  const draftLabelId = useId();
  const [draftLabel, setDraftLabel] = useState('');
  const [isSavingDraft, setIsSavingDraft] = useState(false);

  async function handleSaveDraft() {
    if (isSavingDraft) return;
    setIsSavingDraft(true);
    const isSaved = await onSaveDraft(draftLabel);
    if (!isSaved) setIsSavingDraft(false);
  }

  return (
    <Sheet title="Keranjang" onClose={onClose}>
      <ul className="mt-2 divide-y divide-line">
          {lines.map((line) => {
            const options = [line.variantName, line.sambalOption].filter(Boolean).join(' • ');
            return (
              <li key={line.id} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold break-words">{line.menu.name}</p>
                    {options !== '' && <p className="text-sm text-muted">{options}</p>}
                    <p className="text-sm tabular-nums text-muted">{formatRupiah(line.unitPrice)} / porsi</p>
                  </div>
                  <p className="shrink-0 font-bold tabular-nums">{formatRupiah(line.subtotal)}</p>
                </div>

                <input
                  type="text"
                  value={line.note}
                  onChange={(event) => onChangeNote(line.id, event.target.value)}
                  onBlur={onNoteDone}
                  maxLength={60}
                  autoComplete="off"
                  aria-label={`Catatan untuk ${line.menu.name}`}
                  placeholder="Tambah catatan (boleh kosong)"
                  className="field mt-2 min-h-11 px-3"
                />

                <div className="mt-2 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onRemove(line.id)}
                    aria-label={`Hapus ${line.menu.name}`}
                    className="inline-flex min-h-11 items-center gap-1 rounded-xl px-3 text-sm font-medium text-danger transition-[background-color,transform] duration-150 hover:bg-danger-soft active:scale-95"
                  >
                    <Trash size={18} aria-hidden="true" />
                    Hapus
                  </button>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      aria-label={`Kurangi ${line.menu.name}`}
                      onClick={() => onChangeQty(line.id, -1)}
                      className="grid h-11 w-11 place-items-center rounded-xl bg-surface-muted text-ink transition-[background-color,transform] duration-150 hover:bg-line active:scale-95"
                    >
                      <Minus size={20} aria-hidden="true" />
                    </button>
                    <span className="w-8 text-center text-lg font-bold tabular-nums">{line.qty}</span>
                    <button
                      type="button"
                      aria-label={`Tambah ${line.menu.name}`}
                      onClick={() => onChangeQty(line.id, 1)}
                      disabled={!canIncrease(line)}
                      className="grid h-11 w-11 place-items-center rounded-xl bg-surface-muted text-ink transition-[background-color,transform] duration-150 hover:bg-line active:scale-95 disabled:pointer-events-none disabled:opacity-50"
                    >
                      <Plus size={20} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>

        <div className="mt-2 flex items-center justify-between gap-3 border-t border-line pt-3">
          <span className="font-semibold">Total</span>
          <span className="text-xl font-bold tabular-nums">{formatRupiah(total)}</span>
        </div>

        <div className="mt-4 rounded-xl border border-line p-3">
          <label htmlFor={draftLabelId} className="block text-sm font-semibold">
            Simpan sebagai Draft
          </label>
          <p className="mt-0.5 text-xs text-muted">Pesanan belum dibayar bisa dilanjutkan nanti.</p>
          <input
            id={draftLabelId}
            type="text"
            value={draftLabel}
            onChange={(event) => setDraftLabel(event.target.value)}
            maxLength={60}
            autoComplete="off"
            placeholder="Nama pembeli / meja (boleh kosong)"
            className="field mt-2 min-h-11 px-3"
          />
          <button
            type="button"
            onClick={() => void handleSaveDraft()}
            disabled={isSavingDraft}
            className="btn btn-soft mt-2 w-full"
          >
            <Save size={18} aria-hidden="true" />
            {isSavingDraft ? 'Menyimpan...' : 'Simpan Draft'}
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onClear}
            className="btn btn-secondary"
          >
            Kosongkan
          </button>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-primary"
          >
            Selesai
          </button>
        </div>
    </Sheet>
  );
}

interface PosPageProps {
  /** Pindah ke tab Shift (dipakai tombol "Buka Kasir Sekarang"). */
  onGoToShift: () => void;
}

export function PosPage({ onGoToShift }: PosPageProps) {
  const { store, activeStaff } = useSession();
  const { showToast } = useToast();

  const [channel, setChannel] = useState<OrderChannel>('takeaway');
  const [categoryId, setCategoryId] = useState(ALL_CATEGORIES);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [variantMenu, setVariantMenu] = useState<MenuItem | null>(null);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isCrosscheckOpen, setIsCrosscheckOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isDraftListOpen, setIsDraftListOpen] = useState(false);
  // Order yang baru selesai; selama terisi, struknya ditampilkan.
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);

  // undefined = masih membaca Dexie, null = kasir belum dibuka.
  const openShift = useLiveQuery(async () => (await getOpenShift(store.id)) ?? null, [store.id]);
  const categories = useLiveQuery(
    () => db.categories.where('store_id').equals(store.id).sortBy('sort_order'),
    [store.id],
    NO_CATEGORIES,
  );
  const menus = useLiveQuery(
    () => db.menu_items.where('store_id').equals(store.id).filter((menu) => menu.is_deleted !== true).toArray(),
    [store.id],
    NO_MENUS,
  );
  const stockItems = useLiveQuery(
    () => db.stock_items.where('store_id').equals(store.id).filter((stock) => stock.is_deleted !== true).toArray(),
    [store.id],
    NO_STOCK,
  );
  const drafts = useLiveQuery(() => listOrderDrafts(store.id), [store.id], NO_DRAFTS);
  const readyMovementsToday = useLiveQuery(
    async () => {
      const { start, end } = getReportRange('today', new Date());
      const startTime = start.getTime();
      const endTime = end.getTime();
      return db.stock_movements
        .where('store_id')
        .equals(store.id)
        .filter((movement) => {
          if (
            movement.stock_field !== 'ready' ||
            movement.reason === 'sale' ||
            movement.reason === 'void_restore'
          ) {
            return false;
          }
          const time = new Date(movement.created_at).getTime();
          return time >= startTime && time <= endTime;
        })
        .toArray();
    },
    [store.id],
    NO_MOVEMENTS,
  );
  const readySummary = useMemo(
    () => summarizeReadyStock(stockItems, readyMovementsToday, new Date()),
    [stockItems, readyMovementsToday],
  );

  const activeCategories = useMemo(
    () =>
      categories
        .filter((category) => category.is_active)
        .sort((a, b) => a.name.localeCompare(b.name, 'id')),
    [categories],
  );
  const categoryNames = useMemo(() => new Map(categories.map(({ id, name }) => [id, name])), [categories]);
  const menuById = useMemo(() => new Map(menus.map((menu) => [menu.id, menu])), [menus]);
  const stockById = useMemo(() => new Map(stockItems.map((stock) => [stock.id, stock])), [stockItems]);

  // Baris yang menunya sudah dihapus atau dinonaktifkan tidak ikut dihitung maupun dibayar.
  const pricedLines = useMemo<PricedLine[]>(
    () =>
      cart.flatMap((line) => {
        const menu = menuById.get(line.menuItemId);
        if (!menu || !menu.is_available) return [];
        const variant = menu.variants.find((option) => option.name === line.variantName) ?? null;
        const unitPrice = getUnitPrice(menu, channel, variant);
        return [{ ...line, menu, unitPrice, subtotal: unitPrice * line.qty }];
      }),
    [cart, menuById, channel],
  );

  // Stok yang tersisa setelah dikurangi isi keranjang, supaya keranjang tidak bisa melebihi stok.
  const remainingStockById = useMemo(
    () =>
      applyStockUsage(
        stockById,
        sumIngredientUsage(pricedLines.map((line) => ({ qty: line.qty, stock_links: line.menu.stock_links })), stockById),
      ),
    [stockById, pricedLines],
  );

  // Kemasan dipilih kasir saat checkout, jadi stoknya tidak membatasi isi keranjang.
  const packagingOptions = useMemo(
    () =>
      stockItems
        .filter((stock) => stock.is_active && stock.is_packaging === true)
        .map((stock) => ({
          stockItemId: stock.id,
          name: stock.name,
          unit: stock.unit,
          availableQty: stock.current_qty,
        })),
    [stockItems],
  );
  const defaultPackaging = useMemo(
    () => buildPackagingPlan(pricedLines.map((line) => ({ qty: line.qty, stock_links: line.menu.stock_links })), stockById)
      .map(({ stock_item_id, qty }) => ({ stockItemId: stock_item_id, qty })),
    [pricedLines, stockById],
  );

  const totalItems = pricedLines.reduce((sum, line) => sum + line.qty, 0);
  const total = pricedLines.reduce((sum, line) => sum + line.subtotal, 0);

  const draftViews = useMemo<OrderDraftView[]>(
    () =>
      drafts.map((draft) => {
        let draftTotal = 0;
        let itemCount = 0;
        const items = draft.lines.map((line) => {
          const menu = menuById.get(line.menu_item_id);
          const isAvailable = menu !== undefined && menu.is_available;
          const variant = isAvailable
            ? menu.variants.find((option) => option.name === line.variant_name) ?? null
            : null;
          const unitPrice = isAvailable ? getUnitPrice(menu, draft.channel, variant) : 0;
          draftTotal += unitPrice * line.qty;
          itemCount += line.qty;
          const options = [line.variant_name, line.sambal_option].filter(Boolean).join(' • ');
          const name = menu?.name ?? line.name;
          return `${line.qty}× ${name}${options !== '' ? ` (${options})` : ''}${isAvailable ? '' : ' — tidak tersedia'}`;
        });
        return {
          id: draft.id,
          label: draft.label,
          channel: draft.channel,
          updatedAt: draft.updated_at,
          itemCount,
          total: draftTotal,
          items,
        };
      }),
    [drafts, menuById],
  );
  const qtyInCartByMenu = new Map<string, number>();
  for (const line of pricedLines) {
    qtyInCartByMenu.set(line.menuItemId, (qtyInCartByMenu.get(line.menuItemId) ?? 0) + line.qty);
  }

  const hasOpenShift = openShift != null;
  const canPay = hasOpenShift && totalItems > 0;

  const keyword = search.trim().toLowerCase();
  const visibleMenus = menus
    .filter((menu) => categoryId === ALL_CATEGORIES || menu.category_id === categoryId)
    .filter((menu) => keyword === '' || menu.name.toLowerCase().includes(keyword))
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));

  useEffect(() => {
    if (pricedLines.length === 0) {
      setIsCartOpen(false);
      setIsCrosscheckOpen(false);
      setIsCheckoutOpen(false);
    }
  }, [pricedLines.length]);

  function remainingPortions(menu: MenuItem): number | null {
    return getAvailablePortions(menu, remainingStockById);
  }

  function addToCart(menu: MenuItem, selection: VariantSelection) {
    const portions = remainingPortions(menu);
    if (portions !== null && portions < selection.qty) {
      showToast(`Stok ${menu.name} tidak cukup.`, 'error');
      return;
    }
    setCart((current) =>
      mergeDuplicateLines([
        ...current,
        {
          id: crypto.randomUUID(),
          menuItemId: menu.id,
          variantName: selection.variantName,
          sambalOption: selection.sambalOption,
          note: selection.note,
          qty: selection.qty,
        },
      ]),
    );
  }

  function handleMenuTap(menu: MenuItem) {
    const portions = remainingPortions(menu);
    if (portions !== null && portions <= 0) {
      showToast(`Stok ${menu.name} sudah masuk keranjang semua.`, 'error');
      return;
    }
    if (menu.variants.length > 0 || menu.sambal_options.length > 0) setVariantMenu(menu);
    else addToCart(menu, { variantName: null, sambalOption: null, note: '', qty: 1 });
  }

  function changeQty(lineId: string, delta: number) {
    setCart((current) =>
      current.flatMap((line) => {
        if (line.id !== lineId) return [line];
        const qty = line.qty + delta;
        return qty > 0 ? [{ ...line, qty }] : [];
      }),
    );
  }

  async function handleSaveDraft(label: string): Promise<boolean> {
    try {
      await saveOrderDraft({
        storeId: store.id,
        label,
        channel,
        lines: pricedLines.map((line) => ({
          menu_item_id: line.menuItemId,
          name: line.menu.name,
          variant_name: line.variantName,
          sambal_option: line.sambalOption,
          note: line.note,
          qty: line.qty,
        })),
      });
      setCart([]);
      setIsCartOpen(false);
      setIsCrosscheckOpen(false);
      setIsCheckoutOpen(false);
      showToast('Draft pesanan disimpan.');
      return true;
    } catch (error) {
      console.error('Gagal menyimpan draft', error);
      showToast('Gagal menyimpan draft. Coba lagi.', 'error');
      return false;
    }
  }

  async function handleResumeDraft(draftId: string) {
    const draft = drafts.find((item) => item.id === draftId);
    if (!draft) return;
    const restored: CartLine[] = [];
    let dropped = 0;
    for (const line of draft.lines) {
      const menu = menuById.get(line.menu_item_id);
      const isAvailable = menu !== undefined && menu.is_available;
      const variantValid = line.variant_name === null || menu?.variants.some((option) => option.name === line.variant_name);
      const sambalValid = line.sambal_option === null || menu?.sambal_options.includes(line.sambal_option);
      if (!isAvailable || line.qty <= 0 || !variantValid || !sambalValid) {
        dropped += 1;
        continue;
      }
      restored.push({
        id: crypto.randomUUID(),
        menuItemId: menu.id,
        variantName: line.variant_name,
        sambalOption: line.sambal_option,
        note: line.note,
        qty: line.qty,
      });
    }
    if (restored.length === 0) {
      showToast('Semua menu di draft sudah tidak tersedia.', 'error');
      return;
    }
    try {
      await deleteOrderDraft(draft.id);
    } catch (error) {
      console.error('Gagal menghapus draft', error);
    }
    setCart(mergeDuplicateLines(restored));
    setChannel(draft.channel);
    setIsDraftListOpen(false);
    if (dropped > 0) showToast(`${dropped} item di draft sudah tidak tersedia dan dilewati.`, 'error');
    else showToast('Draft dilanjutkan.');
  }

  async function handleDeleteDraft(draftId: string) {
    try {
      await deleteOrderDraft(draftId);
      showToast('Draft dihapus.');
    } catch (error) {
      console.error('Gagal menghapus draft', error);
      showToast('Gagal menghapus draft. Coba lagi.', 'error');
    }
  }

  async function handleConfirmPayment(
    paymentMethod: PaymentMethod,
    cashReceived: number,
    packaging: PackagingSelection[],
  ): Promise<boolean> {
    try {
      const order = await completeOrder({
        storeId: store.id,
        channel,
        paymentMethod,
        cashReceived,
        packaging,
        cashierName: activeStaff?.name ?? '-',
        lines: pricedLines.map((line) => ({
          menuItemId: line.menuItemId,
          variantName: line.variantName,
          sambalOption: line.sambalOption,
          note: line.note,
          qty: line.qty,
        })),
      });
      setCart([]);
      setIsCheckoutOpen(false);
      setIsCartOpen(false);
      setReceiptOrder(order);
      showToast(`Pesanan ${order.order_number} tersimpan!`);
      return true;
    } catch (error) {
      const message = error instanceof ActionError ? ORDER_ERROR_MESSAGES[error.code] : undefined;
      if (!message) console.error('Gagal menyimpan pesanan', error);
      showToast(message ?? 'Gagal menyimpan pesanan. Coba lagi.', 'error');
      return false;
    }
  }

  return (
    <div className={totalItems > 0 ? 'page-shell-with-cart' : 'page-shell'}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="page-title">Kasir</h2>
        <button
          type="button"
          onClick={() => setIsDraftListOpen(true)}
          className="btn btn-secondary min-h-11 rounded-full px-3 text-sm"
        >
          <FileText size={16} className="text-brand" aria-hidden="true" />
          Draft{drafts.length > 0 ? ` (${drafts.length})` : ''}
        </button>
      </div>

      <WelcomeChecklist />

      <ReadyStockSummaryCard summary={readySummary} />

      {openShift === null && (
        <div className="alert alert-warning mb-4 p-4">
          <div className="flex items-start gap-3">
            <Wallet size={24} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-bold">Kasir belum dibuka</p>
              <p className="text-sm">Buka kasir dulu supaya pesanan bisa dibayar.</p>
            </div>
          </div>
          <button type="button" onClick={onGoToShift} className="btn btn-primary mt-3 w-full min-h-12">
            Buka Kasir Sekarang
          </button>
        </div>
      )}

      <p className="section-label">Saluran Penjualan</p>
      <div role="radiogroup" aria-label="Saluran penjualan" className="no-scrollbar -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1">
        {CHANNELS.map((key) => {
          const isSelected = key === channel;
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => setChannel(key)}
              className={`chip ${
                isSelected
                  ? isOjolChannel(key)
                    ? 'border-info bg-info text-white'
                    : 'chip-active'
                  : ''
              }`}
            >
              {CHANNEL_LABELS[key]}
            </button>
          );
        })}
      </div>
      {isOjolChannel(channel) && (
        <p className="mt-2 text-xs font-medium text-info">Harga ojol aktif — komisi dihitung otomatis di laporan.</p>
      )}

      <div className="mt-4 flex min-h-12 items-center gap-2 rounded-xl border border-line-strong bg-surface px-4 transition-[border-color,box-shadow] duration-150 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand-border">
        <Search size={20} className="shrink-0 text-subtle" aria-hidden="true" />
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label="Cari menu"
          placeholder="Cari menu..."
          autoComplete="off"
          className="w-full min-w-0 bg-transparent py-2 text-base text-ink outline-none placeholder:text-subtle"
        />
      </div>

      <p className="section-label mt-4">Kategori Menu</p>
      <div role="tablist" aria-label="Kategori menu" className="no-scrollbar -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1">
        {[{ id: ALL_CATEGORIES, name: 'Semua' }, ...activeCategories].map((category) => {
          const isSelected = category.id === categoryId;
          return (
            <button
              key={category.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setCategoryId(category.id)}
              className={`chip ${isSelected ? 'chip-active' : 'border-transparent bg-surface-muted'}`}
            >
              {category.name}
            </button>
          );
        })}
      </div>

      {visibleMenus.length === 0 ? (
        <div className="mt-3">
          <EmptyState
            icon={Search}
            title="Menu tidak ditemukan"
            description="Coba kata lain atau lihat semua kategori."
            action={
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setCategoryId(ALL_CATEGORIES);
                }}
                className="btn btn-secondary w-full"
              >
                Tampilkan Semua Menu
              </button>
            }
          />
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-3">
          {visibleMenus.map((menu) => (
            <MenuCard
              key={menu.id}
              menu={menu}
              categoryLabel={categoryId === ALL_CATEGORIES ? categoryNames.get(menu.category_id) || 'Tanpa Kategori' : undefined}
              price={getUnitPrice(menu, channel)}
              portions={remainingPortions(menu)}
              isSoldOut={isMenuSoldOut(menu, stockById)}
              isLowStock={menu.stock_links.some((link) => {
                const remaining = remainingStockById.get(link.stock_item_id);
                return !remaining || remaining.current_qty <= remaining.min_alert_qty;
              })}
              qtyInCart={qtyInCartByMenu.get(menu.id) ?? 0}
              onTap={() => handleMenuTap(menu)}
            />
          ))}
        </div>
      )}

      {totalItems > 0 && (
        <div className="animate-sheet-in fixed right-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] left-0 z-20 mx-auto max-w-lg px-3 pb-2">
          <div className="flex items-center gap-2 rounded-2xl bg-ink p-2 text-white shadow-lg">
            <button
              type="button"
              onClick={() => setIsCartOpen(true)}
              aria-label={`Keranjang: ${totalItems} item, ${formatRupiah(total)}. Ketuk untuk ubah`}
              className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl px-2 text-left transition-transform duration-150 active:scale-[0.98]"
            >
              <ShoppingCart size={22} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block truncate font-bold tabular-nums">
                  {totalItems} Item • {formatRupiah(total)}
                </span>
                <span className="block truncate text-xs text-line-strong">Ketuk untuk ubah pesanan</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => setIsCrosscheckOpen(true)}
              disabled={!canPay}
              className="btn btn-primary min-h-12 shrink-0 px-5"
            >
              Bayar
              <ArrowRight size={18} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {variantMenu && (
        <VariantModal
          menu={variantMenu}
          channel={channel}
          maxQty={remainingPortions(variantMenu)}
          onAdd={(selection) => {
            addToCart(variantMenu, selection);
            setVariantMenu(null);
          }}
          onClose={() => setVariantMenu(null)}
        />
      )}

      {isCartOpen && pricedLines.length > 0 && (
        <CartDrawer
          lines={pricedLines}
          total={total}
          canIncrease={(line) => {
            const portions = remainingPortions(line.menu);
            return portions === null || portions > 0;
          }}
          onChangeQty={changeQty}
          onRemove={(lineId) => setCart((current) => current.filter((line) => line.id !== lineId))}
          onChangeNote={(lineId, note) =>
            setCart((current) => current.map((line) => (line.id === lineId ? { ...line, note } : line)))
          }
          onNoteDone={() =>
            setCart((current) => mergeDuplicateLines(current.map((line) => ({ ...line, note: line.note.trim() }))))
          }
          onSaveDraft={handleSaveDraft}
          onClear={() => setCart([])}
          onClose={() => setIsCartOpen(false)}
        />
      )}

      {isDraftListOpen && (
        <OrderDraftListModal
          drafts={draftViews}
          onResume={(draftId) => void handleResumeDraft(draftId)}
          onDelete={(draftId) => void handleDeleteDraft(draftId)}
          onClose={() => setIsDraftListOpen(false)}
        />
      )}

      {isCrosscheckOpen && canPay && (
        <OrderCrosscheckModal
          lines={pricedLines.map((line) => ({
            id: line.id,
            categoryName: categoryNames.get(line.menu.category_id) || 'Tanpa Kategori',
            menuName: line.menu.name,
            variantName: line.variantName,
            sambalOption: line.sambalOption,
            note: line.note,
            qty: line.qty,
            unitPrice: line.unitPrice,
            subtotal: line.subtotal,
          }))}
          total={total}
          itemCount={totalItems}
          channel={channel}
          onProceed={() => {
            setIsCrosscheckOpen(false);
            setIsCheckoutOpen(true);
          }}
          onEdit={() => {
            setIsCrosscheckOpen(false);
            setIsCartOpen(true);
          }}
          onClose={() => setIsCrosscheckOpen(false)}
        />
      )}

      {isCheckoutOpen && canPay && (
        <CheckoutModal
          total={total}
          itemCount={totalItems}
          channel={channel}
          qrisImageData={store.qris_image_data}
          packagingOptions={packagingOptions}
          defaultPackaging={defaultPackaging}
          onConfirm={handleConfirmPayment}
          onClose={() => setIsCheckoutOpen(false)}
        />
      )}

      {receiptOrder && <ReceiptModal store={store} order={receiptOrder} onClose={() => setReceiptOrder(null)} />}
    </div>
  );
}
