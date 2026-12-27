import type { Order, Store } from '../types/models';
import { CHANNEL_LABELS, formatRupiah, formatTanggal, normalizeWaPhone, PAYMENT_METHOD_LABELS } from './format';
import { resolveReceiptCategoryName, type ReceiptCategoryNames } from './receiptCategory';

const SEPARATOR = '--------------------------------';

/**
 * Teks struk untuk dikirim lewat WhatsApp (tanda *...* menjadi huruf tebal di WhatsApp).
 * Hanya berisi hal yang boleh dilihat pembeli: tanpa HPP dan tanpa potongan komisi.
 */
export function formatReceiptText(
  store: Pick<Store, 'name' | 'address' | 'phone'>,
  order: Order,
  categoryNames?: ReceiptCategoryNames,
): string {
  const lines: string[] = [`*${store.name}*`];
  if (store.address.trim() !== '') lines.push(store.address.trim());
  if (store.phone.trim() !== '') lines.push(`WA: ${store.phone.trim()}`);

  lines.push(
    '',
    `No: ${order.order_number}`,
    `Tanggal: ${formatTanggal(order.created_at)}`,
    `Saluran: ${CHANNEL_LABELS[order.channel]}`,
  );
  if (order.status === 'voided') lines.push('*PESANAN DIBATALKAN*');

  lines.push(SEPARATOR);
  for (const item of order.items) {
    // Nama menu diganti kategori (mis. "Dada Ori"); nama menu hanya dipakai bila kategori belum ada.
    const displayName = resolveReceiptCategoryName(item, categoryNames) || item.name;
    lines.push(`${item.qty}x ${displayName}`);
    if (item.note !== '') lines.push(`   Catatan: ${item.note}`);
    lines.push(`   ${item.qty} x ${formatRupiah(item.unit_price)} = ${formatRupiah(item.subtotal_revenue)}`);
  }
  if (order.extra_sauce === true) lines.push('', 'Tambahan: Saus Lebih');
  lines.push(SEPARATOR);

  lines.push(`*Total: ${formatRupiah(order.total_revenue)}*`, `Bayar: ${PAYMENT_METHOD_LABELS[order.payment_method]}`);
  if (order.payment_method === 'cash') {
    lines.push(`Tunai: ${formatRupiah(order.cash_received)}`, `Kembalian: ${formatRupiah(order.change_amount)}`);
  }

  lines.push('', 'Terima kasih sudah membeli!');
  return lines.join('\n');
}

/** Nomor dianggap benar jika setelah dinormalkan (08... -> 628...) berisi 10 sampai 15 digit. */
export function isValidWaPhone(phone: string): boolean {
  return /^\d{10,15}$/.test(normalizeWaPhone(phone));
}

/**
 * Link https://wa.me/<nomor>?text=<teks>. Awalan 08... diubah menjadi 628....
 * Nomor kosong menghasilkan https://wa.me/?text=..., yang membuka WhatsApp untuk memilih kontak sendiri.
 */
export function buildWhatsAppUrl(phone: string, text: string): string {
  return `https://wa.me/${normalizeWaPhone(phone)}?text=${encodeURIComponent(text)}`;
}
