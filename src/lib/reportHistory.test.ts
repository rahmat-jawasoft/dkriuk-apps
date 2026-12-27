import { describe, expect, it } from 'vitest';
import type { Order, OrderLineItem } from '../types/models';
import { filterAndSortOrders } from './reportHistory';

function item(name: string, category?: string): OrderLineItem {
  return {
    cart_key: name,
    menu_item_id: name,
    name,
    category_name: category ?? null,
    variant_name: null,
    sambal_option: null,
    note: '',
    qty: 1,
    unit_price: 10000,
    unit_hpp: 5000,
    subtotal_revenue: 10000,
    subtotal_hpp: 5000,
    stock_links: [],
  };
}

function order(fields: Partial<Order> & Pick<Order, 'id' | 'order_number' | 'created_at' | 'total_revenue'>): Order {
  return {
    store_id: 'toko-1',
    shift_id: 'shift-1',
    channel: 'takeaway',
    payment_method: 'cash',
    items: [item('Dada Ori', 'Ayam Ori')],
    total_hpp: 5000,
    commission_amount: 0,
    cash_received: 0,
    change_amount: 0,
    status: 'completed',
    void_reason: null,
    cashier_name: 'Budi',
    updated_at: fields.created_at,
    ...fields,
  };
}

const ORDERS: Order[] = [
  order({ id: 'a', order_number: 'AG-1', created_at: '2026-12-27T03:00:00.000Z', total_revenue: 15000 }),
  order({
    id: 'b',
    order_number: 'AG-2',
    created_at: '2026-12-27T05:00:00.000Z',
    total_revenue: 50000,
    cashier_name: 'Sari',
    items: [item('Es Teh Manis', 'Minuman')],
  } as Partial<Order> & Pick<Order, 'id' | 'order_number' | 'created_at' | 'total_revenue'>),
  order({
    id: 'c',
    order_number: 'AG-3',
    created_at: '2026-12-26T03:00:00.000Z',
    total_revenue: 30000,
    status: 'voided',
    void_reason: 'Salah input',
  }),
];

describe('filterAndSortOrders', () => {
  it('mengurutkan terbaru, terlama, total tertinggi, dan total terendah', () => {
    const ids = (sort: Parameters<typeof filterAndSortOrders>[1]['sort']) =>
      filterAndSortOrders(ORDERS, { search: '', status: 'all', sort }).map((row) => row.id);

    expect(ids('newest')).toEqual(['b', 'a', 'c']);
    expect(ids('oldest')).toEqual(['c', 'a', 'b']);
    expect(ids('highest')).toEqual(['b', 'c', 'a']);
    expect(ids('lowest')).toEqual(['a', 'c', 'b']);
  });

  it('memfilter status selesai atau dibatalkan', () => {
    const selesai = filterAndSortOrders(ORDERS, { search: '', status: 'completed', sort: 'newest' });
    const batal = filterAndSortOrders(ORDERS, { search: '', status: 'voided', sort: 'newest' });

    expect(selesai.map((row) => row.id)).toEqual(['b', 'a']);
    expect(batal.map((row) => row.id)).toEqual(['c']);
  });

  it('mencari berdasarkan nomor order, menu, kategori, kasir, dan alasan batal', () => {
    const cari = (search: string) =>
      filterAndSortOrders(ORDERS, { search, status: 'all', sort: 'newest' }).map((row) => row.id);

    expect(cari('AG-2')).toEqual(['b']);
    expect(cari('es teh')).toEqual(['b']);
    expect(cari('AYAM ORI')).toEqual(['a', 'c']);
    expect(cari('sari')).toEqual(['b']);
    expect(cari('salah input')).toEqual(['c']);
  });
});
