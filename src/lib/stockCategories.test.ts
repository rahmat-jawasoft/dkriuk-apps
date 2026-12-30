import { describe, expect, it } from 'vitest';
import type { StockItem } from '../types/models';
import {
  groupStockItems,
  isChickenStock,
  isExtraSauceStock,
  normalizeStockCategory,
  UNCATEGORIZED_STOCK,
  usesRawReadyStock,
} from './stockCategories';

const item = (name: string, category_name?: string | null, is_active = true): StockItem => ({
  id: name, store_id: 'store', name, unit: 'pcs', current_qty: 10, min_alert_qty: 1,
  is_active, updated_at: '2026-01-01T00:00:00.000Z', category_name,
});

describe('kategori bahan stok', () => {
  it('mengelompokkan nama kategori tanpa membedakan kapital atau spasi berlebih', () => {
    const items = [item('Garam', ' Bumbu  Kering '), item('Gula', 'bumbu kering'), item('Botol', 'Kemasan')];
    const groups = groupStockItems(items);
    expect(groups.map(g => g.label)).toEqual(['Bumbu Kering', 'Kemasan']);
    expect(groups[0].items.map(i => i.name)).toEqual(['Garam', 'Gula']);
  });

  it('hanya saus sambal atau saus tomat yang bisa dipotong stoknya', () => {
    expect(isExtraSauceStock({ name: 'Saus Sambal' })).toBe(true);
    expect(isExtraSauceStock({ name: 'Sambal Bawang' })).toBe(true);
    expect(isExtraSauceStock({ name: 'Saus Tomat' })).toBe(true);
    expect(isExtraSauceStock({ name: 'Saos Tomat Sachet' })).toBe(true);
    expect(isExtraSauceStock({ name: 'Potongan Ayam' })).toBe(false);
    expect(isExtraSauceStock({ name: 'Tomat Segar' })).toBe(false);
  });

  it('hanya stok ayam non-kemasan yang memakai stok mentah dan siap jual', () => {
    expect(isChickenStock({ name: 'Potongan Ayam', category_name: 'Bahan Baku' })).toBe(true);
    expect(isChickenStock({ name: 'Dada', category_name: 'Ayam Hot' })).toBe(true);
    expect(isChickenStock({ name: 'Tepung Bumbu', category_name: 'Bumbu' })).toBe(false);
    expect(usesRawReadyStock({ name: 'Potongan Ayam', category_name: 'Bahan Baku' })).toBe(true);
    expect(usesRawReadyStock({ name: 'Ayam Krispi', category_name: 'Bahan Baku', is_packaging: true })).toBe(false);
    expect(usesRawReadyStock({ name: 'Tepung Bumbu', category_name: 'Bumbu' })).toBe(false);
  });

  it('bahan lama dan tanpa kategori tetap tersedia; kelompoknya terakhir', () => {
    const groups = groupStockItems([item('Box', null), item('Lama'), item('Bawang', 'Bumbu'), item('Arsip', ' ', false)]);
    expect(groups.map(g => g.label)).toEqual(['Bumbu', UNCATEGORIZED_STOCK]);
    expect(groups[1].items.map(i => i.name)).toEqual(['Box', 'Lama', 'Arsip']);
    expect(normalizeStockCategory('tanpa kategori')).toBeNull();
  });
});
