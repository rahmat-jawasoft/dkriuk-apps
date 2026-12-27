import type { OrderLineItem } from '../types/models';

/** Nama kategori cadangan per menu_item_id, untuk order lama yang belum menyimpan category_name. */
export type ReceiptCategoryNames = Readonly<Record<string, string>>;

/** Utamakan salinan kategori saat transaksi; jika tidak ada, pakai cadangan dari data menu. */
export function resolveReceiptCategoryName(
  item: OrderLineItem,
  categoryNames?: ReceiptCategoryNames,
): string {
  const snapshot = item.category_name?.trim();
  if (snapshot) return snapshot;
  return categoryNames?.[item.menu_item_id]?.trim() ?? '';
}
