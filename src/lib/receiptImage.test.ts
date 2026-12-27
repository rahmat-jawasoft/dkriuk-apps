import { describe, expect, it } from 'vitest';
import type { Order } from '../types/models';
import { buildReceiptCommands } from './receiptImage';

const NOW = '2026-12-23T06:00:00.000Z';

function order(fields: Partial<Order> = {}): Order {
  return {
    id: 'order-1',
    store_id: 'toko-1',
    shift_id: 'shift-1',
    order_number: 'AG-261223-001',
    channel: 'takeaway',
    payment_method: 'cash',
    items: [
      {
        cart_key: 'paket',
        menu_item_id: 'paket',
        name: 'Paket Nasi Ayam',
        variant_name: 'Paha Atas',
        sambal_option: 'Sambal Bawang',
        note: 'Tanpa lalapan',
        qty: 2,
        unit_price: 15000,
        unit_hpp: 9000,
        subtotal_revenue: 30000,
        subtotal_hpp: 18000,
        stock_links: [],
      },
    ],
    total_revenue: 30000,
    total_hpp: 18000,
    commission_amount: 0,
    cash_received: 50000,
    change_amount: 20000,
    status: 'completed',
    void_reason: null,
    cashier_name: 'Budi',
    created_at: NOW,
    updated_at: NOW,
    ...fields,
  };
}

function teksPerintah(
  store: Parameters<typeof buildReceiptCommands>[0],
  pesanan: Order,
  categoryNames?: Parameters<typeof buildReceiptCommands>[2],
): string {
  return buildReceiptCommands(store, pesanan, categoryNames).flatMap((command) => {
    if (command.type === 'text') return [command.text];
    if (command.type === 'pair') return [command.left, command.right];
    return [];
  }).join('\n');
}

describe('gambar struk pembeli', () => {
  it('memuat identitas toko, rincian, total, dan pembayaran tunai tanpa angka internal', () => {
    const teks = teksPerintah({ name: 'Kiosku', address: 'Jl. Raya No. 5', phone: '08123456789' }, order());

    expect(teks).toContain('Kiosku');
    expect(teks).toContain('Jl. Raya No. 5');
    expect(teks).toContain('WA: 08123456789');
    expect(teks).toContain('AG-261223-001');
    expect(teks).toContain('2x Paket Nasi Ayam');
    expect(teks).not.toContain('Paha Atas • Sambal Bawang');
    expect(teks).toContain('Catatan: Tanpa lalapan');
    expect(teks).toContain('Rp 15.000');
    expect(teks).toContain('Rp 30.000');
    expect(teks).toContain('Tunai');
    expect(teks).toContain('Rp 50.000');
    expect(teks).toContain('Kembalian');
    expect(teks).toContain('Rp 20.000');
    expect(teks).toContain('Terima kasih sudah membeli!');
    expect(teks).not.toContain('HPP');
    expect(teks).not.toContain('Komisi');
    expect(teks).not.toContain('Untung');
    expect(teks).not.toContain('Budi');
  });

  it('menampilkan nama kategori sebagai nama item, tanpa nama menu aslinya', () => {
    const dasar = order();
    const pesanan: Order = {
      ...dasar,
      items: [
        { ...dasar.items[0], menu_item_id: 'ayam', category_name: 'Ayam Hot' },
        {
          ...dasar.items[0],
          cart_key: 'ori',
          menu_item_id: 'ori',
          category_name: 'Ayam Ori',
          variant_name: 'Paha Atas',
        },
        { ...dasar.items[0], cart_key: 'teh', menu_item_id: 'teh', name: 'Es Teh Manis', category_name: null },
      ],
    };
    const teks = teksPerintah({ name: 'Kiosku', address: '', phone: '' }, pesanan, { teh: 'Minuman' });

    expect(teks).toContain('2x Paha Atas Hot');
    expect(teks).toContain('2x Paha Atas Ori');
    expect(teks).toContain('2x Es Teh Manis');
    expect(teks).not.toContain('Ayam Hot');
    expect(teks).not.toContain('Ayam Ori');
    expect(teks).not.toContain('Paket Nasi Ayam');
    expect(teks).not.toContain('2x Minuman');
  });

  it('menandai pesanan batal dan saus lebih', () => {
    const teks = teksPerintah(
      { name: 'Kiosku', address: '', phone: '' },
      order({ status: 'voided', extra_sauce: true }),
    );

    expect(teks).toContain('PESANAN DIBATALKAN');
    expect(teks).toContain('Tambahan: Saus Lebih');
  });
});
