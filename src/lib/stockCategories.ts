import type { StockItem } from '../types/models';

export const STOCK_CATEGORY_MAX_LENGTH = 40;
export const UNCATEGORIZED_STOCK = 'Tanpa Kategori';
export const DEFAULT_STOCK_CATEGORIES = ['Bahan Baku', 'Bumbu', 'Kemasan'];

export function normalizeStockCategory(value?: string | null): string | null {
  const label = value?.trim().replace(/\s+/g, ' ');
  return label && label.toLocaleLowerCase('id') !== UNCATEGORIZED_STOCK.toLocaleLowerCase('id') ? label : null;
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
