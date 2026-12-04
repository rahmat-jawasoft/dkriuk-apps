import type {
  Expense,
  MenuItem,
  MenuVariantOption,
  OjolChannel,
  Order,
  OrderChannel,
  Shift,
  StockItem,
  Store,
} from '../types/models';
import { localDateKey } from './format';

const OJOL_CHANNELS: readonly OrderChannel[] = ['gofood', 'grabfood', 'shopeefood'];

/** Pembulatan kecil agar 0.3 / 0.1 terhitung 3, bukan 2,9999. */
const FLOAT_EPSILON = 1e-9;

export function isOjolChannel(channel: OrderChannel): channel is OjolChannel {
  return OJOL_CHANNELS.includes(channel);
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
  stockItemsById: ReadonlyMap<string, Pick<StockItem, 'current_qty' | 'is_active'>>,
): number | null {
  const links = menu.stock_links.filter((link) => link.qty > 0);
  if (links.length === 0) return null;

  let portions = Number.POSITIVE_INFINITY;
  for (const link of links) {
    const stock = stockItemsById.get(link.stock_item_id);
    const available = stock && stock.is_active ? stock.current_qty : 0;
    portions = Math.min(portions, Math.floor(available / link.qty + FLOAT_EPSILON));
  }
  return Math.max(0, portions);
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
  orders: readonly Pick<Order, 'shift_id' | 'payment_method' | 'status' | 'total_revenue'>[],
  expenses: readonly Pick<Expense, 'shift_id' | 'paid_from_drawer' | 'amount'>[],
): DrawerCashSummary {
  let penjualanTunai = 0;
  for (const order of orders) {
    if (order.shift_id === shift.id && order.payment_method === 'cash' && order.status === 'completed') {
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
