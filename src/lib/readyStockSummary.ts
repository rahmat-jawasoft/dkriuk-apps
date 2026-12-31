import type { StockItem, StockMovement } from '../types/models';
import { roundQty } from './calculations';
import { formatQty, getReportRange } from './format';
import { usesRawReadyStock } from './stockCategories';

export interface UnitTotal {
  unit: string;
  qty: number;
}

export interface SoldStockSummary {
  /** Total ayam terjual hari ini (dikurangi yang di-void), dikelompokkan per satuan. */
  soldTotals: UnitTotal[];
}

/** Alias tipe lama agar impor yang sudah ada tetap berjalan. */
export type ReadyStockSummary = SoldStockSummary;

function addQty(totals: Map<string, number>, unit: string, qty: number) {
  totals.set(unit, roundQty((totals.get(unit) ?? 0) + qty));
}

function toUnitTotals(totals: Map<string, number>): UnitTotal[] {
  return [...totals.entries()]
    .map(([unit, qty]) => ({ unit, qty }))
    .sort((a, b) => a.unit.localeCompare(b.unit, 'id'));
}

/** "25 potong" atau "25 potong • 3 ekor" bila ada lebih dari satu satuan. */
export function formatUnitTotals(totals: readonly UnitTotal[]): string {
  return totals.map(({ qty, unit }) => `${formatQty(qty)} ${unit}`).join(' • ');
}

/**
 * Ringkasan penjualan ayam untuk layar Kasir: total yang terjual hari ini dari stok siap jual,
 * bertambah setiap transaksi checkout dan berkurang bila transaksinya di-void.
 */
export function summarizeSoldStock(
  stockItems: readonly StockItem[],
  movements: readonly StockMovement[],
  now: Date = new Date(),
): SoldStockSummary {
  const tracked = stockItems.filter((stock) => stock.is_deleted !== true && usesRawReadyStock(stock));
  const unitByStockId = new Map(tracked.map((stock) => [stock.id, stock.unit]));
  const sold = new Map<string, number>();

  for (const stock of tracked) {
    if (!sold.has(stock.unit)) sold.set(stock.unit, 0);
  }

  const { start, end } = getReportRange('today', now);
  const startTime = start.getTime();
  const endTime = end.getTime();
  for (const movement of movements) {
    if (movement.reason !== 'sale' && movement.reason !== 'void_restore') continue;
    const unit = unitByStockId.get(movement.stock_item_id);
    if (unit === undefined) continue;
    const time = new Date(movement.created_at).getTime();
    if (time < startTime || time > endTime) continue;
    // Sale bernilai negatif, void_restore positif: negatifkan agar sale menambah dan void mengurangi.
    addQty(sold, unit, -movement.delta_qty);
  }

  return { soldTotals: toUnitTotals(sold) };
}

/** Nama lama; sekarang menghitung total ayam terjual hari ini. */
export const summarizeReadyStock = summarizeSoldStock;
