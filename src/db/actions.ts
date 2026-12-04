import {
  buildCartKey,
  buildOrderNumber,
  calculateCashDiff,
  calculateExpectedDrawerCash,
  getCommissionAmount,
  getUnitHpp,
  getUnitPrice,
  roundQty,
  sumStockUsage,
} from '../lib/calculations';
import { endOfLocalDay, startOfLocalDay } from '../lib/format';
import type {
  Expense,
  ExpenseCategory,
  MenuItem,
  MenuVariantOption,
  Order,
  OrderChannel,
  OrderLineItem,
  PaymentMethod,
  Shift,
  StockItem,
  StockMovement,
  SyncQueueItem,
} from '../types/models';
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
  | 'UANG_KURANG';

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

export interface CompleteOrderInput {
  storeId: string;
  channel: OrderChannel;
  paymentMethod: PaymentMethod;
  lines: OrderLineInput[];
  /** Uang yang diterima dari pembeli. Hanya dipakai jika paymentMethod 'cash'. */
  cashReceived?: number;
  cashierName: string;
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

  const tables = [db.stores, db.shifts, db.menu_items, db.stock_items, db.stock_movements, db.orders, db.sync_queue];
  return db.transaction('rw', tables, async () => {
    const shift = await getOpenShift(input.storeId);
    if (!shift) throw new ActionError('SHIFT_BELUM_DIBUKA');
    const store = await db.stores.get(input.storeId);
    if (!store) throw new ActionError('TOKO_TIDAK_DITEMUKAN');

    // Baris dengan menu, varian, sambal, dan catatan yang sama digabung menjadi satu item.
    const itemsByKey = new Map<string, OrderLineItem>();
    for (const line of input.lines) {
      const menu = await db.menu_items.get(line.menuItemId);
      if (!menu || menu.store_id !== input.storeId || !menu.is_available) {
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
    const items = [...itemsByKey.values()];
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
    for (const [stockItemId, usedQty] of sumStockUsage(items)) {
      const stock = await db.stock_items.get(stockItemId);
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
    return order;
  });
}
