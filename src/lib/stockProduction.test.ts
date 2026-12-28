import { describe, expect, it } from 'vitest';
import type { StockItem } from '../types/models';
import { buildProductionPlan, describeProductionProblem } from './stockProduction';

const NOW = '2026-12-28T03:00:00.000Z';

function stok(id: string, name: string, extra: Partial<StockItem> = {}): StockItem {
  return {
    id,
    store_id: 'toko-1',
    name,
    unit: 'potong',
    current_qty: 10,
    min_alert_qty: 1,
    is_active: true,
    updated_at: NOW,
    ...extra,
  };
}

describe('buildProductionPlan', () => {
  it('menghitung kebutuhan dan sisa tiap bahan mentah', () => {
    const finished = stok('goreng', 'Ayam Goreng', {
      stock_type: 'finished',
      current_qty: 5,
      production_inputs: [
        { stock_item_id: 'ayam', qty: 1 },
        { stock_item_id: 'bumbu', qty: 0.5 },
      ],
    });
    const stockById = new Map([
      ['goreng', finished],
      ['ayam', stok('ayam', 'Ayam Mentah', { current_qty: 20 })],
      ['bumbu', stok('bumbu', 'Bumbu', { current_qty: 3, unit: 'kg' })],
    ]);

    const plan = buildProductionPlan(finished, stockById, 6);

    expect(plan.canProduce).toBe(true);
    expect(plan.requestedQty).toBe(6);
    expect(plan.items).toEqual([
      {
        stockItemId: 'ayam',
        name: 'Ayam Mentah',
        unit: 'potong',
        availableQty: 20,
        neededQty: 6,
        remainingQty: 14,
        isEnough: true,
        status: 'ok',
      },
      {
        stockItemId: 'bumbu',
        name: 'Bumbu',
        unit: 'kg',
        availableQty: 3,
        neededQty: 3,
        remainingQty: 0,
        isEnough: true,
        status: 'ok',
      },
    ]);
  });

  it('menandai tidak cukup bila salah satu bahan mentah kurang', () => {
    const finished = stok('goreng', 'Ayam Goreng', {
      stock_type: 'finished',
      production_inputs: [
        { stock_item_id: 'ayam', qty: 1 },
        { stock_item_id: 'bumbu', qty: 0.5 },
      ],
    });
    const stockById = new Map([
      ['goreng', finished],
      ['ayam', stok('ayam', 'Ayam Mentah', { current_qty: 20 })],
      ['bumbu', stok('bumbu', 'Bumbu', { current_qty: 3, unit: 'kg' })],
    ]);

    const plan = buildProductionPlan(finished, stockById, 7);

    expect(plan.canProduce).toBe(false);
    expect(plan.items.find((item) => item.stockItemId === 'bumbu')).toMatchObject({
      neededQty: 3.5,
      remainingQty: -0.5,
      isEnough: false,
      status: 'kurang',
    });
    expect(describeProductionProblem(plan)).toBe('Stok Bumbu tidak cukup. Sisa 3 kg, butuh 3,5 kg.');
  });

  it('menolak jumlah nol, negatif, atau tidak valid', () => {
    const finished = stok('goreng', 'Ayam Goreng', {
      stock_type: 'finished',
      production_inputs: [{ stock_item_id: 'ayam', qty: 1 }],
    });
    const stockById = new Map([['ayam', stok('ayam', 'Ayam Mentah', { current_qty: 20 })]]);

    for (const qty of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(buildProductionPlan(finished, stockById, qty).canProduce).toBe(false);
    }
  });

  it('membedakan bahan hilang, nonaktif, dan bukan bahan mentah', () => {
    const finished = stok('goreng', 'Ayam Goreng', {
      stock_type: 'finished',
      production_inputs: [
        { stock_item_id: 'hilang', qty: 1 },
        { stock_item_id: 'nonaktif', qty: 1 },
        { stock_item_id: 'kemasan', qty: 1 },
        { stock_item_id: 'jadi', qty: 1 },
      ],
    });
    const stockById = new Map([
      ['nonaktif', stok('nonaktif', 'Bahan Nonaktif', { current_qty: 10, is_active: false })],
      ['kemasan', stok('kemasan', 'Box', { current_qty: 10, is_packaging: true })],
      ['jadi', stok('jadi', 'Bahan Jadi', { current_qty: 10, stock_type: 'finished' })],
    ]);

    const plan = buildProductionPlan(finished, stockById, 1);

    expect(plan.canProduce).toBe(false);
    expect(plan.items.map((item) => item.status)).toEqual(['hilang', 'nonaktif', 'bukan_bahan_mentah', 'bukan_bahan_mentah']);
    expect(plan.items.every((item) => !item.isEnough)).toBe(true);
  });

  it('memberi pesan spesifik untuk bahan hilang, nonaktif, dan bukan bahan mentah', () => {
    function problemFor(extra: Partial<StockItem> | null): string | null {
      const finished = stok('goreng', 'Ayam Goreng', {
        stock_type: 'finished',
        production_inputs: [{ stock_item_id: 'raw', qty: 1 }],
      });
      const stockById = new Map<string, StockItem>();
      if (extra !== null) stockById.set('raw', stok('raw', 'Ayam Mentah', { current_qty: 10, ...extra }));
      return describeProductionProblem(buildProductionPlan(finished, stockById, 1));
    }

    expect(problemFor(null)).toBe('Ada bahan mentah di resep yang sudah tidak ditemukan.');
    expect(problemFor({ is_active: false })).toBe('Bahan Ayam Mentah sedang tidak dipakai.');
    expect(problemFor({ is_packaging: true })).toBe('Ayam Mentah bukan bahan mentah yang bisa dipakai produksi.');
    expect(problemFor({ stock_type: 'finished' })).toBe('Ayam Mentah bukan bahan mentah yang bisa dipakai produksi.');
    expect(problemFor({ current_qty: 10 })).toBeNull();
  });
});
