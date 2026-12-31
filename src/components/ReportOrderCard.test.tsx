import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Order } from '../types/models';
import { OrderCard } from './ReportOrderCard';

function order(overrides: Partial<Order> = {}): Order {
  return {
    id: 'o1',
    store_id: 'toko-1',
    shift_id: 'shift-1',
    order_number: 'AG-261224-001',
    channel: 'dine_in',
    payment_method: 'cash',
    items: [
      {
        cart_key: 'a',
        menu_item_id: 'm1',
        name: 'Ayam Goreng Krispi',
        variant_name: null,
        sambal_option: null,
        note: '',
        qty: 2,
        unit_price: 15_000,
        unit_hpp: 7_000,
        subtotal_revenue: 30_000,
        subtotal_hpp: 14_000,
        stock_links: [],
      },
      {
        cart_key: 'b',
        menu_item_id: 'm2',
        name: 'Es Teh Manis',
        variant_name: null,
        sambal_option: null,
        note: '',
        qty: 1,
        unit_price: 5_000,
        unit_hpp: 1_000,
        subtotal_revenue: 5_000,
        subtotal_hpp: 1_000,
        stock_links: [],
      },
    ],
    total_revenue: 35_000,
    total_hpp: 15_000,
    commission_amount: 0,
    cash_received: 50_000,
    change_amount: 15_000,
    status: 'completed',
    void_reason: null,
    cashier_name: 'Ani',
    created_at: '2026-12-24T05:30:00.000Z',
    updated_at: '2026-12-24T05:30:00.000Z',
    ...overrides,
  };
}

describe('OrderCard ringkas', () => {
  it('menampilkan pesanan selesai lengkap dengan aksi', () => {
    const html = renderToStaticMarkup(<OrderCard order={order()} onVoid={() => {}} onShowReceipt={() => {}} />);

    expect(html).toContain('AG-261224-001');
    expect(html).toContain('Rp 35.000');
    expect(html).toContain('2x Ayam Goreng Krispi, 1x Es Teh Manis');
    expect(html).toContain('Makan Sini');
    expect(html).toContain('Tunai');
    expect(html).toContain('Ani');
    expect(html).toContain('Lihat Struk');
    expect(html).toContain('Batalkan');
    expect(html).toContain('aria-label="Batalkan pesanan AG-261224-001"');
  });

  it('menampilkan badge, alasan void, dan tetap menyediakan tombol struk untuk pesanan batal', () => {
    const html = renderToStaticMarkup(
      <OrderCard
        order={order({
          status: 'voided',
          void_reason: 'Salah input',
          extra_sauce: true,
        })}
        onVoid={() => {}}
        onShowReceipt={() => {}}
      />,
    );

    expect(html).toContain('Dibatalkan');
    expect(html).toContain('Saus Lebih');
    expect(html).toContain('Alasan: Salah input');
    expect(html).toContain('Lihat Struk');
    expect(html).not.toContain('>Batalkan<');
    expect(html).not.toContain('Batalkan pesanan');
  });

  it('pesanan ShopeeFood ditampilkan sebagai Ojol, bukan Tunai', () => {
    const html = renderToStaticMarkup(
      <OrderCard
        order={order({ channel: 'shopeefood', payment_method: 'cash' })}
        onVoid={() => {}}
        onShowReceipt={() => {}}
      />,
    );

    expect(html).toContain('ShopeeFood');
    expect(html).toContain('Ojol');
    expect(html).not.toContain('Tunai');
  });
});
