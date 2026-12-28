import { describe, expect, it } from 'vitest';
import type { StockMovement } from '../types/models';
import { buildStockHistory, stockMovementNoteText } from './stockHistory';

function movement(
  id: string,
  deltaQty: number,
  createdAt: string,
  reason: StockMovement['reason'] = 'adjustment',
  note = '',
): StockMovement {
  return {
    id,
    store_id: 'toko-1',
    stock_item_id: 'ayam',
    delta_qty: deltaQty,
    reason,
    note,
    created_at: createdAt,
    updated_at: createdAt,
  };
}

describe('riwayat stok', () => {
  it('menyusun mutasi dari yang terbaru dan menghitung sisa stok setelah tiap mutasi', () => {
    const rows = buildStockHistory(
      [
        movement('m2', -2, '2026-12-27T02:00:00.000Z', 'sale', 'AG-1'),
        movement('m3', 1, '2026-12-27T03:00:00.000Z', 'void_restore', 'AG-1'),
        movement('m1', 10, '2026-12-27T01:00:00.000Z', 'restock', 'Stok awal'),
      ],
      9,
    );

    expect(rows.map((row) => row.movement.id)).toEqual(['m3', 'm2', 'm1']);
    expect(rows.map((row) => row.balanceAfter)).toEqual([9, 8, 10]);
  });

  it('memakai urutan id bila waktu mutasi sama dan menjaga pecahan stok', () => {
    const rows = buildStockHistory(
      [
        movement('b', 0.5, '2026-12-27T01:00:00.000Z', 'restock', 'belanja'),
        movement('a', -2.25, '2026-12-27T01:00:00.000Z', 'sale', 'AG-2'),
      ],
      8.25,
    );

    expect(rows.map((row) => row.movement.id)).toEqual(['b', 'a']);
    expect(rows.map((row) => row.balanceAfter)).toEqual([8.25, 7.75]);
  });

  it('mengembalikan daftar kosong jika belum ada mutasi', () => {
    expect(buildStockHistory([], 20)).toEqual([]);
  });

  it('menuliskan nomor pesanan untuk penjualan dan void, serta catatan manual apa adanya', () => {
    expect(stockMovementNoteText(movement('a', -1, '2026-12-27T01:00:00.000Z', 'sale', 'AG-1'))).toBe('Pesanan AG-1');
    expect(stockMovementNoteText(movement('b', 1, '2026-12-27T01:00:00.000Z', 'void_restore', 'AG-1'))).toBe(
      'Pesanan AG-1',
    );
    expect(stockMovementNoteText(movement('c', 5, '2026-12-27T01:00:00.000Z', 'restock', 'belanja pagi'))).toBe(
      'belanja pagi',
    );
    expect(stockMovementNoteText(movement('d', -1, '2026-12-27T01:00:00.000Z', 'adjustment', '  '))).toBe('');
  });
});
