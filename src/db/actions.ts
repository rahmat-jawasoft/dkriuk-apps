import {
  buildCartKey,
  buildPackagingPlan,
  buildOrderNumber,
  calculateCashDiff,
  calculateExpectedDrawerCash,
  getCommissionAmount,
  getUnitHpp,
  getUnitPrice,
  roundQty,
  sumIngredientUsage,
  sumStockUsage,
} from '../lib/calculations';
import { DEFAULT_CASHIER_PIN, DEFAULT_OWNER_PIN, hashPin, isValidPinFormat, verifyPin } from '../lib/crypto';
import { endOfLocalDay, startOfLocalDay } from '../lib/format';
import type {
  Category,
  Expense,
  ExpenseCategory,
  MenuItem,
  MenuStockLink,
  MenuVariantOption,
  OjolChannel,
  Order,
  OrderChannel,
  OrderDraft,
  OrderDraftLine,
  OrderLineItem,
  PaymentMethod,
  Shift,
  StaffPin,
  StaffRole,
  StockItem,
  StockMovement,
  StockType,
  Store,
  SyncQueueItem,
} from '../types/models';
import { isExtraSauceStock, normalizeStockCategory, STOCK_CATEGORY_MAX_LENGTH } from '../lib/stockCategories';
import { buildTelegramOutboxItem, isTelegramConfigured } from '../lib/telegram';
import { db } from './dexie';

export type SyncTableName = SyncQueueItem['table_name'];

export type ActionErrorCode =
  | 'SHIFT_SUDAH_DIBUKA'
  | 'SHIFT_BELUM_DIBUKA'
  | 'SHIFT_TIDAK_DITEMUKAN'
  | 'SHIFT_SUDAH_DITUTUP'
  | 'NOMINAL_TIDAK_VALID'
  | 'NAMA_KOSONG'
  | 'TOKO_TIDAK_DITEMUKAN'
  | 'KERANJANG_KOSONG'
  | 'JUMLAH_TIDAK_VALID'
  | 'MENU_TIDAK_TERSEDIA'
  | 'PILIHAN_TIDAK_VALID'
  | 'STOK_TIDAK_CUKUP'
  | 'UANG_KURANG'
  | 'STOK_TIDAK_DITEMUKAN'
  | 'INVALID_STOCK_CATEGORY'
  | 'KATEGORI_TIDAK_DITEMUKAN'
  | 'MENU_TIDAK_DITEMUKAN'
  | 'STAF_TIDAK_DITEMUKAN'
  | 'PIN_TIDAK_VALID'
  | 'PIN_TERLALU_MUDAH'
  | 'PIN_SUDAH_DIPAKAI'
  | 'PEMILIK_TERAKHIR'
  | 'PERSEN_TIDAK_VALID'
  | 'GAMBAR_TIDAK_VALID'
  | 'PESANAN_TIDAK_DITEMUKAN'
  | 'PESANAN_SUDAH_DIBATALKAN'
  | 'ALASAN_KOSONG'
  | 'KEMASAN_TIDAK_VALID'
  | 'STOK_SAUS_TIDAK_VALID'
  | 'RESEP_PRODUKSI_TIDAK_VALID'
  | 'PRODUKSI_TIDAK_DIDUKUNG'
  | 'TOKO_SUDAH_TERHUBUNG'
  | 'TELEGRAM_TIDAK_VALID';

/** Error dari aturan bisnis. `code` (sama dengan `message`) dipakai halaman untuk memilih pesan ke pengguna. */
export class ActionError extends Error {
  readonly code: ActionErrorCode;

  constructor(code: ActionErrorCode) {
    super(code);
    this.name = 'ActionError';
    this.code = code;
  }
}

/** Uang wajib bilangan bulat dan tidak negatif (Aturan 2). */
function isValidMoney(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * Catat record ke antrean sync. WAJIB dipanggil di dalam transaksi Dexie yang sama
 * dengan penulisan record-nya (transaksi itu harus menyertakan db.sync_queue).
 * Satu baris antrean per record: baris lama untuk record yang sama dihapus dulu.
 */
export async function enqueueSync(tableName: SyncTableName, record: { id: string }): Promise<void> {
  await db.sync_queue.where('[table_name+record_id]').equals([tableName, record.id]).delete();
  await db.sync_queue.add({
    table_name: tableName,
    record_id: record.id,
    payload: { ...record },
    created_at: new Date().toISOString(),
    retry_count: 0,
    last_error: null,
  });
}

/**
 * Simpan satu record (kategori, menu, stok, PIN, profil toko):
 * set updated_at ke waktu sekarang, put ke tabel, lalu masukkan ke antrean sync.
 */
export async function saveRecord<T extends { id: string; updated_at: string }>(
  tableName: SyncTableName,
  record: T,
): Promise<T> {
  const saved: T = { ...record, updated_at: new Date().toISOString() };
  const table = db.table<T, string>(tableName);
  await db.transaction('rw', [table, db.sync_queue], async () => {
    await table.put(saved);
    await enqueueSync(tableName, saved);
  });
  return saved;
}

/** Shift yang sedang buka di toko ini, atau undefined jika kasir belum dibuka. */
export function getOpenShift(storeId: string): Promise<Shift | undefined> {
  return db.shifts
    .where('status')
    .equals('open')
    .filter((shift) => shift.store_id === storeId)
    .first();
}

export interface SaveOrderDraftInput {
  storeId: string;
  label: string;
  channel: OrderChannel;
  lines: OrderDraftLine[];
}

/**
 * Simpan pesanan belum selesai sebagai draft dan masukkan ke antrean sync agar bisa
 * dilanjutkan di perangkat lain dengan akun toko yang sama. Draft tidak mengubah laporan atau stok.
 */
export async function saveOrderDraft(input: SaveOrderDraftInput): Promise<OrderDraft> {
  const lines = input.lines
    .filter((line) => Number.isSafeInteger(line.qty) && line.qty > 0)
    .map((line) => ({ ...line, note: line.note.trim() }));
  if (lines.length === 0) throw new ActionError('KERANJANG_KOSONG');
  const now = new Date().toISOString();
  const draft: OrderDraft = {
    id: crypto.randomUUID(),
    store_id: input.storeId,
    label: input.label.trim().slice(0, 60),
    channel: input.channel,
    lines,
    is_deleted: false,
    created_at: now,
    updated_at: now,
  };
  await db.transaction('rw', [db.order_drafts, db.sync_queue], async () => {
    await db.order_drafts.add(draft);
    await enqueueSync('order_drafts', draft);
  });
  return draft;
}

/** Semua draft toko yang belum dihapus, terbaru lebih dulu. */
export async function listOrderDrafts(storeId: string): Promise<OrderDraft[]> {
  const drafts = await db.order_drafts.where('store_id').equals(storeId).toArray();
  return drafts
    .filter((draft) => draft.is_deleted !== true)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

/** Hapus draft secara sementara (soft-delete) supaya penghapusannya ikut tersinkron ke perangkat lain. */
export async function deleteOrderDraft(draftId: string): Promise<void> {
  await db.transaction('rw', [db.order_drafts, db.sync_queue], async () => {
    const existing = await db.order_drafts.get(draftId);
    if (!existing || existing.is_deleted === true) return;
    const deleted: OrderDraft = { ...existing, is_deleted: true, updated_at: new Date().toISOString() };
    await db.order_drafts.put(deleted);
    await enqueueSync('order_drafts', deleted);
  });
}

export interface OpenShiftInput {
  storeId: string;
  cashierId: string;
  cashierName: string;
  openingCash: number;
}

/** Buka Kasir. Ditolak (SHIFT_SUDAH_DIBUKA) jika toko ini masih punya shift yang buka. */
export async function openShift(input: OpenShiftInput): Promise<Shift> {
  if (!isValidMoney(input.openingCash)) throw new ActionError('NOMINAL_TIDAK_VALID');

  return db.transaction('rw', [db.shifts, db.sync_queue], async () => {
    if (await getOpenShift(input.storeId)) throw new ActionError('SHIFT_SUDAH_DIBUKA');

    const now = new Date().toISOString();
    const shift: Shift = {
      id: crypto.randomUUID(),
      store_id: input.storeId,
      cashier_id: input.cashierId,
      cashier_name: input.cashierName,
      opened_at: now,
      closed_at: null,
      opening_cash: input.openingCash,
      closing_cash_actual: null,
      closing_cash_expected: null,
      cash_diff: null,
      status: 'open',
      notes: '',
      updated_at: now,
    };
    await db.shifts.add(shift);
    await enqueueSync('shifts', shift);
    return shift;
  });
}

export interface CloseShiftInput {
  shiftId: string;
  /** Uang fisik yang dihitung kasir di laci. */
  closingCashActual: number;
  notes?: string;
}

/**
 * Tutup Kasir. "Uang Tunai Seharusnya" dihitung ulang di dalam transaksi dari order dan
 * pengeluaran shift ini, jadi angka yang tersimpan tidak bergantung pada angka di layar.
 */
export async function closeShift(input: CloseShiftInput): Promise<Shift> {
  if (!isValidMoney(input.closingCashActual)) throw new ActionError('NOMINAL_TIDAK_VALID');

  return db.transaction('rw', [db.shifts, db.orders, db.expenses, db.sync_queue], async () => {
    const shift = await db.shifts.get(input.shiftId);
    if (!shift) throw new ActionError('SHIFT_TIDAK_DITEMUKAN');
    if (shift.status !== 'open') throw new ActionError('SHIFT_SUDAH_DITUTUP');

    const orders = await db.orders.where('shift_id').equals(shift.id).toArray();
    const expenses = await db.expenses.where('shift_id').equals(shift.id).toArray();
    const { closingCashExpected } = calculateExpectedDrawerCash(shift, orders, expenses);

    const now = new Date().toISOString();
    const closed: Shift = {
      ...shift,
      status: 'closed',
      closed_at: now,
      closing_cash_actual: input.closingCashActual,
      closing_cash_expected: closingCashExpected,
      cash_diff: calculateCashDiff(input.closingCashActual, closingCashExpected),
      notes: (input.notes ?? '').trim(),
      updated_at: now,
    };
    await db.shifts.put(closed);
    await enqueueSync('shifts', closed);
    return closed;
  });
}

export interface AddExpenseInput {
  storeId: string;
  category: ExpenseCategory;
  title: string;
  amount: number;
  /** Diabaikan (dipaksa false) jika kasir belum dibuka. */
  paidFromDrawer: boolean;
  createdBy: string;
}

/**
 * Catat pengeluaran. Shift-nya ditentukan di sini: shift yang sedang buka, atau null jika
 * kasir belum dibuka (mis. belanja subuh di pasar). Tanpa shift, uang tidak mungkin diambil
 * dari laci, jadi paid_from_drawer dipaksa false.
 */
export async function addExpense(input: AddExpenseInput): Promise<Expense> {
  const title = input.title.trim();
  if (title === '') throw new ActionError('NAMA_KOSONG');
  if (!isValidMoney(input.amount) || input.amount === 0) throw new ActionError('NOMINAL_TIDAK_VALID');

  return db.transaction('rw', [db.shifts, db.expenses, db.sync_queue], async () => {
    const shift = await getOpenShift(input.storeId);
    const now = new Date().toISOString();
    const expense: Expense = {
      id: crypto.randomUUID(),
      store_id: input.storeId,
      shift_id: shift?.id ?? null,
      category: input.category,
      title,
      amount: input.amount,
      paid_from_drawer: shift ? input.paidFromDrawer : false,
      created_by: input.createdBy,
      created_at: now,
      updated_at: now,
    };
    await db.expenses.add(expense);
    await enqueueSync('expenses', expense);
    return expense;
  });
}

export interface OrderLineInput {
  menuItemId: string;
  /** Wajib diisi jika menu punya varian potongan; wajib null jika tidak punya. */
  variantName: string | null;
  /** Wajib diisi jika menu punya pilihan sambal; wajib null jika tidak punya. */
  sambalOption: string | null;
  note: string;
  qty: number;
}

export interface PackagingInput {
  stockItemId: string;
  /** Bilangan bulat >= 0; 0 berarti kemasan ini tidak dipakai. */
  qty: number;
}

export interface CompleteOrderInput {
  storeId: string;
  channel: OrderChannel;
  paymentMethod: PaymentMethod;
  lines: OrderLineInput[];
  /** Pilihan kemasan kasir. Tanpa ini, dipakai rencana otomatis dari resep menu. */
  packaging?: readonly PackagingInput[];
  /** Uang yang diterima dari pembeli. Hanya dipakai jika paymentMethod 'cash'. */
  cashReceived?: number;
  /** Pembeli minta saus/sambal dilebihkan (gratis). */
  extraSauce?: boolean;
  cashierName: string;
}

/**
 * Kemasan yang dipakai: pilihan kasir, atau rencana otomatis bila kasir tidak mengubah apa pun.
 * Hanya stok kemasan aktif yang boleh dipilih. Salinan ini yang disimpan di order untuk void.
 */
function resolvePackaging(
  selection: readonly PackagingInput[] | undefined,
  items: readonly OrderLineItem[],
  stockById: ReadonlyMap<string, StockItem>,
  storeId: string,
): MenuStockLink[] {
  if (selection === undefined) return buildPackagingPlan(items, stockById);

  const merged = new Map<string, number>();
  for (const entry of selection) {
    const stock = stockById.get(entry.stockItemId);
    if (!Number.isSafeInteger(entry.qty) || entry.qty < 0 ||
        !stock || stock.store_id !== storeId || !stock.is_active || stock.is_packaging !== true) {
      throw new ActionError('KEMASAN_TIDAK_VALID');
    }
    if (entry.qty > 0) merged.set(entry.stockItemId, (merged.get(entry.stockItemId) ?? 0) + entry.qty);
  }
  return [...merged]
    .sort(([a], [b]) => a.localeCompare(b, 'id'))
    .map(([stock_item_id, qty]) => ({ stock_item_id, qty }));
}

function resolveVariant(menu: MenuItem, variantName: string | null): MenuVariantOption | null {
  if (menu.variants.length === 0) {
    if (variantName !== null) throw new ActionError('PILIHAN_TIDAK_VALID');
    return null;
  }
  const variant = menu.variants.find((option) => option.name === variantName);
  if (!variant) throw new ActionError('PILIHAN_TIDAK_VALID');
  return variant;
}

function resolveSambal(menu: MenuItem, sambalOption: string | null): string | null {
  if (menu.sambal_options.length === 0) {
    if (sambalOption !== null) throw new ActionError('PILIHAN_TIDAK_VALID');
    return null;
  }
  if (sambalOption === null || !menu.sambal_options.includes(sambalOption)) {
    throw new ActionError('PILIHAN_TIDAK_VALID');
  }
  return sambalOption;
}

/**
 * Selesaikan Transaksi. Semuanya dalam SATU transaksi Dexie: jika ada yang gagal
 * (kasir belum dibuka, menu tidak tersedia, stok tidak cukup, uang kurang), tidak ada yang tersimpan.
 * Harga, HPP, dan komisi dihitung di sini dari data menu dan toko, bukan dari angka di layar.
 */
export async function completeOrder(input: CompleteOrderInput): Promise<Order> {
  if (input.lines.length === 0) throw new ActionError('KERANJANG_KOSONG');
  for (const line of input.lines) {
    if (!Number.isSafeInteger(line.qty) || line.qty <= 0) throw new ActionError('JUMLAH_TIDAK_VALID');
  }

  const tables = [
    db.stores, db.shifts, db.categories, db.menu_items, db.stock_items, db.stock_movements, db.orders, db.sync_queue, db.telegram_outbox,
  ];
  return db.transaction('rw', tables, async () => {
    const shift = await getOpenShift(input.storeId);
    if (!shift) throw new ActionError('SHIFT_BELUM_DIBUKA');
    const store = await db.stores.get(input.storeId);
    if (!store) throw new ActionError('TOKO_TIDAK_DITEMUKAN');
    const categoryNames = new Map(
      (await db.categories.where('store_id').equals(input.storeId).toArray())
        .map((category) => [category.id, category.name]),
    );

    // Baris dengan menu, varian, sambal, dan catatan yang sama digabung menjadi satu item.
    const itemsByKey = new Map<string, OrderLineItem>();
    for (const line of input.lines) {
      const menu = await db.menu_items.get(line.menuItemId);
      if (!menu || menu.store_id !== input.storeId || !menu.is_available || menu.is_deleted === true) {
        throw new ActionError('MENU_TIDAK_TERSEDIA');
      }
      const variant = resolveVariant(menu, line.variantName);
      const sambalOption = resolveSambal(menu, line.sambalOption);
      const note = line.note.trim();
      const cartKey = buildCartKey(menu.id, variant?.name ?? null, sambalOption, note);
      const unitPrice = getUnitPrice(menu, input.channel, variant);
      const unitHpp = getUnitHpp(menu, variant);
      const qty = (itemsByKey.get(cartKey)?.qty ?? 0) + line.qty;

      itemsByKey.set(cartKey, {
        cart_key: cartKey,
        menu_item_id: menu.id,
        name: menu.name,
        category_name: categoryNames.get(menu.category_id) ?? null,
        variant_name: variant?.name ?? null,
        sambal_option: sambalOption,
        note,
        qty,
        unit_price: unitPrice,
        unit_hpp: unitHpp,
        subtotal_revenue: qty * unitPrice,
        subtotal_hpp: qty * unitHpp,
        stock_links: menu.stock_links.map((link) => ({ ...link })),
      });
    }
    const stockById = new Map(
      (await db.stock_items.where('store_id').equals(input.storeId).toArray())
        .filter((stock) => stock.is_deleted !== true)
        .map((stock) => [stock.id, stock]),
    );
    const packagingUsed = resolvePackaging(input.packaging, [...itemsByKey.values()], stockById, input.storeId);

    // Saus lebih memakai bahan stok yang dipilih pemilik di Pengaturan (bila sudah diatur).
    let extraSauceUsed: MenuStockLink | null = null;
    const sauceLink = store.extra_sauce_stock ?? null;
    if (input.extraSauce === true && sauceLink && sauceLink.qty > 0) {
      const sauceStock = stockById.get(sauceLink.stock_item_id);
      if (sauceStock && sauceStock.is_active && sauceStock.is_packaging !== true) {
        extraSauceUsed = { stock_item_id: sauceLink.stock_item_id, qty: roundQty(sauceLink.qty) };
      }
    }
    // Link kemasan pada resep hanya dipakai untuk rencana default. Pemakaian aslinya ada di packaging_used,
    // jadi link item sengaja disimpan tanpa kemasan agar void tidak mengembalikan dua kali.
    const items = [...itemsByKey.values()].map((item) => ({
      ...item,
      stock_links: item.stock_links.filter(
        (link) => stockById.get(link.stock_item_id)?.is_packaging !== true),
    }));
    const totalRevenue = items.reduce((sum, item) => sum + item.subtotal_revenue, 0);
    const totalHpp = items.reduce((sum, item) => sum + item.subtotal_hpp, 0);

    let cashReceived = 0;
    if (input.paymentMethod === 'cash') {
      cashReceived = input.cashReceived ?? 0;
      if (!isValidMoney(cashReceived)) throw new ActionError('NOMINAL_TIDAK_VALID');
      if (cashReceived < totalRevenue) throw new ActionError('UANG_KURANG');
    }

    const now = new Date();
    const nowIso = now.toISOString();
    // Nomor urut = jumlah order pada hari LOKAL yang sama (termasuk yang voided) + 1.
    const orderCountToday = await db.orders
      .where('created_at')
      .between(startOfLocalDay(now).toISOString(), endOfLocalDay(now).toISOString(), true, true)
      .filter((order) => order.store_id === input.storeId)
      .count();

    const order: Order = {
      id: crypto.randomUUID(),
      store_id: input.storeId,
      shift_id: shift.id,
      order_number: buildOrderNumber(now, orderCountToday),
      channel: input.channel,
      payment_method: input.paymentMethod,
      items,
      packaging_used: packagingUsed,
      extra_sauce: input.extraSauce === true,
      extra_sauce_used: extraSauceUsed,
      total_revenue: totalRevenue,
      total_hpp: totalHpp,
      commission_amount: getCommissionAmount(input.channel, totalRevenue, store),
      cash_received: cashReceived,
      change_amount: input.paymentMethod === 'cash' ? cashReceived - totalRevenue : 0,
      status: 'completed',
      void_reason: null,
      cashier_name: input.cashierName,
      created_at: nowIso,
      updated_at: nowIso,
    };

    // Satu StockMovement per stok yang terpakai. Stok tidak boleh menjadi minus.
    const usage = sumIngredientUsage(items, stockById);
    for (const link of packagingUsed) {
      usage.set(link.stock_item_id, roundQty((usage.get(link.stock_item_id) ?? 0) + link.qty));
    }
    if (extraSauceUsed) {
      usage.set(extraSauceUsed.stock_item_id, roundQty((usage.get(extraSauceUsed.stock_item_id) ?? 0) + extraSauceUsed.qty));
    }
    for (const [stockItemId, usedQty] of usage) {
      const stock = stockById.get(stockItemId);
      if (!stock || !stock.is_active || stock.current_qty + 1e-9 < usedQty) {
        throw new ActionError('STOK_TIDAK_CUKUP');
      }
      const updatedStock: StockItem = {
        ...stock,
        current_qty: roundQty(stock.current_qty - usedQty),
        updated_at: nowIso,
      };
      const movement: StockMovement = {
        id: crypto.randomUUID(),
        store_id: input.storeId,
        stock_item_id: stockItemId,
        delta_qty: -usedQty,
        reason: 'sale',
        note: order.order_number,
        created_at: nowIso,
        updated_at: nowIso,
      };
      await db.stock_items.put(updatedStock);
      await enqueueSync('stock_items', updatedStock);
      await db.stock_movements.add(movement);
      await enqueueSync('stock_movements', movement);
    }

    await db.orders.add(order);
    await enqueueSync('orders', order);
    if (isTelegramConfigured(store)) {
      await db.telegram_outbox.add(buildTelegramOutboxItem(store, order, 'payment'));
    }
    return order;
  });
}

// ---------------------------------------------------------------------------
// Phase 6: stok bahan, kategori, menu, staf & PIN, dan profil toko
// ---------------------------------------------------------------------------

/** Jumlah stok: angka biasa, tidak negatif, dibulatkan ke 3 desimal. */
function isValidQty(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

export type AdjustStockInput =
  | { stockItemId: string; reason: 'restock'; addQty: number; note?: string }
  | { stockItemId: string; reason: 'adjustment'; deltaQty: number; note?: string };

/**
 * Restock (menambah `addQty`) atau Penyesuaian Stok (menambah/mengurangi sesuai `deltaQty`;
 * positif menambah, negatif mengurangi). Mengubah current_qty dan mencatat satu StockMovement
 * dalam satu transaksi. Penyesuaian 0 tidak mencatat apa pun.
 */
export async function adjustStock(input: AdjustStockInput): Promise<StockItem> {
  return db.transaction('rw', [db.stock_items, db.stock_movements, db.sync_queue], async () => {
    const stock = await db.stock_items.get(input.stockItemId);
    if (!stock || stock.is_deleted === true) throw new ActionError('STOK_TIDAK_DITEMUKAN');

    let delta: number;
    if (input.reason === 'restock') {
      delta = isValidQty(input.addQty) ? roundQty(input.addQty) : 0;
      if (delta <= 0) throw new ActionError('JUMLAH_TIDAK_VALID');
    } else {
      if (!Number.isFinite(input.deltaQty)) throw new ActionError('JUMLAH_TIDAK_VALID');
      delta = roundQty(input.deltaQty);
      if (delta === 0) return stock;
      if (roundQty(stock.current_qty + delta) < 0) throw new ActionError('STOK_TIDAK_CUKUP');
    }

    const now = new Date().toISOString();
    const updated: StockItem = { ...stock, current_qty: roundQty(stock.current_qty + delta), updated_at: now };
    const movement: StockMovement = {
      id: crypto.randomUUID(),
      store_id: stock.store_id,
      stock_item_id: stock.id,
      delta_qty: delta,
      reason: input.reason,
      note: (input.note ?? '').trim(),
      created_at: now,
      updated_at: now,
    };
    await db.stock_items.put(updated);
    await enqueueSync('stock_items', updated);
    await db.stock_movements.add(movement);
    await enqueueSync('stock_movements', movement);
    return updated;
  });
}

export interface SaveStockItemInput {
  storeId: string;
  /** Kosong = bahan stok baru. */
  stockItemId?: string;
  name: string;
  categoryName?: string | null; // undefined saat edit: pertahankan nilai sebelumnya
  unit: string;
  minAlertQty: number;
  /** Hanya untuk bahan baru; dicatat sebagai StockMovement 'restock' bercatatan "Stok awal". */
  initialQty?: number;
  isActive?: boolean;
  /** true untuk kemasan/plastik yang dipilih kasir saat checkout. undefined saat edit: pertahankan nilai sebelumnya. */
  isPackaging?: boolean;
  /** 'finished' untuk stok jadi siap jual; undefined saat edit: pertahankan nilai sebelumnya. */
  stockType?: StockType;
  /** Resep produksi stok jadi: bahan mentah yang berkurang per 1 satuan hasil. */
  productionInputs?: MenuStockLink[];
}

function normalizeProductionInputs(links: readonly MenuStockLink[]): MenuStockLink[] {
  return links.map((link) => ({ stock_item_id: link.stock_item_id, qty: roundQty(link.qty) }));
}

async function assertValidProductionInputs(
  storeId: string,
  targetId: string,
  links: readonly MenuStockLink[],
): Promise<void> {
  const seen = new Set<string>();
  for (const link of links) {
    if (!Number.isFinite(link.qty) || link.qty <= 0) throw new ActionError('RESEP_PRODUKSI_TIDAK_VALID');
    if (link.stock_item_id === targetId || seen.has(link.stock_item_id)) {
      throw new ActionError('RESEP_PRODUKSI_TIDAK_VALID');
    }
    seen.add(link.stock_item_id);
    const stock = await db.stock_items.get(link.stock_item_id);
    if (
      !stock ||
      stock.store_id !== storeId ||
      stock.is_deleted === true ||
      stock.is_packaging === true ||
      stock.stock_type === 'finished'
    ) {
      throw new ActionError('RESEP_PRODUKSI_TIDAK_VALID');
    }
  }
}

async function removeProductionReferences(storeId: string, stockItemId: string, now: string): Promise<void> {
  const allStock = await db.stock_items.where('store_id').equals(storeId).toArray();
  for (const item of allStock) {
    if (item.id === stockItemId || !item.production_inputs?.some((link) => link.stock_item_id === stockItemId)) continue;
    const updatedItem: StockItem = {
      ...item,
      production_inputs: item.production_inputs.filter((link) => link.stock_item_id !== stockItemId),
      updated_at: now,
    };
    await db.stock_items.put(updatedItem);
    await enqueueSync('stock_items', updatedItem);
  }
}

/** Tambah bahan stok baru atau ubah nama, satuan, batas peringatan, dan status aktifnya. Jumlah stok tidak diubah di sini. */
export async function saveStockItem(input: SaveStockItemInput): Promise<StockItem> {
  const name = input.name.trim();
  const unit = input.unit.trim();
  const category = normalizeStockCategory(input.categoryName);
  if (category && category.length > STOCK_CATEGORY_MAX_LENGTH) throw new ActionError('INVALID_STOCK_CATEGORY');
  if (name === '' || unit === '') throw new ActionError('NAMA_KOSONG');
  if (!isValidQty(input.minAlertQty)) throw new ActionError('JUMLAH_TIDAK_VALID');
  const initialQty = input.initialQty ?? 0;
  if (!isValidQty(initialQty)) throw new ActionError('JUMLAH_TIDAK_VALID');

  return db.transaction('rw', [db.stock_items, db.stock_movements, db.sync_queue], async () => {
    const now = new Date().toISOString();

    if (input.stockItemId) {
      const existing = await db.stock_items.get(input.stockItemId);
      if (!existing || existing.store_id !== input.storeId || existing.is_deleted === true) {
        throw new ActionError('STOK_TIDAK_DITEMUKAN');
      }
      const isPackaging = input.isPackaging ?? existing.is_packaging ?? false;
      const stockType: StockType = isPackaging ? 'raw' : (input.stockType ?? existing.stock_type ?? 'raw');
      const productionInputs =
        stockType === 'finished'
          ? normalizeProductionInputs(input.productionInputs ?? existing.production_inputs ?? [])
          : [];
      if (stockType === 'finished') {
        await assertValidProductionInputs(input.storeId, existing.id, productionInputs);
      }
      const updated: StockItem = {
        ...existing,
        name,
        category_name: input.categoryName === undefined ? existing.category_name ?? null : category,
        unit,
        min_alert_qty: roundQty(input.minAlertQty),
        stock_type: stockType,
        production_inputs: productionInputs,
        is_active: input.isActive ?? existing.is_active,
        is_packaging: isPackaging,
        updated_at: now,
      };
      await db.stock_items.put(updated);
      await enqueueSync('stock_items', updated);
      // Bahan yang berubah menjadi stok jadi/kemasan tidak lagi sah sebagai bahan mentah produksi.
      if (stockType === 'finished' || isPackaging) {
        await removeProductionReferences(input.storeId, updated.id, now);
      }
      return updated;
    }

    const isPackaging = input.isPackaging ?? false;
    const stockType: StockType = isPackaging ? 'raw' : (input.stockType ?? 'raw');
    const productionInputs =
      stockType === 'finished' ? normalizeProductionInputs(input.productionInputs ?? []) : [];
    if (stockType === 'finished') {
      await assertValidProductionInputs(input.storeId, '', productionInputs);
    }

    const created: StockItem = {
      id: crypto.randomUUID(),
      store_id: input.storeId,
      name,
      category_name: category,
      unit,
      current_qty: roundQty(initialQty),
      min_alert_qty: roundQty(input.minAlertQty),
      stock_type: stockType,
      production_inputs: productionInputs,
      is_active: input.isActive ?? true,
      is_packaging: isPackaging,
      is_deleted: false,
      updated_at: now,
    };
    await db.stock_items.add(created);
    await enqueueSync('stock_items', created);
    if (created.current_qty > 0) {
      const movement: StockMovement = {
        id: crypto.randomUUID(),
        store_id: input.storeId,
        stock_item_id: created.id,
        delta_qty: created.current_qty,
        reason: 'restock',
        note: 'Stok awal',
        created_at: now,
        updated_at: now,
      };
      await db.stock_movements.add(movement);
      await enqueueSync('stock_movements', movement);
    }
    return created;
  });
}

export interface ProduceStockInput {
  stockItemId: string;
  /** Jumlah satuan hasil jadi yang dibuat. */
  qty: number;
  note?: string;
}

/**
 * Catat produksi bahan jadi: tambah stok jadi dan kurangi bahan mentah sesuai resep
 * `production_inputs` dalam satu transaksi. Stok mentah tidak boleh menjadi minus.
 */
export async function produceStockItem(input: ProduceStockInput): Promise<StockItem> {
  if (!Number.isFinite(input.qty)) throw new ActionError('JUMLAH_TIDAK_VALID');
  const qty = roundQty(input.qty);
  if (qty <= 0) throw new ActionError('JUMLAH_TIDAK_VALID');

  return db.transaction('rw', [db.stock_items, db.stock_movements, db.sync_queue], async () => {
    const finished = await db.stock_items.get(input.stockItemId);
    if (!finished || finished.is_deleted === true) throw new ActionError('PRODUKSI_TIDAK_DIDUKUNG');
    const recipe = finished.production_inputs ?? [];
    if (finished.stock_type !== 'finished' || recipe.length === 0) {
      throw new ActionError('PRODUKSI_TIDAK_DIDUKUNG');
    }

    const inputs: { stock: StockItem; neededQty: number }[] = [];
    const seen = new Set<string>();
    for (const link of recipe) {
      if (
        seen.has(link.stock_item_id) ||
        !Number.isFinite(link.qty) ||
        link.qty <= 0 ||
        link.stock_item_id === finished.id
      ) {
        throw new ActionError('RESEP_PRODUKSI_TIDAK_VALID');
      }
      seen.add(link.stock_item_id);
      const raw = await db.stock_items.get(link.stock_item_id);
      if (
        !raw ||
        raw.store_id !== finished.store_id ||
        raw.is_deleted === true ||
        raw.is_active === false ||
        raw.is_packaging === true ||
        raw.stock_type === 'finished'
      ) {
        throw new ActionError('RESEP_PRODUKSI_TIDAK_VALID');
      }
      const neededQty = roundQty(link.qty * qty);
      if (neededQty <= 0) throw new ActionError('JUMLAH_TIDAK_VALID');
      if (raw.current_qty + 1e-9 < neededQty) throw new ActionError('STOK_TIDAK_CUKUP');
      inputs.push({ stock: raw, neededQty });
    }

    const now = new Date().toISOString();
    const trimmedNote = (input.note ?? '').trim();
    const note = trimmedNote === '' ? `Produksi ${finished.name}` : trimmedNote;

    for (const { stock: raw, neededQty } of inputs) {
      const updatedRaw: StockItem = {
        ...raw,
        current_qty: roundQty(raw.current_qty - neededQty),
        updated_at: now,
      };
      const movement: StockMovement = {
        id: crypto.randomUUID(),
        store_id: finished.store_id,
        stock_item_id: raw.id,
        delta_qty: -neededQty,
        reason: 'production',
        note,
        created_at: now,
        updated_at: now,
      };
      await db.stock_items.put(updatedRaw);
      await enqueueSync('stock_items', updatedRaw);
      await db.stock_movements.add(movement);
      await enqueueSync('stock_movements', movement);
    }

    const updatedFinished: StockItem = {
      ...finished,
      current_qty: roundQty(finished.current_qty + qty),
      updated_at: now,
    };
    const finishedMovement: StockMovement = {
      id: crypto.randomUUID(),
      store_id: finished.store_id,
      stock_item_id: finished.id,
      delta_qty: qty,
      reason: 'production',
      note,
      created_at: now,
      updated_at: now,
    };
    await db.stock_items.put(updatedFinished);
    await enqueueSync('stock_items', updatedFinished);
    await db.stock_movements.add(finishedMovement);
    await enqueueSync('stock_movements', finishedMovement);
    return updatedFinished;
  });
}

export interface DeleteStockItemInput {
  storeId: string;
  stockItemId: string;
}

/**
 * Hapus bahan stok secara sementara (soft-delete): menandai is_deleted, mematikan is_active,
 * melepas bahan itu dari resep menu dan dari bahan saus lebih di profil toko. Barisnya sengaja
 * tidak dihapus karena stock_movements ber-FK ke sini, void butuh baris ini, dan Supabase
 * tidak memberi grant DELETE. Tidak mencatat StockMovement atau mengubah current_qty.
 */
export async function deleteStockItem(input: DeleteStockItemInput): Promise<StockItem> {
  return db.transaction('rw', [db.stock_items, db.stores, db.menu_items, db.sync_queue], async () => {
    const existing = await db.stock_items.get(input.stockItemId);
    if (!existing || existing.store_id !== input.storeId) throw new ActionError('STOK_TIDAK_DITEMUKAN');
    if (existing.is_deleted === true) return existing;

    const now = new Date().toISOString();
    const deleted: StockItem = { ...existing, is_deleted: true, is_active: false, updated_at: now };
    await db.stock_items.put(deleted);
    await enqueueSync('stock_items', deleted);

    const store = await db.stores.get(input.storeId);
    if (store && store.extra_sauce_stock?.stock_item_id === deleted.id) {
      const updatedStore: Store = { ...store, extra_sauce_stock: null, updated_at: now };
      await db.stores.put(updatedStore);
      await enqueueSync('stores', updatedStore);
    }

    // Resep lama yang masih memakai bahan ini dilepas supaya kasir tidak gagal checkout.
    // Order yang sudah tercatat memakai salinan stock_links sendiri, jadi tidak terubah.
    const menus = await db.menu_items.where('store_id').equals(input.storeId).toArray();
    for (const menu of menus) {
      if (!menu.stock_links.some((link) => link.stock_item_id === deleted.id)) continue;
      const updatedMenu: MenuItem = {
        ...menu,
        stock_links: menu.stock_links.filter((link) => link.stock_item_id !== deleted.id),
        updated_at: now,
      };
      await db.menu_items.put(updatedMenu);
      await enqueueSync('menu_items', updatedMenu);
    }

    // Resep produksi bahan jadi lain tidak boleh menyisakan bahan mentah yang sudah dihapus.
    await removeProductionReferences(input.storeId, deleted.id, now);
    return deleted;
  });
}

export interface SaveCategoryInput {
  storeId: string;
  /** Kosong = kategori baru (ditaruh di urutan paling akhir). */
  categoryId?: string;
  name: string;
  isActive?: boolean;
}

export async function saveCategory(input: SaveCategoryInput): Promise<Category> {
  const name = input.name.trim();
  if (name === '') throw new ActionError('NAMA_KOSONG');

  return db.transaction('rw', [db.categories, db.sync_queue], async () => {
    const now = new Date().toISOString();
    let category: Category;

    if (input.categoryId) {
      const existing = await db.categories.get(input.categoryId);
      if (!existing || existing.store_id !== input.storeId) throw new ActionError('KATEGORI_TIDAK_DITEMUKAN');
      category = { ...existing, name, is_active: input.isActive ?? existing.is_active, updated_at: now };
    } else {
      const siblings = await db.categories.where('store_id').equals(input.storeId).toArray();
      category = {
        id: crypto.randomUUID(),
        store_id: input.storeId,
        name,
        sort_order: siblings.reduce((max, item) => Math.max(max, item.sort_order), 0) + 1,
        is_active: input.isActive ?? true,
        updated_at: now,
      };
    }
    await db.categories.put(category);
    await enqueueSync('categories', category);
    return category;
  });
}

export interface SaveMenuInput {
  storeId: string;
  /** Kosong = menu baru. */
  menuId?: string;
  categoryId: string;
  name: string;
  priceDirect: number;
  priceOjol: number;
  hpp: number;
  variants: MenuVariantOption[];
  sambalOptions: string[];
  stockLinks: MenuStockLink[];
  isAvailable: boolean;
}

function hasDuplicates(values: string[]): boolean {
  return new Set(values.map((value) => value.toLowerCase())).size !== values.length;
}

/** Tambah atau ubah menu: harga, modal per porsi, pilihan potongan & sambal, dan bahan stok yang berkurang. */
export async function saveMenu(input: SaveMenuInput): Promise<MenuItem> {
  const name = input.name.trim();
  if (name === '') throw new ActionError('NAMA_KOSONG');
  if (!isValidMoney(input.priceDirect) || !isValidMoney(input.priceOjol) || !isValidMoney(input.hpp)) {
    throw new ActionError('NOMINAL_TIDAK_VALID');
  }

  const variants = input.variants.map((variant) => ({ ...variant, name: variant.name.trim() }));
  const sambalOptions = input.sambalOptions.map((option) => option.trim());
  if (variants.some((variant) => variant.name === '') || hasDuplicates(variants.map((variant) => variant.name))) {
    throw new ActionError('PILIHAN_TIDAK_VALID');
  }
  if (sambalOptions.some((option) => option === '') || hasDuplicates(sambalOptions)) {
    throw new ActionError('PILIHAN_TIDAK_VALID');
  }
  for (const variant of variants) {
    // Tambahan harga boleh negatif (potongan lebih murah), tapi harga dan modal akhirnya tidak boleh minus.
    if (
      !Number.isSafeInteger(variant.price_delta) ||
      !Number.isSafeInteger(variant.hpp_delta) ||
      input.priceDirect + variant.price_delta < 0 ||
      input.priceOjol + variant.price_delta < 0 ||
      input.hpp + variant.hpp_delta < 0
    ) {
      throw new ActionError('NOMINAL_TIDAK_VALID');
    }
  }

  const stockLinks = input.stockLinks.map((link) => ({ stock_item_id: link.stock_item_id, qty: roundQty(link.qty) }));
  if (stockLinks.some((link) => !Number.isFinite(link.qty) || link.qty <= 0)) throw new ActionError('JUMLAH_TIDAK_VALID');
  if (hasDuplicates(stockLinks.map((link) => link.stock_item_id))) throw new ActionError('JUMLAH_TIDAK_VALID');

  return db.transaction('rw', [db.menu_items, db.categories, db.stock_items, db.sync_queue], async () => {
    const category = await db.categories.get(input.categoryId);
    if (!category || category.store_id !== input.storeId) throw new ActionError('KATEGORI_TIDAK_DITEMUKAN');
    for (const link of stockLinks) {
      const stock = await db.stock_items.get(link.stock_item_id);
      if (!stock || stock.store_id !== input.storeId || stock.is_deleted === true) {
        throw new ActionError('STOK_TIDAK_DITEMUKAN');
      }
    }

    let id = input.menuId;
    if (id) {
      const existing = await db.menu_items.get(id);
      if (!existing || existing.store_id !== input.storeId || existing.is_deleted === true) {
        throw new ActionError('MENU_TIDAK_DITEMUKAN');
      }
    } else {
      id = crypto.randomUUID();
    }

    const menu: MenuItem = {
      id,
      store_id: input.storeId,
      category_id: category.id,
      name,
      price_direct: input.priceDirect,
      price_ojol: input.priceOjol,
      hpp: input.hpp,
      variants,
      sambal_options: sambalOptions,
      stock_links: stockLinks,
      is_available: input.isAvailable,
      is_deleted: false,
      updated_at: new Date().toISOString(),
    };
    await db.menu_items.put(menu);
    await enqueueSync('menu_items', menu);
    return menu;
  });
}

export interface DeleteMenuInput {
  storeId: string;
  menuId: string;
}

/**
 * Hapus menu secara sementara (soft-delete): menandai is_deleted dan is_available false.
 * Baris tetap disimpan karena riwayat transaksi, draft, dan Supabase tidak memberi grant DELETE.
 */
export async function deleteMenu(input: DeleteMenuInput): Promise<MenuItem> {
  return db.transaction('rw', [db.menu_items, db.sync_queue], async () => {
    const existing = await db.menu_items.get(input.menuId);
    if (!existing || existing.store_id !== input.storeId) throw new ActionError('MENU_TIDAK_DITEMUKAN');
    if (existing.is_deleted === true) return existing;

    const deleted: MenuItem = {
      ...existing,
      is_deleted: true,
      is_available: false,
      updated_at: new Date().toISOString(),
    };
    await db.menu_items.put(deleted);
    await enqueueSync('menu_items', deleted);
    return deleted;
  });
}

export interface SaveStaffInput {
  storeId: string;
  /** Kosong = staf baru (PIN wajib diisi). */
  staffId?: string;
  name: string;
  role: StaffRole;
  isActive?: boolean;
  /** PIN baru 4-6 digit. Kosong saat mengubah staf lama = PIN tidak diganti. */
  pin?: string;
}

/**
 * Tambah staf, ubah nama/peran, ganti PIN, atau nonaktifkan.
 * PIN baru disimpan sebagai hash dengan must_change_pin false. PIN bawaan (1234, 0000) dan PIN yang
 * sudah dipakai staf aktif lain ditolak, supaya kasir tidak pernah memegang PIN yang sama dengan Pemilik.
 * Pemilik aktif terakhir tidak bisa dinonaktifkan atau dijadikan Kasir, supaya halaman Pemilik tetap bisa dibuka.
 */
export async function saveStaff(input: SaveStaffInput): Promise<StaffPin> {
  const name = input.name.trim();
  if (name === '') throw new ActionError('NAMA_KOSONG');

  const existing = input.staffId ? await db.staff_pins.get(input.staffId) : undefined;
  if (input.staffId && (!existing || existing.store_id !== input.storeId)) throw new ActionError('STAF_TIDAK_DITEMUKAN');

  // Hash PIN (Web Crypto) dihitung di luar transaksi Dexie; menunggunya di dalam transaksi menutup transaksinya.
  let pinHash = existing?.pin_hash;
  let mustChangePin = existing?.must_change_pin ?? false;
  if (input.pin !== undefined && input.pin !== '') {
    if (!isValidPinFormat(input.pin)) throw new ActionError('PIN_TIDAK_VALID');
    if (input.pin === DEFAULT_OWNER_PIN || input.pin === DEFAULT_CASHIER_PIN) throw new ActionError('PIN_TERLALU_MUDAH');
    const others = await db.staff_pins
      .where('store_id')
      .equals(input.storeId)
      .filter((staff) => staff.is_active && staff.id !== input.staffId)
      .toArray();
    for (const other of others) {
      if (await verifyPin(input.pin, other.pin_hash)) throw new ActionError('PIN_SUDAH_DIPAKAI');
    }
    pinHash = await hashPin(input.pin);
    mustChangePin = false;
  }
  if (!pinHash) throw new ActionError('PIN_TIDAK_VALID');
  const finalPinHash = pinHash;

  return db.transaction('rw', [db.staff_pins, db.sync_queue], async () => {
    const current = input.staffId ? await db.staff_pins.get(input.staffId) : undefined;
    const isActive = input.isActive ?? current?.is_active ?? true;

    if (current && current.is_active && current.role === 'owner' && (input.role !== 'owner' || !isActive)) {
      const otherActiveOwners = await db.staff_pins
        .where('store_id')
        .equals(input.storeId)
        .filter((staff) => staff.is_active && staff.role === 'owner' && staff.id !== current.id)
        .count();
      if (otherActiveOwners === 0) throw new ActionError('PEMILIK_TERAKHIR');
    }

    const staff: StaffPin = {
      id: current?.id ?? crypto.randomUUID(),
      store_id: input.storeId,
      name,
      role: input.role,
      pin_hash: finalPinHash,
      must_change_pin: mustChangePin,
      is_active: isActive,
      updated_at: new Date().toISOString(),
    };
    await db.staff_pins.put(staff);
    await enqueueSync('staff_pins', staff);
    return staff;
  });
}

/** Batas panjang DataURL gambar QRIS: 100KB data biner ~ 136.600 karakter base64. */
const QRIS_DATA_URL_PREFIX = 'data:image/jpeg;base64,';
const QRIS_DATA_URL_MAX_LENGTH = QRIS_DATA_URL_PREFIX.length + Math.ceil((100 * 1024) / 3) * 4;
const OJOL_CHANNEL_KEYS: OjolChannel[] = ['gofood', 'grabfood', 'shopeefood'];

export interface UpdateStoreInput {
  storeId: string;
  name?: string;
  address?: string;
  phone?: string;
  /** Persen bulat 0-100 per aplikasi ojol. */
  ojolCommissionPercent?: Record<OjolChannel, number>;
  /** DataURL JPEG hasil compressQrisImage, atau null untuk menghapus gambar. */
  qrisImageData?: string | null;
  /** Bahan stok untuk "Saus Lebih", atau null untuk menonaktifkan pemotongan stok saus. */
  extraSauceStock?: { stockItemId: string; qty: number } | null;
  /** Chat ID Telegram pribadi pemilik; string kosong atau null menghapusnya. */
  telegramChatId?: string | null;
  /** Aktifkan/nonaktifkan laporan otomatis ke Telegram; mengaktifkan butuh chat ID yang terisi. */
  telegramEnabled?: boolean;
}

function normalizeTelegramChatId(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (!/^-?\d{5,20}$/.test(trimmed)) throw new ActionError('TELEGRAM_TIDAK_VALID');
  return trimmed;
}

/** Ubah profil toko, persen komisi ojol, gambar QRIS, bahan saus lebih, atau pengaturan laporan Telegram. Field yang tidak dikirim tidak berubah. */
export async function updateStore(input: UpdateStoreInput): Promise<Store> {
  if (input.name !== undefined && input.name.trim() === '') throw new ActionError('NAMA_KOSONG');
  if (input.ojolCommissionPercent !== undefined) {
    for (const channel of OJOL_CHANNEL_KEYS) {
      const percent = input.ojolCommissionPercent[channel];
      if (!Number.isInteger(percent) || percent < 0 || percent > 100) throw new ActionError('PERSEN_TIDAK_VALID');
    }
  }
  if (input.qrisImageData !== undefined && input.qrisImageData !== null) {
    const data = input.qrisImageData;
    if (!data.startsWith(QRIS_DATA_URL_PREFIX) || data.length > QRIS_DATA_URL_MAX_LENGTH) {
      throw new ActionError('GAMBAR_TIDAK_VALID');
    }
  }
  if (input.extraSauceStock !== undefined && input.extraSauceStock !== null) {
    const { stockItemId, qty } = input.extraSauceStock;
    if (stockItemId === '' || !Number.isFinite(qty) || qty <= 0) throw new ActionError('STOK_SAUS_TIDAK_VALID');
  }
  const telegramChatId = input.telegramChatId === undefined
    ? undefined
    : input.telegramChatId === null
      ? null
      : normalizeTelegramChatId(input.telegramChatId);

  return db.transaction('rw', [db.stores, db.stock_items, db.sync_queue], async () => {
    const store = await db.stores.get(input.storeId);
    if (!store) throw new ActionError('TOKO_TIDAK_DITEMUKAN');
    const finalChatId = telegramChatId === undefined ? store.telegram_chat_id ?? null : telegramChatId;
    const finalEnabled = input.telegramEnabled ?? store.telegram_enabled ?? false;
    if (finalEnabled && (finalChatId === null || finalChatId === '')) throw new ActionError('TELEGRAM_TIDAK_VALID');

    let extraSauceStock = store.extra_sauce_stock ?? null;
    if (input.extraSauceStock === null) {
      extraSauceStock = null;
    } else if (input.extraSauceStock !== undefined) {
      const stock = await db.stock_items.get(input.extraSauceStock.stockItemId);
      if (
        !stock || stock.store_id !== input.storeId || !stock.is_active || stock.is_deleted === true ||
        stock.is_packaging === true || !isExtraSauceStock(stock) || input.extraSauceStock.qty > 10000
      ) {
        throw new ActionError('STOK_SAUS_TIDAK_VALID');
      }
      extraSauceStock = {
        stock_item_id: stock.id,
        qty: roundQty(input.extraSauceStock.qty),
      };
    }

    const updated: Store = {
      ...store,
      name: input.name !== undefined ? input.name.trim() : store.name,
      address: input.address !== undefined ? input.address.trim() : store.address,
      phone: input.phone !== undefined ? input.phone.trim() : store.phone,
      ojol_commission_percent: input.ojolCommissionPercent
        ? {
            gofood: input.ojolCommissionPercent.gofood,
            grabfood: input.ojolCommissionPercent.grabfood,
            shopeefood: input.ojolCommissionPercent.shopeefood,
          }
        : store.ojol_commission_percent,
      qris_image_data: input.qrisImageData !== undefined ? input.qrisImageData : store.qris_image_data,
      extra_sauce_stock: extraSauceStock,
      telegram_chat_id: finalChatId,
      telegram_enabled: finalEnabled,
      updated_at: new Date().toISOString(),
    };
    await db.stores.put(updated);
    await enqueueSync('stores', updated);
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Phase 7: batalkan pesanan (void)
// ---------------------------------------------------------------------------

/**
 * Batalkan Pesanan (Void). Dalam satu transaksi: order menjadi 'voided' (tidak dihapus, tetap terlihat di riwayat),
 * stok dikembalikan, dan tiap stok mendapat satu StockMovement 'void_restore' bercatatan nomor order.
 * Stok dikembalikan memakai stock_links yang TERSIMPAN di tiap item order (bahan baku) dan packaging_used
 * (kemasan pilihan kasir), bukan dari menu saat ini, jadi mengubah resep setelah penjualan tidak membuat stok salah.
 * Uang laci shift yang sudah ditutup tidak diubah; itu ditangani pemilik secara manual.
 */
export async function voidOrder(orderId: string, voidReason: string): Promise<Order> {
  const reason = voidReason.trim();
  if (reason === '') throw new ActionError('ALASAN_KOSONG');

  return db.transaction('rw', [db.orders, db.stock_items, db.stock_movements, db.stores, db.sync_queue, db.telegram_outbox], async () => {
    const order = await db.orders.get(orderId);
    if (!order) throw new ActionError('PESANAN_TIDAK_DITEMUKAN');
    if (order.status === 'voided') throw new ActionError('PESANAN_SUDAH_DIBATALKAN');
    const store = await db.stores.get(order.store_id);

    const now = new Date().toISOString();
    const voided: Order = { ...order, status: 'voided', void_reason: reason, updated_at: now };

    const usage = sumStockUsage(order.items.map((item) => ({ qty: item.qty, stock_links: item.stock_links ?? [] })));
    // Order baru menyimpan link bahan tanpa kemasan: kemasan dikembalikan dari packaging_used.
    // Order lama tidak punya field itu, jadi link penuhnya sudah mencakup kemasan.
    for (const link of order.packaging_used ?? []) {
      usage.set(link.stock_item_id, roundQty((usage.get(link.stock_item_id) ?? 0) + link.qty));
    }
    if (order.extra_sauce_used) {
      usage.set(
        order.extra_sauce_used.stock_item_id,
        roundQty((usage.get(order.extra_sauce_used.stock_item_id) ?? 0) + order.extra_sauce_used.qty),
      );
    }
    for (const [stockItemId, usedQty] of usage) {
      const stock = await db.stock_items.get(stockItemId);
      // Bahan stok tidak pernah dihapus (soft-delete), tapi cadangan lama bisa saja tidak memuatnya.
      if (!stock) continue;
      const updatedStock: StockItem = { ...stock, current_qty: roundQty(stock.current_qty + usedQty), updated_at: now };
      const movement: StockMovement = {
        id: crypto.randomUUID(),
        store_id: order.store_id,
        stock_item_id: stockItemId,
        delta_qty: usedQty,
        reason: 'void_restore',
        note: order.order_number,
        created_at: now,
        updated_at: now,
      };
      await db.stock_items.put(updatedStock);
      await enqueueSync('stock_items', updatedStock);
      await db.stock_movements.add(movement);
      await enqueueSync('stock_movements', movement);
    }

    await db.orders.put(voided);
    await enqueueSync('orders', voided);
    if (store && isTelegramConfigured(store)) {
      await db.telegram_outbox.add(buildTelegramOutboxItem(store, voided, 'void'));
    }
    return voided;
  });
}

// ---------------------------------------------------------------------------
// Phase 8: hubungkan toko Mode Lokal ke akun cloud
// ---------------------------------------------------------------------------

const ALL_SYNC_TABLES: SyncTableName[] = [
  'stores',
  'staff_pins',
  'categories',
  'stock_items',
  'menu_items',
  'order_drafts',
  'shifts',
  'orders',
  'expenses',
  'stock_movements',
];

/**
 * Menjadikan toko Mode Lokal milik akun cloud `ownerUserId` (auth.uid()), dalam satu transaksi:
 * id toko dan semua data lokal dipertahankan, owner_user_id diganti, antrean sync dikosongkan,
 * lalu SEMUA record dari ke-10 tabel diantrekan ulang (1 baris per record) supaya seluruh riwayat terkirim.
 * Toko yang sudah milik akun lain ditolak; memanggil ulang untuk akun yang sama aman.
 */
export async function linkStoreToOwner(storeId: string, ownerUserId: string): Promise<Store> {
  const tables = [...ALL_SYNC_TABLES.map((name) => db.table(name)), db.sync_queue];
  return db.transaction('rw', tables, async () => {
    const store = await db.stores.get(storeId);
    if (!store) throw new ActionError('TOKO_TIDAK_DITEMUKAN');
    if (store.owner_user_id !== 'local' && store.owner_user_id !== ownerUserId) {
      throw new ActionError('TOKO_SUDAH_TERHUBUNG');
    }

    const now = new Date().toISOString();
    const linked: Store = { ...store, owner_user_id: ownerUserId, updated_at: now };
    await db.stores.put(linked);

    await db.sync_queue.clear();
    const queue: SyncQueueItem[] = [];
    for (const name of ALL_SYNC_TABLES) {
      const rows = await db.table<{ id: string }, string>(name).toArray();
      for (const row of rows) {
        queue.push({ table_name: name, record_id: row.id, payload: { ...row }, created_at: now, retry_count: 0, last_error: null });
      }
    }
    await db.sync_queue.bulkAdd(queue);
    return linked;
  });
}
