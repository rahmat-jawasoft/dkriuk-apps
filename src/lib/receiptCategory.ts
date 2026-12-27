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
 * Nama item di struk: kategori/nama "Ayam Hot"/"Ayam Ori" memakai nama potongan
 * menggantikan kata "Ayam", mis. Dada + "Ayam Hot" menjadi "Dada Hot".
 * Potongan diambil dari varian; jika kosong, dari nama menu (mis. menu "Dada").
 * Kategori yang sudah spesifik (mis. "Dada Ori") atau tanpa potongan dipakai apa adanya.
 */
export function resolveReceiptItemName(
  item: OrderLineItem,
  categoryNames?: ReceiptCategoryNames,
): string {
  const categoryName = resolveReceiptCategoryName(item, categoryNames);
  const variantName = item.variant_name?.trim() ?? '';
  const itemName = item.name.trim();
  const lowerItemName = itemName.toLocaleLowerCase('id');

  for (const base of [categoryName, itemName]) {
    if (base === '') continue;
    // Nama menu hanya dipakai sebagai sumber rasa bila persis "Ayam <rasa>" (mis. "Ayam Hot"),
    // bukan nama menu umum seperti "Ayam Goreng Krispi".
    const flavorPattern = base === categoryName ? /^ayam\s+(.+)$/i : /^ayam\s+(\S+)$/i;
    const flavor = base.match(flavorPattern)?.[1]?.trim();
    if (!flavor) continue;
    const nameCut = lowerItemName !== base.toLocaleLowerCase('id') && !/^ayam\s+/i.test(itemName)
      ? itemName
      : '';
    const cut = variantName || nameCut;
    if (cut !== '') return `${cut} ${flavor}`;
  }
  // Kategori biasa (mis. "Tambahan", "Minuman") tetap memakai nama menu agar itemnya jelas.
  if (categoryName !== '' && /^ayam\s+/i.test(categoryName)) return categoryName;
  return itemName || categoryName;
}
