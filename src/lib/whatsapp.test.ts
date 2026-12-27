import { describe, expect, it } from 'vitest';
import type { Order, OrderLineItem } from '../types/models';
import { formatTanggal } from './format';
import { buildWhatsAppUrl, formatReceiptText, isValidWaPhone } from './whatsapp';

const store = { name: 'Dkriuk Fried Chicken Cilincing', address: 'Jl. Melati No. 5', phone: '081234567890' };

const item = (fields: Partial<OrderLineItem> & Pick<OrderLineItem, 'name' | 'qty' | 'unit_price'>): OrderLineItem => ({
  cart_key: fields.name,
  menu_item_id: fields.name,
  variant_name: null,
  sambal_option: null,
  note: '',
  unit_hpp: 6000,
  subtotal_revenue: fields.qty * fields.unit_price,
  subtotal_hpp: fields.qty * 6000,
  stock_links: [],
  ...fields,
});

const order: Order = {
  id: 'order-1',
  store_id: 'toko-1',
  shift_id: 'shift-1',
  order_number: 'AG-261204-001',
  channel: 'dine_in',
  payment_method: 'cash',
  items: [
    item({ name: 'Ayam Goreng Krispi', qty: 2, unit_price: 12000, variant_name: 'Dada', sambal_option: 'Sambal Bawang', note: 'sambal dipisah' }),
    item({ name: 'Paket Nasi Ayam Geprek', qty: 1, unit_price: 17000, sambal_option: 'Pedas Gila' }),
    item({ name: 'Es Teh Manis', qty: 1, unit_price: 4000 }),
  ],
  total_revenue: 45000,
  total_hpp: 24000,
  commission_amount: 9000,
  cash_received: 50000,
  change_amount: 5000,
  status: 'completed',
  void_reason: null,
  cashier_name: 'Budi',
  created_at: '2026-12-04T03:00:00.000Z',
  updated_at: '2026-12-04T03:00:00.000Z',
};

describe('buildWhatsAppUrl', () => {
  it("('08123456789', 'Halo') diawali https://wa.me/628123456789?text=", () => {
    const url = buildWhatsAppUrl('08123456789', 'Halo');
    expect(url.startsWith('https://wa.me/628123456789?text=')).toBe(true);
    expect(url).toBe('https://wa.me/628123456789?text=Halo');
  });

  it('menerima nomor dengan spasi, strip, atau +62', () => {
    expect(buildWhatsAppUrl('+62 812-3456-789', 'Halo')).toBe('https://wa.me/628123456789?text=Halo');
  });

  it('meng-encode teks sehingga baris baru, spasi, dan tanda & tetap utuh', () => {
    const text = 'Baris 1\nTotal: Rp 15.000 & terima kasih';
    const url = buildWhatsAppUrl('08123456789', text);

    expect(url).not.toContain('\n');
    expect(url).not.toContain(' ');
    expect(new URL(url).searchParams.get('text')).toBe(text);
  });

  it('nomor kosong menghasilkan link tanpa nomor (pilih kontak di WhatsApp)', () => {
    expect(buildWhatsAppUrl('', 'Halo')).toBe('https://wa.me/?text=Halo');
  });
});

describe('isValidWaPhone', () => {
  it('menerima nomor HP Indonesia dalam berbagai penulisan', () => {
    for (const phone of ['08123456789', '0812-3456-7890', '+62 812 3456 789', '628123456789', '8123456789']) {
      expect(isValidWaPhone(phone)).toBe(true);
    }
  });

  it('menolak nomor kosong, terlalu pendek, atau terlalu panjang', () => {
    for (const phone of ['', '123', '0812', 'abc', '0812345678901234567']) {
      expect(isValidWaPhone(phone)).toBe(false);
    }
  });
});

describe('formatReceiptText', () => {
  const text = formatReceiptText(store, order);

  it('memuat nama toko, alamat, nomor order, tanggal, dan saluran', () => {
    expect(text).toContain('*Dkriuk Fried Chicken Cilincing*');
    expect(text).toContain('Jl. Melati No. 5');
    expect(text).toContain('No: AG-261204-001');
    expect(text).toContain(`Tanggal: ${formatTanggal(order.created_at)}`);
    expect(text).toContain('Saluran: Makan Sini');
  });

  it('memuat tiap nama item beserta catatan dan harganya tanpa varian/sambal', () => {
    expect(text).toContain('2x Ayam Goreng Krispi\n   Catatan: sambal dipisah\n   2 x Rp 12.000 = Rp 24.000');
    expect(text).toContain('1x Paket Nasi Ayam Geprek\n   1 x Rp 17.000 = Rp 17.000');
    expect(text).toContain('1x Es Teh Manis\n   1 x Rp 4.000 = Rp 4.000');
    expect(text).not.toContain('Dada, Sambal Bawang');
    expect(text).not.toContain('Pedas Gila');
  });

  it('menampilkan nama kategori sebagai nama item, tanpa nama menu aslinya', () => {
    const denganKategori = formatReceiptText(
      store,
      {
        ...order,
        items: [
          item({
            name: 'Ayam Goreng Krispi',
            qty: 1,
            unit_price: 12000,
            category_name: 'Ayam Hot',
            variant_name: 'Dada',
          }),
          item({
            name: 'Ayam Goreng Krispi',
            qty: 1,
            unit_price: 12000,
            category_name: 'Ayam Ori',
            variant_name: 'Dada',
          }),
          item({ name: 'Es Teh Manis', qty: 1, unit_price: 4000 }),
        ],
      },
      { 'Es Teh Manis': 'Minuman' },
    );

    expect(denganKategori).toContain('1x Dada Hot');
    expect(denganKategori).toContain('1x Dada Ori');
    expect(denganKategori).toContain('1x Es Teh Manis');
    expect(denganKategori).not.toContain('Ayam Hot');
    expect(denganKategori).not.toContain('Ayam Ori');
    expect(denganKategori).not.toContain('Ayam Goreng Krispi');
    expect(denganKategori).not.toContain('1x Minuman');
  });

  it('kategori biasa seperti Tambahan tetap menampilkan nama item', () => {
    const teks = formatReceiptText(store, {
      ...order,
      items: [item({ name: 'Nasi Putih', qty: 1, unit_price: 5000, category_name: 'Tambahan' })],
    });

    expect(teks).toContain('1x Nasi Putih');
    expect(teks).not.toContain('1x Tambahan');
  });

  it('memakai nama menu sebagai potongan bila varian kosong, mis. menu Dada + kategori Ayam Ori', () => {
    const teks = formatReceiptText(store, {
      ...order,
      items: [
        item({ name: 'Dada', qty: 1, unit_price: 10000, category_name: 'Ayam Ori' }),
        item({ name: 'Ayam Hot', qty: 1, unit_price: 10000, variant_name: 'Paha' }),
      ],
    });

    expect(teks).toContain('1x Dada Ori');
    expect(teks).toContain('1x Paha Hot');
  });

  it('memuat total berformat Rupiah, metode bayar, uang tunai, dan kembalian', () => {
    expect(text).toContain('*Total: Rp 45.000*');
    expect(text).toContain('Bayar: Tunai');
    expect(text).toContain('Tunai: Rp 50.000');
    expect(text).toContain('Kembalian: Rp 5.000');
  });

  it('tidak membocorkan HPP atau potongan komisi ke pembeli', () => {
    expect(text).not.toMatch(/hpp|komisi|modal/i);
    expect(text).not.toContain('Rp 9.000');
    expect(text).not.toContain('Rp 6.000');
  });

  it('non-tunai tidak menampilkan baris Tunai dan Kembalian', () => {
    const ojol = formatReceiptText(store, { ...order, channel: 'gofood', payment_method: 'ojol', cash_received: 0, change_amount: 0 });

    expect(ojol).toContain('Saluran: GoFood');
    expect(ojol).toContain('Bayar: Ojol');
    expect(ojol).not.toContain('Tunai:');
    expect(ojol).not.toContain('Kembalian');
  });

  it('menandai pesanan dengan saus lebih', () => {
    const sausLebih = formatReceiptText(store, { ...order, extra_sauce: true });

    expect(sausLebih).toContain('Tambahan: Saus Lebih');
    expect(text).not.toContain('Saus Lebih');
  });

  it('melewati alamat dan nomor toko yang kosong, dan menandai pesanan yang dibatalkan', () => {
    const minimal = formatReceiptText({ name: 'Toko', address: '  ', phone: '' }, { ...order, status: 'voided' });

    expect(minimal.split('\n').slice(0, 3)).toEqual(['*Toko*', '', 'No: AG-261204-001']);
    expect(minimal).toContain('*PESANAN DIBATALKAN*');
    expect(text).not.toContain('DIBATALKAN');
  });
});
