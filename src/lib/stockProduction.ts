import type { StockItem } from '../types/models';
import { roundQty } from './calculations';

export interface ProductionPlanItem {
  stockItemId: string;
  name: string;
  unit: string;
  availableQty: number;
  neededQty: number;
  remainingQty: number;
  isEnough: boolean;
}

export interface ProductionPlan {
  requestedQty: number;
  items: ProductionPlanItem[];
  canProduce: boolean;
}

const FLOAT_EPSILON = 1e-9;

/** Rencana produksi untuk pratinjau: kebutuhan tiap bahan mentah dan sisanya setelah produksi. */
export function buildProductionPlan(
  finishedStock: StockItem,
  stockById: ReadonlyMap<string, StockItem>,
  qty: number,
): ProductionPlan {
  const requestedQty = Number.isFinite(qty) && qty > 0 ? roundQty(qty) : 0;
  const items = (finishedStock.production_inputs ?? []).map((link): ProductionPlanItem => {
    const stock = stockById.get(link.stock_item_id);
    const availableQty = stock?.current_qty ?? 0;
    const neededQty = requestedQty > 0 ? roundQty(link.qty * requestedQty) : 0;
    const remainingQty = roundQty(availableQty - neededQty);
    const isEnough =
      requestedQty > 0 &&
      neededQty > 0 &&
      stock !== undefined &&
      stock.is_active !== false &&
      stock.is_deleted !== true &&
      availableQty + FLOAT_EPSILON >= neededQty;
    return {
      stockItemId: link.stock_item_id,
      name: stock?.name ?? 'Bahan tidak ditemukan',
      unit: stock?.unit ?? '',
      availableQty,
      neededQty,
      remainingQty,
      isEnough,
    };
  });

  return {
    requestedQty,
    items,
    canProduce: requestedQty > 0 && items.length > 0 && items.every((item) => item.isEnough),
  };
}
