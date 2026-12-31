import type { Order } from '../types/models';
import { getEffectivePaymentMethod } from './calculations';
import { CHANNEL_LABELS, PAYMENT_METHOD_LABELS } from './format';

export type HistoryStatusFilter = 'all' | 'completed' | 'voided';
export type HistorySort = 'newest' | 'oldest' | 'highest' | 'lowest';

export interface HistoryQuery {
  search: string;
  status: HistoryStatusFilter;
  sort: HistorySort;
}

/** Menyaring riwayat transaksi berdasarkan teks (nomor, menu, kasir, saluran, bayar) dan status, lalu mengurutkan. */
export function filterAndSortOrders(orders: readonly Order[], query: HistoryQuery): Order[] {
  const keyword = query.search.trim().toLocaleLowerCase('id');
  const filtered = orders.filter((order) => {
    if (query.status === 'completed' && order.status !== 'completed') return false;
    if (query.status === 'voided' && order.status !== 'voided') return false;
    if (keyword === '') return true;
    const text = [
      order.order_number,
      order.cashier_name,
      order.void_reason ?? '',
      CHANNEL_LABELS[order.channel],
      PAYMENT_METHOD_LABELS[getEffectivePaymentMethod(order)],
      ...order.items.flatMap((item) => [
        item.name,
        item.category_name ?? '',
        item.variant_name ?? '',
        item.sambal_option ?? '',
        item.note,
      ]),
    ].join('\n').toLocaleLowerCase('id');
    return text.includes(keyword);
  });

  const newestFirst = (a: Order, b: Order) =>
    b.created_at.localeCompare(a.created_at) || b.order_number.localeCompare(a.order_number);

  return filtered.sort((a, b) => {
    switch (query.sort) {
      case 'newest':
        return newestFirst(a, b);
      case 'oldest':
        return -newestFirst(a, b);
      case 'highest':
        return b.total_revenue - a.total_revenue || newestFirst(a, b);
      case 'lowest':
        return a.total_revenue - b.total_revenue || newestFirst(a, b);
    }
  });
}
