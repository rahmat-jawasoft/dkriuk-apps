import type { StockItem, StockMovement } from '../types/models';
import { roundQty } from './calculations';
import { formatQty, getReportRange } from './format';
import { usesRawReadyStock } from './stockCategories';

export interface UnitTotal {
  unit: string;
  qty: number;
}

export interface ReadyStockSummary {
  /** Sisa stok siap jual semua bahan ayam saat ini, dikelompokkan per satuan. */
  readyTotals: UnitTotal[];
  /**
   * Perubahan bersih stok siap jual hari ini (penandaan dari stok mentah, penyesuaian,
   * penjualan, dan pengembalian penjualan), dikelompokkan per satuan.
   */
  movedTotals: UnitTotal[];
}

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
 * Ringkasan stok siap jual untuk layar Kasir: sisa siap jual semua bahan ayam saat ini,
 * dan perubahan bersih stok siap jual hari ini (termasuk penjualan) agar cocok dengan sisa
 * stok yang berasal dari mutasi hari ini.
 */
export function summarizeReadyStock(
  stockItems: readonly StockItem[],
  movements: readonly StockMovement[],
  now: Date = new Date(),
): ReadyStockSummary {
  const tracked = stockItems.filter((stock) => stock.is_deleted !== true && usesRawReadyStock(stock));
  const unitByStockId = new Map(tracked.map((stock) => [stock.id, stock.unit]));
  const ready = new Map<string, number>();
  const moved = new Map<string, number>();

  for (const stock of tracked) {
    addQty(ready, stock.unit, stock.current_qty);
    if (!moved.has(stock.unit)) moved.set(stock.unit, 0);
  }

  const { start, end } = getReportRange('today', now);
  const startTime = start.getTime();
  const endTime = end.getTime();
  for (const movement of movements) {
    if (movement.stock_field !== 'ready') continue;
    const unit = unitByStockId.get(movement.stock_item_id);
    if (unit === undefined) continue;
    const time = new Date(movement.created_at).getTime();
    if (time < startTime || time > endTime) continue;
    addQty(moved, unit, movement.delta_qty);
  }

  return { readyTotals: toUnitTotals(ready), movedTotals: toUnitTotals(moved) };
}
