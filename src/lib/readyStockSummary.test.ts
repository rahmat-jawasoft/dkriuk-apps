import { describe, expect, it } from 'vitest';
import type { StockItem, StockMovement } from '../types/models';
import { formatUnitTotals, summarizeReadyStock } from './readyStockSummary';

const NOW = new Date('2026-12-31T12:00:00+07:00');
const UPDATED = '2026-12-31T03:00:00.000Z';

function stok(id: string, nama: string, extra: Partial<StockItem> = {}): StockItem {
  return {
    id,
    store_id: 'toko-1',
    name: nama,
    unit: 'potong',
    current_qty: 0,
    raw_qty: 0,
    min_alert_qty: 5,
    is_active: true,
    is_deleted: false,
    updated_at: UPDATED,
    ...extra,
  };
}

function mutasi(
  id: string,
  delta_qty: number,
  created_at: string,
  extra: Partial<StockMovement> = {},
): StockMovement {
  return {
    id,
    store_id: 'toko-1',
    stock_item_id: 'dada',
    delta_qty,
    reason: 'production',
    stock_field: 'ready',
    note: '',
    created_at,
    updated_at: created_at,
    ...extra,
  };
}

describe('ringkasan siap jual di layar Kasir', () => {
  it('menghitung sisa siap jual hanya dari bahan ayam yang belum dihapus', () => {
    const items = [
      stok('dada', 'Dada Ori', { category_name: 'Ayam Ori', current_qty: 5 }),
      stok('paha', 'Paha Bawah', { category_name: 'Ayam Bakar', current_qty: 7 }),
      stok('terhapus', 'Ayam Terhapus', { is_deleted: true, current_qty: 100 }),
      stok('tepung', 'Tepung Bumbu', { category_name: 'Bumbu', unit: 'kg', current_qty: 30 }),
      stok('box', 'Box Ayam', { is_packaging: true, unit: 'pcs', current_qty: 50 }),
    ];

    expect(summarizeReadyStock(items, [], NOW)).toEqual({
      readyTotals: [{ unit: 'potong', qty: 12 }],
      movedTotals: [{ unit: 'potong', qty: 0 }],
    });
  });

  it('menjumlahkan perpindahan dari stok mentah ke siap jual hari ini saja', () => {
    const items = [
      stok('dada', 'Dada Ori', { category_name: 'Ayam Ori', current_qty: 15 }),
      stok('tepung', 'Tepung Bumbu', { category_name: 'Bumbu', unit: 'kg', current_qty: 3 }),
    ];
    const movements = [
      mutasi('pagi', 4, '2026-12-31T08:00:00+07:00'),
      mutasi('siang', 6, '2026-12-31T11:00:00+07:00'),
      mutasi('mentah', -4, '2026-12-31T08:00:00+07:00', { stock_field: 'raw' }),
      mutasi('kemarin', 10, '2026-12-30T23:59:00+07:00'),
      mutasi('terjual', -3, '2026-12-31T09:00:00+07:00', { reason: 'sale' }),
      mutasi('void', 1, '2026-12-31T09:00:00+07:00', { reason: 'void_restore' }),
      mutasi('non-ayam', 1, '2026-12-31T09:00:00+07:00', { stock_item_id: 'tepung' }),
      mutasi('tidak-dikenal', 2, '2026-12-31T09:00:00+07:00', { stock_item_id: 'hilang' }),
      mutasi('restock-siap', 3, '2026-12-31T09:00:00+07:00', { reason: 'restock' }),
      mutasi('dikembalikan', -2, '2026-12-31T09:00:00+07:00', { reason: 'adjustment' }),
      mutasi('pulih-upgrade', 5, '2026-12-31T09:00:00+07:00', {
        reason: 'adjustment',
        note: 'Dikembalikan ke siap jual',
      }),
    ];

    expect(summarizeReadyStock(items, movements, NOW)).toEqual({
      readyTotals: [{ unit: 'potong', qty: 15 }],
      movedTotals: [{ unit: 'potong', qty: 10 }],
    });
  });

  it('mengelompokkan total per satuan dan memformatnya untuk tampilan', () => {
    const items = [
      stok('dada', 'Dada Ori', { category_name: 'Ayam Ori', unit: 'potong', current_qty: 5 }),
      stok('utuh', 'Ayam Utuh', { category_name: 'Ayam Ori', unit: 'ekor', current_qty: 2.5 }),
    ];
    const movements = [
      mutasi('potong', 2, '2026-12-31T08:00:00+07:00', { stock_item_id: 'dada' }),
      mutasi('ekor', 1, '2026-12-31T08:00:00+07:00', { stock_item_id: 'utuh' }),
    ];

    const summary = summarizeReadyStock(items, movements, NOW);

    expect(summary.readyTotals).toEqual([
      { unit: 'ekor', qty: 2.5 },
      { unit: 'potong', qty: 5 },
    ]);
    expect(summary.movedTotals).toEqual([
      { unit: 'ekor', qty: 1 },
      { unit: 'potong', qty: 2 },
    ]);
    expect(formatUnitTotals(summary.readyTotals)).toBe('2,5 ekor • 5 potong');
  });
});
