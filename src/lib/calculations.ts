import type {
  Expense,
  MenuItem,
  MenuStockLink,
  MenuVariantOption,
  OjolChannel,
  Order,
  OrderChannel,
  PaymentMethod,
  Shift,
  StockItem,
  Store,
} from '../types/models';
import { localDateKey, toDateInput } from './format';

const hariBulanFormatter = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' });

const OJOL_CHANNELS: readonly OrderChannel[] = ['gofood', 'grabfood', 'shopeefood'];

/** Pembulatan kecil agar 0.3 / 0.1 terhitung 3, bukan 2,9999. */
const FLOAT_EPSILON = 1e-9;

export function isOjolChannel(channel: OrderChannel): channel is OjolChannel {
  return OJOL_CHANNELS.includes(channel);
}

/**
 * Metode bayar efektif untuk laporan: pesanan dari saluran ojol (termasuk ShopeeFood)
 * selalu dihitung sebagai pendapatan ojol, bukan uang tunai, meskipun kasir memilih Tunai.
 */
export function getEffectivePaymentMethod(
  order: Pick<Order, 'channel' | 'payment_method'>,
): PaymentMethod {
  return isOjolChannel(order.channel) ? 'ojol' : order.payment_method;
}

/** Rumus 1: kunci unik item keranjang. */
export function buildCartKey(
  menuItemId: string,
  variantName: string | null,
  sambalOption: string | null,
  note: string,
): string {
  return `${menuItemId}__${variantName ?? ''}__${sambalOption ?? ''}__${note.trim()}`;
}

/** Rumus 2: harga satuan sesuai saluran. Harga tidak dipotong komisi. */
export function getUnitPrice(
  menu: Pick<MenuItem, 'price_direct' | 'price_ojol'>,
  channel: OrderChannel,
  variant?: MenuVariantOption | null,
): number {
  const basePrice = isOjolChannel(channel) ? menu.price_ojol : menu.price_direct;
  return basePrice + (variant?.price_delta ?? 0);
}

/** Rumus 3: HPP satuan. */
export function getUnitHpp(menu: Pick<MenuItem, 'hpp'>, variant?: MenuVariantOption | null): number {
  return menu.hpp + (variant?.hpp_delta ?? 0);
}

/** Rumus 4: potongan komisi ojol dalam rupiah (integer). */
export function getCommissionAmount(
  channel: OrderChannel,
  totalRevenue: number,
  store: Pick<Store, 'ojol_commission_percent'>,
): number {
  if (!isOjolChannel(channel)) return 0;
  const percent = store.ojol_commission_percent[channel] ?? 0;
  return Math.round((totalRevenue * percent) / 100);
}

/** Rumus 5: jumlah porsi yang masih bisa dijual. null = menu tidak melacak stok. */
export function getAvailablePortions(
  menu: Pick<MenuItem, 'stock_links'>,
  stockItemsById: ReadonlyMap<string, Pick<StockItem, 'current_qty' | 'is_active' | 'is_packaging'>>,
): number | null {
  // Kemasan bisa diganti/dikosongkan kasir saat checkout, jadi tidak membatasi jumlah porsi.
  const links = menu.stock_links.filter((link) =>
    link.qty > 0 && stockItemsById.get(link.stock_item_id)?.is_packaging !== true);
  if (links.length === 0) return null;

  let portions = Number.POSITIVE_INFINITY;
  for (const link of links) {
    const stock = stockItemsById.get(link.stock_item_id);
    const available = stock && stock.is_active ? stock.current_qty : 0;
    portions = Math.min(portions, Math.floor(available / link.qty + FLOAT_EPSILON));
  }
  return Math.max(0, portions);
}

/** Jumlah stok dibulatkan ke 3 angka desimal (sama dengan NUMERIC(12,3) di PostgreSQL). */
export function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Total stok yang terpakai per stock item: jumlah `qty * link.qty` dari semua baris. */
export function sumStockUsage(
  lines: readonly { qty: number; stock_links: readonly MenuStockLink[] }[],
): Map<string, number> {
  const usage = new Map<string, number>();
  for (const line of lines) {
    for (const link of line.stock_links) {
      if (link.qty <= 0) continue;
      usage.set(link.stock_item_id, roundQty((usage.get(link.stock_item_id) ?? 0) + line.qty * link.qty));
    }
  }
  return usage;
}

/** Stok yang dipakai sebagai bahan baku (kemasan dikecualikan karena dipilih saat checkout). */
export function sumIngredientUsage(
  lines: readonly { qty: number; stock_links: readonly MenuStockLink[] }[],
  stockItemsById: ReadonlyMap<string, Pick<StockItem, 'is_packaging'>>,
): Map<string, number> {
  return sumStockUsage(lines.map((line) => ({
    qty: line.qty,
    stock_links: line.stock_links.filter(
      (link) => stockItemsById.get(link.stock_item_id)?.is_packaging !== true),
  })));
}

/** Pemakaian kemasan aktif dari resep; dipakai sebagai rencana default di kasir. */
export function sumPackagingUsage(
  lines: readonly { qty: number; stock_links: readonly MenuStockLink[] }[],
  stockItemsById: ReadonlyMap<string, Pick<StockItem, 'is_active' | 'is_packaging'>>,
): Map<string, number> {
  const usage = new Map<string, number>();
  for (const line of lines) {
    for (const link of line.stock_links) {
      const stock = stockItemsById.get(link.stock_item_id);
      if (link.qty <= 0 || !stock || stock.is_active === false || stock.is_packaging !== true) continue;
      usage.set(link.stock_item_id, roundQty((usage.get(link.stock_item_id) ?? 0) + line.qty * link.qty));
    }
  }
  return usage;
}

/** Rencana kemasan otomatis dari keranjang, dalam urutan id yang stabil. */
export function buildPackagingPlan(
  lines: readonly { qty: number; stock_links: readonly MenuStockLink[] }[],
  stockItemsById: ReadonlyMap<string, Pick<StockItem, 'is_active' | 'is_packaging'>>,
): MenuStockLink[] {
  return [...sumPackagingUsage(lines, stockItemsById)]
    .sort(([a], [b]) => a.localeCompare(b, 'id'))
    // Kemasan dihitung per buah; bulatkan ke atas supaya rencana tidak memuat qty desimal.
    .map(([stock_item_id, qty]) => ({ stock_item_id, qty: Math.ceil(qty) }));
}

/** Salinan daftar stok dengan current_qty dikurangi pemakaian (mis. isi keranjang yang belum dibayar). */
export function applyStockUsage<T extends { current_qty: number }>(
  stockItemsById: ReadonlyMap<string, T>,
  usage: ReadonlyMap<string, number>,
): Map<string, T> {
  const remaining = new Map(stockItemsById);
  for (const [stockItemId, usedQty] of usage) {
    const stock = remaining.get(stockItemId);
    if (stock) remaining.set(stockItemId, { ...stock, current_qty: roundQty(stock.current_qty - usedQty) });
  }
  return remaining;
}

/** Menu berlabel "Habis" jika dinonaktifkan atau porsi tersedia 0. */
export function isMenuSoldOut(
  menu: Pick<MenuItem, 'stock_links' | 'is_available'>,
  stockItemsById: ReadonlyMap<string, Pick<StockItem, 'current_qty' | 'is_active'>>,
): boolean {
  if (!menu.is_available) return true;
  const portions = getAvailablePortions(menu, stockItemsById);
  return portions !== null && portions <= 0;
}

/** Rumus 6: "AG-YYMMDD-XXX" memakai tanggal LOKAL. orderCountToday termasuk order voided. */
export function buildOrderNumber(now: Date, orderCountToday: number): string {
  const sequence = String(orderCountToday + 1).padStart(3, '0');
  return `AG-${localDateKey(now)}-${sequence}`;
}

export interface FinanceSummary {
  omzetKotor: number;
  totalHpp: number;
  labaKotor: number;
  komisiOjol: number;
  belanjaBahanBaku: number;
  bebanOperasional: number;
  estimasiLabaBersih: number;
}

/**
 * Rumus 7: rekap omzet & laba. Hanya order 'completed' yang dihitung.
 * Pemanggil bertugas menyaring orders & expenses sesuai rentang hari LOKAL.
 */
export function calculateFinanceSummary(
  orders: readonly Pick<Order, 'status' | 'total_revenue' | 'total_hpp' | 'commission_amount'>[],
  expenses: readonly Pick<Expense, 'category' | 'amount'>[],
): FinanceSummary {
  let omzetKotor = 0;
  let totalHpp = 0;
  let komisiOjol = 0;
  for (const order of orders) {
    if (order.status !== 'completed') continue;
    omzetKotor += order.total_revenue;
    totalHpp += order.total_hpp;
    komisiOjol += order.commission_amount;
  }

  let belanjaBahanBaku = 0;
  let bebanOperasional = 0;
  for (const expense of expenses) {
    if (expense.category === 'bahan_baku') belanjaBahanBaku += expense.amount;
    else bebanOperasional += expense.amount;
  }

  const labaKotor = omzetKotor - totalHpp;
  return {
    omzetKotor,
    totalHpp,
    labaKotor,
    komisiOjol,
    belanjaBahanBaku,
    bebanOperasional,
    estimasiLabaBersih: labaKotor - komisiOjol - bebanOperasional,
  };
}

export interface DrawerCashSummary {
  penjualanTunai: number;
  pengeluaranDariLaci: number;
  closingCashExpected: number;
}

/** Rumus 8: uang tunai yang seharusnya ada di laci untuk satu shift. */
export function calculateExpectedDrawerCash(
  shift: Pick<Shift, 'id' | 'opening_cash'>,
  orders: readonly (Pick<Order, 'shift_id' | 'payment_method' | 'status' | 'total_revenue'> & {
    channel?: OrderChannel;
  })[],
  expenses: readonly Pick<Expense, 'shift_id' | 'paid_from_drawer' | 'amount'>[],
): DrawerCashSummary {
  let penjualanTunai = 0;
  for (const order of orders) {
    const isOjolOrder = order.channel !== undefined && isOjolChannel(order.channel);
    if (
      order.shift_id === shift.id &&
      order.payment_method === 'cash' &&
      !isOjolOrder &&
      order.status === 'completed'
    ) {
      penjualanTunai += order.total_revenue;
    }
  }

  let pengeluaranDariLaci = 0;
  for (const expense of expenses) {
    if (expense.shift_id === shift.id && expense.paid_from_drawer) {
      pengeluaranDariLaci += expense.amount;
    }
  }

  return {
    penjualanTunai,
    pengeluaranDariLaci,
    closingCashExpected: shift.opening_cash + penjualanTunai - pengeluaranDariLaci,
  };
}

/** Negatif berarti uang laci kurang, positif berarti lebih. */
export function calculateCashDiff(closingCashActual: number, closingCashExpected: number): number {
  return closingCashActual - closingCashExpected;
}

export interface SalesTotal {
  /** Jumlah pesanan. */
  count: number;
  /** Jumlah omzet. */
  total: number;
}

export interface SalesBreakdown {
  /** Pesanan selesai (tidak termasuk yang dibatalkan). */
  completedCount: number;
  voidedCount: number;
  byPaymentMethod: Record<PaymentMethod, SalesTotal>;
  byChannel: Record<OrderChannel, SalesTotal>;
}

/** Ringkasan penjualan per metode bayar dan per saluran. Hanya order 'completed' yang masuk hitungan. */
export function summarizeSales(
  orders: readonly Pick<Order, 'status' | 'payment_method' | 'channel' | 'total_revenue'>[],
): SalesBreakdown {
  const empty = (): SalesTotal => ({ count: 0, total: 0 });
  const breakdown: SalesBreakdown = {
    completedCount: 0,
    voidedCount: 0,
    byPaymentMethod: { cash: empty(), qris: empty(), ojol: empty() },
    byChannel: { dine_in: empty(), takeaway: empty(), gofood: empty(), grabfood: empty(), shopeefood: empty() },
  };

  for (const order of orders) {
    if (order.status !== 'completed') {
      breakdown.voidedCount += 1;
      continue;
    }
    breakdown.completedCount += 1;
    const method = getEffectivePaymentMethod(order);
    breakdown.byPaymentMethod[method].count += 1;
    breakdown.byPaymentMethod[method].total += order.total_revenue;
    breakdown.byChannel[order.channel].count += 1;
    breakdown.byChannel[order.channel].total += order.total_revenue;
  }
  return breakdown;
}

// ---------------------------------------------------------------------------
// Grafik laporan
// ---------------------------------------------------------------------------

export interface RevenueBucket {
  /** Kunci unik: YYYY-MM-DD untuk per hari, "HH" untuk per jam. */
  key: string;
  /** Label pendek untuk sumbu grafik, mis. "20 Des" atau "07:00". */
  label: string;
  total: number;
  count: number;
}

export interface TopMenuItem {
  name: string;
  qty: number;
  total: number;
}

/** Omzet per hari LOKAL dalam rentang, termasuk hari tanpa penjualan. Hanya order selesai. */
export function groupRevenueByDay(
  orders: readonly Pick<Order, 'created_at' | 'status' | 'total_revenue'>[],
  range: { start: Date; end: Date },
): RevenueBucket[] {
  const buckets = new Map<string, RevenueBucket>();
  const cursor = new Date(range.start.getFullYear(), range.start.getMonth(), range.start.getDate());
  const last = new Date(range.end.getFullYear(), range.end.getMonth(), range.end.getDate());
  while (cursor.getTime() <= last.getTime()) {
    const key = toDateInput(cursor);
    buckets.set(key, { key, label: hariBulanFormatter.format(cursor), total: 0, count: 0 });
    cursor.setDate(cursor.getDate() + 1);
  }

  for (const order of orders) {
    if (order.status !== 'completed') continue;
    const bucket = buckets.get(toDateInput(new Date(order.created_at)));
    if (!bucket) continue;
    bucket.total += order.total_revenue;
    bucket.count += 1;
  }
  return [...buckets.values()];
}

/**
 * Omzet per jam LOKAL dari jam pertama sampai jam terakhir ada transaksi. Hanya order selesai
 * pada hari lokal `range.start` (rentang satu hari).
 */
export function groupRevenueByHour(
  orders: readonly Pick<Order, 'created_at' | 'status' | 'total_revenue'>[],
  range: { start: Date; end: Date },
): RevenueBucket[] {
  const dayKey = toDateInput(range.start);
  const completed = orders.filter(
    (order) => order.status === 'completed' && toDateInput(new Date(order.created_at)) === dayKey,
  );
  if (completed.length === 0) return [];

  const hours = completed.map((order) => new Date(order.created_at).getHours());
  const buckets = new Map<string, RevenueBucket>();
  for (let hour = Math.min(...hours); hour <= Math.max(...hours); hour += 1) {
    const key = String(hour).padStart(2, '0');
    buckets.set(key, { key, label: `${key}:00`, total: 0, count: 0 });
  }
  for (const order of completed) {
    const key = String(new Date(order.created_at).getHours()).padStart(2, '0');
    const bucket = buckets.get(key)!;
    bucket.total += order.total_revenue;
    bucket.count += 1;
  }
  return [...buckets.values()];
}

/** Menu dengan porsi terbanyak, diurutkan dari yang paling laku. Hanya order selesai. */
export function summarizeTopItems(
  orders: readonly Pick<Order, 'status' | 'items'>[],
  limit = 5,
): TopMenuItem[] {
  const byName = new Map<string, TopMenuItem>();
  for (const order of orders) {
    if (order.status !== 'completed') continue;
    for (const item of order.items) {
      const current = byName.get(item.name) ?? { name: item.name, qty: 0, total: 0 };
      current.qty += item.qty;
      current.total += item.subtotal_revenue;
      byName.set(item.name, current);
    }
  }
  return [...byName.values()]
    .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'id'))
    .slice(0, Math.max(0, limit));
}
