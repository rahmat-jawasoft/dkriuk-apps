import { describe, expect, it } from 'vitest';
import type { MenuItem, MenuVariantOption, Order, OrderLineItem, Store } from '../types/models';
import { endOfLocalDay } from './format';
import {
  applyStockUsage,
  buildPackagingPlan,
  roundQty,
  sumIngredientUsage,
  sumPackagingUsage,
  sumStockUsage,
  buildCartKey,
  buildOrderNumber,
  calculateCashDiff,
  calculateExpectedDrawerCash,
  calculateFinanceSummary,
  getAvailablePortions,
  getCommissionAmount,
  groupRevenueByDay,
  groupRevenueByHour,
  getUnitHpp,
  getUnitPrice,
  isMenuSoldOut,
  summarizeSales,
  summarizeTopItems,
} from './calculations';

const menu: Pick<MenuItem, 'price_direct' | 'price_ojol' | 'hpp'> = {
  price_direct: 10000,
  price_ojol: 12500,
  hpp: 6000,
};
const dada: MenuVariantOption = { name: 'Dada', price_delta: 2000, hpp_delta: 1000 };

const store: Pick<Store, 'ojol_commission_percent'> = {
  ojol_commission_percent: { gofood: 20, grabfood: 25, shopeefood: 0 },
};

describe('buildCartKey', () => {
  it('membedakan varian dan sambal pada menu yang sama', () => {
    const dadaBawang = buildCartKey('m1', 'Dada', 'Sambal Bawang', '');
    const pahaIjo = buildCartKey('m1', 'Paha Atas', 'Sambal Ijo', '');
    expect(dadaBawang).toBe('m1__Dada__Sambal Bawang__');
    expect(pahaIjo).not.toBe(dadaBawang);
  });

  it('memakai string kosong untuk null dan memangkas spasi catatan', () => {
    expect(buildCartKey('m1', null, null, '  tanpa nasi  ')).toBe('m1______tanpa nasi');
  });
});

describe('getUnitPrice', () => {
  it('memakai price_direct untuk makan sini dan bungkus', () => {
    expect(getUnitPrice(menu, 'dine_in')).toBe(10000);
    expect(getUnitPrice(menu, 'takeaway', dada)).toBe(12000);
  });

  it('memakai price_ojol untuk gofood, grabfood, dan shopeefood', () => {
    expect(getUnitPrice(menu, 'gofood')).toBe(12500);
    expect(getUnitPrice(menu, 'grabfood', dada)).toBe(14500);
    expect(getUnitPrice(menu, 'shopeefood', null)).toBe(12500);
  });
});

describe('getUnitHpp', () => {
  it('menjumlahkan hpp dasar dan hpp_delta varian', () => {
    expect(getUnitHpp(menu)).toBe(6000);
    expect(getUnitHpp(menu, dada)).toBe(7000);
  });
});

describe('getCommissionAmount', () => {
  it('menghitung 20% dari 50.000 = 10.000 untuk GoFood', () => {
    expect(getCommissionAmount('gofood', 50000, store)).toBe(10000);
  });

  it('mengembalikan 0 untuk dine_in dan takeaway', () => {
    expect(getCommissionAmount('dine_in', 50000, store)).toBe(0);
    expect(getCommissionAmount('takeaway', 50000, store)).toBe(0);
  });

  it('mengembalikan 0 jika persen 0 dan membulatkan ke rupiah utuh', () => {
    expect(getCommissionAmount('shopeefood', 50000, store)).toBe(0);
    expect(getCommissionAmount('grabfood', 12345, store)).toBe(3086);
  });
});

describe('getAvailablePortions', () => {
  const stock = new Map([
    ['ayam', { current_qty: 5, is_active: true }],
    ['box', { current_qty: 2, is_active: true }],
    ['tepung', { current_qty: 0.3, is_active: true }],
    ['nonaktif', { current_qty: 99, is_active: false }],
  ]);

  it('Paket Nasi dengan ayam 5 dan box 2 -> 2 porsi', () => {
    const paketNasi = {
      stock_links: [
        { stock_item_id: 'ayam', qty: 1 },
        { stock_item_id: 'box', qty: 1 },
      ],
    };
    expect(getAvailablePortions(paketNasi, stock)).toBe(2);
  });

  it('tanpa link stok -> null', () => {
    expect(getAvailablePortions({ stock_links: [] }, stock)).toBeNull();
  });

  it('stok tidak ditemukan atau nonaktif dihitung 0', () => {
    expect(getAvailablePortions({ stock_links: [{ stock_item_id: 'tidak-ada', qty: 1 }] }, stock)).toBe(0);
    expect(getAvailablePortions({ stock_links: [{ stock_item_id: 'nonaktif', qty: 1 }] }, stock)).toBe(0);
  });

  it('mendukung jumlah pecahan (0,3 kg dengan 0,1 kg per porsi -> 3)', () => {
    expect(getAvailablePortions({ stock_links: [{ stock_item_id: 'tepung', qty: 0.1 }] }, stock)).toBe(3);
  });

  it('isMenuSoldOut benar untuk menu nonaktif atau porsi 0', () => {
    expect(isMenuSoldOut({ stock_links: [], is_available: true }, stock)).toBe(false);
    expect(isMenuSoldOut({ stock_links: [], is_available: false }, stock)).toBe(true);
    expect(
      isMenuSoldOut({ stock_links: [{ stock_item_id: 'tidak-ada', qty: 1 }], is_available: true }, stock),
    ).toBe(true);
  });
});

describe('pemakaian kemasan', () => {
  const stock = new Map([
    ['ayam', { current_qty: 5, is_active: true }],
    ['box', { current_qty: 2, is_active: true, is_packaging: true }],
    ['kresek', { current_qty: 1, is_active: false, is_packaging: true }],
  ]);
  const paketNasi = {
    stock_links: [
      { stock_item_id: 'ayam', qty: 1 },
      { stock_item_id: 'box', qty: 1 },
    ],
  };

  it('getAvailablePortions tidak dibatasi stok kemasan yang bisa diganti kasir', () => {
    expect(getAvailablePortions(paketNasi, stock)).toBe(5);
  });

  it('sumIngredientUsage hanya menjumlahkan bahan baku', () => {
    const usage = sumIngredientUsage([{ qty: 3, stock_links: paketNasi.stock_links }], stock);
    expect([...usage]).toEqual([['ayam', 3]]);
  });

  it('sumPackagingUsage hanya kemasan aktif', () => {
    const lines = [
      { qty: 3, stock_links: paketNasi.stock_links },
      { qty: 2, stock_links: [{ stock_item_id: 'kresek', qty: 1 }] },
    ];
    expect([...sumPackagingUsage(lines, stock)]).toEqual([['box', 3]]);
  });

  it('buildPackagingPlan menghasilkan rencana kemasan dari keranjang', () => {
    expect(buildPackagingPlan([{ qty: 3, stock_links: paketNasi.stock_links }], stock)).toEqual([
      { stock_item_id: 'box', qty: 3 },
    ]);
    expect(buildPackagingPlan([{ qty: 1, stock_links: [{ stock_item_id: 'ayam', qty: 1 }] }], stock)).toEqual([]);
  });

  it('rencana kemasan pecahan dibulatkan ke atas agar tidak menolak konfirmasi', () => {
    const kemasan = new Map([['box', { is_active: true, is_packaging: true }]]);
    expect(buildPackagingPlan([{ qty: 3, stock_links: [{ stock_item_id: 'box', qty: 0.5 }] }], kemasan)).toEqual([
      { stock_item_id: 'box', qty: 2 },
    ]);
  });
});

describe('sumStockUsage & applyStockUsage', () => {
  const ayam = { stock_item_id: 'ayam', qty: 1 };
  const box = { stock_item_id: 'box', qty: 1 };

  it('menjumlahkan pemakaian stok dari semua baris', () => {
    const usage = sumStockUsage([
      { qty: 2, stock_links: [ayam, box] },
      { qty: 3, stock_links: [ayam] },
      { qty: 5, stock_links: [] },
    ]);
    expect([...usage]).toEqual([
      ['ayam', 5],
      ['box', 2],
    ]);
  });

  it('pemakaian pecahan tidak meninggalkan sisa pembulatan (3 x 0,1 kg = 0,3)', () => {
    const usage = sumStockUsage([{ qty: 3, stock_links: [{ stock_item_id: 'tepung', qty: 0.1 }] }]);
    expect(usage.get('tepung')).toBe(0.3);
    expect(roundQty(0.1 + 0.2)).toBe(0.3);
  });

  it('applyStockUsage mengurangi stok tanpa mengubah daftar aslinya', () => {
    const stock = new Map([
      ['ayam', { current_qty: 5, is_active: true }],
      ['box', { current_qty: 2, is_active: true }],
    ]);
    const remaining = applyStockUsage(stock, new Map([['ayam', 4]]));

    expect(remaining.get('ayam')?.current_qty).toBe(1);
    expect(remaining.get('box')?.current_qty).toBe(2);
    expect(stock.get('ayam')?.current_qty).toBe(5);
    expect(getAvailablePortions({ stock_links: [ayam, box] }, remaining)).toBe(1);
  });
});

describe('buildOrderNumber', () => {
  it('order pertama 4 Desember 2026 -> AG-261204-001', () => {
    expect(buildOrderNumber(new Date(2026, 11, 4, 10, 0), 0)).toBe('AG-261204-001');
  });

  it('melanjutkan urutan dan tetap benar di atas 999', () => {
    expect(buildOrderNumber(new Date(2026, 11, 4, 10, 0), 41)).toBe('AG-261204-042');
    expect(buildOrderNumber(new Date(2026, 11, 4, 10, 0), 999)).toBe('AG-261204-1000');
  });

  it('memakai tanggal lokal: 05.00 WIB tanggal 4 tetap bertanggal 4', () => {
    expect(buildOrderNumber(new Date('2026-12-03T22:00:00.000Z'), 0)).toBe('AG-261204-001');
  });
});

describe('calculateExpectedDrawerCash', () => {
  const shift = { id: 'shift-1', opening_cash: 200000 };

  it('200.000 + tunai 30.000 - belanja laci 50.000 = 180.000', () => {
    const orders = [
      { shift_id: 'shift-1', channel: 'takeaway', payment_method: 'cash', status: 'completed', total_revenue: 30000 },
      { shift_id: 'shift-1', channel: 'takeaway', payment_method: 'qris', status: 'completed', total_revenue: 25000 },
      { shift_id: 'shift-1', channel: 'takeaway', payment_method: 'cash', status: 'voided', total_revenue: 99000 },
      { shift_id: 'shift-1', channel: 'shopeefood', payment_method: 'cash', status: 'completed', total_revenue: 45000 },
      { shift_id: 'shift-lain', channel: 'takeaway', payment_method: 'cash', status: 'completed', total_revenue: 77000 },
    ] as const;
    const expenses = [
      { shift_id: 'shift-1', paid_from_drawer: true, amount: 50000 },
      { shift_id: 'shift-1', paid_from_drawer: false, amount: 40000 },
      { shift_id: null, paid_from_drawer: false, amount: 60000 },
    ];

    const result = calculateExpectedDrawerCash(shift, orders, expenses);
    expect(result.penjualanTunai).toBe(30000);
    expect(result.pengeluaranDariLaci).toBe(50000);
    expect(result.closingCashExpected).toBe(180000);
  });

  it('cash_diff negatif berarti kurang, positif berarti lebih', () => {
    expect(calculateCashDiff(175000, 180000)).toBe(-5000);
    expect(calculateCashDiff(185000, 180000)).toBe(5000);
  });
});

describe('calculateFinanceSummary', () => {
  it('hanya menghitung order completed dan tidak mengurangi laba dengan belanja bahan', () => {
    const orders = [
      { status: 'completed', total_revenue: 50000, total_hpp: 20000, commission_amount: 10000 },
      { status: 'voided', total_revenue: 80000, total_hpp: 30000, commission_amount: 16000 },
    ] as const;
    const expenses = [
      { category: 'operasional', amount: 5000 },
      { category: 'bahan_baku', amount: 30000 },
    ] as const;

    expect(calculateFinanceSummary(orders, expenses)).toEqual({
      omzetKotor: 50000,
      totalHpp: 20000,
      labaKotor: 30000,
      komisiOjol: 10000,
      belanjaBahanBaku: 30000,
      bebanOperasional: 5000,
      estimasiLabaBersih: 15000,
    });
  });
});

describe('summarizeSales', () => {
  const orders = [
    { status: 'completed', payment_method: 'cash', channel: 'dine_in', total_revenue: 30000 },
    { status: 'completed', payment_method: 'cash', channel: 'takeaway', total_revenue: 15000 },
    { status: 'completed', payment_method: 'qris', channel: 'dine_in', total_revenue: 25000 },
    { status: 'completed', payment_method: 'ojol', channel: 'gofood', total_revenue: 50000 },
    { status: 'voided', payment_method: 'cash', channel: 'dine_in', total_revenue: 99000 },
  ] as const;

  it('menjumlahkan omzet dan jumlah pesanan per cara bayar', () => {
    const { byPaymentMethod } = summarizeSales(orders);
    expect(byPaymentMethod).toEqual({
      cash: { count: 2, total: 45000 },
      qris: { count: 1, total: 25000 },
      ojol: { count: 1, total: 50000 },
    });
  });

  it('menjumlahkan per saluran dan saluran tanpa pesanan bernilai 0', () => {
    const { byChannel } = summarizeSales(orders);
    expect(byChannel.dine_in).toEqual({ count: 2, total: 55000 });
    expect(byChannel.takeaway).toEqual({ count: 1, total: 15000 });
    expect(byChannel.gofood).toEqual({ count: 1, total: 50000 });
    expect(byChannel.grabfood).toEqual({ count: 0, total: 0 });
    expect(byChannel.shopeefood).toEqual({ count: 0, total: 0 });
  });

  it('pesanan dibatalkan hanya dihitung jumlahnya, tidak masuk omzet', () => {
    const breakdown = summarizeSales(orders);
    expect(breakdown.completedCount).toBe(4);
    expect(breakdown.voidedCount).toBe(1);
    const totalByMethod = Object.values(breakdown.byPaymentMethod).reduce((sum, row) => sum + row.total, 0);
    const totalByChannel = Object.values(breakdown.byChannel).reduce((sum, row) => sum + row.total, 0);
    expect(totalByMethod).toBe(120000);
    expect(totalByChannel).toBe(120000);
  });

  it('tanpa pesanan semuanya 0', () => {
    const breakdown = summarizeSales([]);
    expect(breakdown.completedCount).toBe(0);
    expect(breakdown.byPaymentMethod.cash).toEqual({ count: 0, total: 0 });
  });

  it('pendapatan ShopeeFood tidak ikut masuk ke tunai walau kasir memilih tunai', () => {
    const breakdown = summarizeSales([
      { status: 'completed', payment_method: 'cash', channel: 'takeaway', total_revenue: 20000 },
      { status: 'completed', payment_method: 'cash', channel: 'shopeefood', total_revenue: 30000 },
    ]);

    expect(breakdown.byPaymentMethod.cash).toEqual({ count: 1, total: 20000 });
    expect(breakdown.byPaymentMethod.ojol).toEqual({ count: 1, total: 30000 });
    expect(breakdown.byChannel.shopeefood).toEqual({ count: 1, total: 30000 });
  });
});

describe('grafik laporan', () => {
  const order = (hari: number, jam: number, total: number, status: Order['status'] = 'completed') => ({
    status,
    created_at: new Date(2026, 11, hari, jam, 15).toISOString(),
    total_revenue: total,
  });

  it('groupRevenueByDay membuat batang untuk hari kosong dan memakai batas hari lokal', () => {
    const buckets = groupRevenueByDay(
      [
        order(19, 10, 20000),
        order(20, 23, 30000), // 23.15 tetap masuk tanggal 20 secara lokal
        order(20, 12, 99999, 'voided'),
        order(21, 1, 50000), // di luar rentang
      ],
      { start: new Date(2026, 11, 18), end: endOfLocalDay(new Date(2026, 11, 20)) },
    );

    expect(buckets.map(({ key, total, count }) => [key, total, count])).toEqual([
      ['2026-12-18', 0, 0],
      ['2026-12-19', 20000, 1],
      ['2026-12-20', 30000, 1],
    ]);
    expect(buckets[0].label).toContain('18');
  });

  it('groupRevenueByHour mengisi jam kosong di antara transaksi dan mengabaikan void', () => {
    const buckets = groupRevenueByHour(
      [
        order(20, 7, 10000),
        order(20, 7, 88888, 'voided'),
        order(20, 9, 20000),
        order(20, 11, 5000),
      ],
      { start: new Date(2026, 11, 20), end: endOfLocalDay(new Date(2026, 11, 20)) },
    );

    expect(buckets.map(({ key, total }) => [key, total])).toEqual([
      ['07', 10000],
      ['08', 0],
      ['09', 20000],
      ['10', 0],
      ['11', 5000],
    ]);
    expect(buckets[0].label).toBe('07.00');
  });

  it('groupRevenueByHour mengembalikan kosong bila tidak ada penjualan', () => {
    const range = { start: new Date(2026, 11, 20), end: endOfLocalDay(new Date(2026, 11, 20)) };
    expect(groupRevenueByHour([], range)).toEqual([]);
    expect(groupRevenueByHour([order(20, 7, 10000, 'voided')], range)).toEqual([]);
  });

  it('groupRevenueByHour hanya memakai order pada hari yang diminta', () => {
    const buckets = groupRevenueByHour(
      [order(19, 7, 10000), order(20, 7, 5000), order(20, 8, 2000)],
      { start: new Date(2026, 11, 20), end: endOfLocalDay(new Date(2026, 11, 20)) },
    );

    expect(buckets.map(({ key, total }) => [key, total])).toEqual([
      ['07', 5000],
      ['08', 2000],
    ]);
  });

  it('groupRevenueByDay menaruh order 00.15 lokal pada hari lokal, bukan tanggal UTC', () => {
    const diniHari = new Date(2026, 11, 19, 0, 15);
    expect(diniHari.toISOString()).toContain('2026-12-18'); // di UTC memang masih hari sebelumnya

    const buckets = groupRevenueByDay(
      [{ status: 'completed', created_at: diniHari.toISOString(), total_revenue: 7000 }],
      { start: new Date(2026, 11, 19), end: endOfLocalDay(new Date(2026, 11, 19)) },
    );

    expect(buckets).toEqual([{ key: '2026-12-19', label: expect.any(String), total: 7000, count: 1 }]);
  });

  it('summarizeTopItems menjumlahkan porsi per menu, mengabaikan void, dan membatasi jumlah', () => {
    const item = (name: string, qty: number, subtotal_revenue: number) =>
      ({ name, qty, subtotal_revenue } as OrderLineItem);
    const orders = [
      { status: 'completed' as const, items: [item('Ayam Goreng', 2, 20000), item('Es Teh', 5, 20000)] },
      { status: 'completed' as const, items: [item('Ayam Goreng', 3, 30000)] },
      { status: 'voided' as const, items: [item('Nasi Putih', 99, 990000)] },
    ];

    expect(summarizeTopItems(orders)).toEqual([
      { name: 'Ayam Goreng', qty: 5, total: 50000 },
      { name: 'Es Teh', qty: 5, total: 20000 },
    ]);
    expect(summarizeTopItems(orders, 1)).toEqual([{ name: 'Ayam Goreng', qty: 5, total: 50000 }]);
  });
});
