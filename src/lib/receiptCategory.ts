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

/**
 * Nama item di struk: kategori "Ayam Hot"/"Ayam Ori" memakai nama potongan
 * menggantikan kata "Ayam", mis. Dada + "Ayam Hot" menjadi "Dada Hot".
 * Kategori yang sudah spesifik (mis. "Dada Ori") atau tanpa varian dipakai apa adanya.
 */
export function resolveReceiptItemName(
  item: OrderLineItem,
  categoryNames?: ReceiptCategoryNames,
): string {
  const categoryName = resolveReceiptCategoryName(item, categoryNames);
  if (categoryName === '') return item.name;
  const variantName = item.variant_name?.trim() ?? '';
  const flavor = categoryName.match(/^ayam\s+(.+)$/i)?.[1]?.trim();
  if (variantName !== '' && flavor) return `${variantName} ${flavor}`;
  return categoryName;
}
