import type { StockItem } from '../types/models';
import { roundQty } from './calculations';
import { formatQty } from './format';

export type ProductionInputStatus = 'ok' | 'kurang' | 'nonaktif' | 'bukan_bahan_mentah' | 'hilang';

export interface ProductionPlanItem {
  stockItemId: string;
  name: string;
  unit: string;
  availableQty: number;
  neededQty: number;
  remainingQty: number;
  isEnough: boolean;
  status: ProductionInputStatus;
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
    let status: ProductionInputStatus;
    if (!stock) status = 'hilang';
    else if (stock.is_deleted === true || stock.is_active === false) status = 'nonaktif';
    else if (stock.is_packaging === true || stock.stock_type === 'finished') status = 'bukan_bahan_mentah';
    else if (requestedQty > 0 && neededQty > 0 && availableQty + FLOAT_EPSILON >= neededQty) status = 'ok';
    else status = 'kurang';
    return {
      stockItemId: link.stock_item_id,
      name: stock?.name ?? 'Bahan tidak ditemukan',
      unit: stock?.unit ?? '',
      availableQty,
      neededQty,
      remainingQty,
      isEnough: status === 'ok',
      status,
    };
  });

  return {
    requestedQty,
    items,
    canProduce: requestedQty > 0 && items.length > 0 && items.every((item) => item.isEnough),
  };
}

/** Pesan masalah pertama pada rencana produksi, atau null bila semua bahan mentah cukup. */
export function describeProductionProblem(plan: ProductionPlan): string | null {
  const problem = plan.items.find((item) => !item.isEnough);
  if (!problem) return null;
  switch (problem.status) {
    case 'hilang':
      return 'Ada bahan mentah di resep yang sudah tidak ditemukan.';
    case 'nonaktif':
      return `Bahan ${problem.name} sedang tidak dipakai.`;
    case 'bukan_bahan_mentah':
      return `${problem.name} bukan bahan mentah yang bisa dipakai produksi.`;
    case 'kurang':
      return `Stok ${problem.name} tidak cukup. Sisa ${formatQty(problem.availableQty)} ${problem.unit}, butuh ${formatQty(problem.neededQty)} ${problem.unit}.`;
    case 'ok':
      return null;
  }
}
