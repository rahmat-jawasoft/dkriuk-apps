import type { StockItem } from '../types/models';

export const STOCK_CATEGORY_MAX_LENGTH = 40;
export const UNCATEGORIZED_STOCK = 'Tanpa Kategori';
export const DEFAULT_STOCK_CATEGORIES = ['Bahan Baku', 'Bumbu', 'Kemasan'];

export function normalizeStockCategory(value?: string | null): string | null {
  const label = value?.trim().replace(/\s+/g, ' ');
  return label && label.toLocaleLowerCase('id') !== UNCATEGORIZED_STOCK.toLocaleLowerCase('id') ? label : null;
}

/** Stok ayam dikenali dari nama atau kategorinya (mis. Dada di kategori Ayam Hot). */
export function isChickenStock(stock: Pick<StockItem, 'name' | 'category_name'>): boolean {
  const name = stock.name.toLocaleLowerCase('id');
  const category = normalizeStockCategory(stock.category_name)?.toLocaleLowerCase('id') ?? '';
  return name.includes('ayam') || category.includes('ayam');
}

/** Hanya ayam non-kemasan yang memakai stok mentah dan stok siap jual terpisah. */
export function usesRawReadyStock(
  stock: Pick<StockItem, 'name' | 'category_name' | 'is_packaging'>,
): boolean {
  return stock.is_packaging !== true && isChickenStock(stock);
}

/** Saus yang boleh dipotong stoknya untuk permintaan "Saus Lebih": saus sambal atau saus tomat saja. */
export function isExtraSauceStock(stock: Pick<StockItem, 'name'>): boolean {
  const name = stock.name.toLocaleLowerCase('id');
  const isSauce = /saus|saos/.test(name);
  return name.includes('sambal') || (isSauce && name.includes('tomat'));
}

/** Urutan sama di daftar stok dan pilihan resep. Nama kategori tidak mengubah id bahan. */
export function groupStockItems(items: readonly StockItem[]) {
  const groups = new Map<string, { label: string; items: StockItem[] }>();
  for (const item of items) {
    const category = normalizeStockCategory(item.category_name);
    const key = category?.toLocaleLowerCase('id') ?? '';
    const group = groups.get(key) ?? { label: category ?? UNCATEGORIZED_STOCK, items: [] as StockItem[] };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => Number(a.label === UNCATEGORIZED_STOCK) - Number(b.label === UNCATEGORIZED_STOCK)
    || a.label.localeCompare(b.label, 'id')).map(group => ({ ...group, items: group.items.sort((a, b) =>
      Number(b.is_active) - Number(a.is_active) || a.name.localeCompare(b.name, 'id')) }));
}
