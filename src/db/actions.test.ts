import { beforeEach, describe, expect, it } from 'vitest';
import type { MenuItem, Order, StockItem, Store } from '../types/models';
import { hashPin, verifyPin } from '../lib/crypto';
import {
  addExpense,
  adjustStock,
  closeShift,
  completeOrder,
  deleteMenu,
  deleteStockItem,
  getOpenShift,
  openShift,
  produceStockItem,
  saveCategory,
  saveMenu,
  saveStaff,
  saveStockItem,
  updateStore,
  voidOrder,
  type OrderLineInput,
  type SaveMenuInput,
} from './actions';
import { db } from './dexie';

const STORE_ID = 'toko-1';

function bukaKasir(openingCash = 200000, storeId = STORE_ID) {
  return openShift({ storeId, cashierId: 'kasir-1', cashierName: 'Budi', openingCash });
}

/** Order data uji yang dimasukkan langsung ke db.orders (completeOrder baru ada di Phase 3). */
function makeOrder(fields: Pick<Order, 'shift_id' | 'payment_method' | 'total_revenue'> & Partial<Order>): Order {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    store_id: STORE_ID,
    order_number: 'AG-261204-001',
    channel: 'dine_in',
    items: [],
    total_hpp: 0,
    commission_amount: 0,
    cash_received: 0,
    change_amount: 0,
    status: 'completed',
    void_reason: null,
    cashier_name: 'Budi',
    created_at: now,
    updated_at: now,
    ...fields,
  };
}

async function queueRows(tableName: string, recordId: string) {
  return db.sync_queue.where('[table_name+record_id]').equals([tableName, recordId]).toArray();
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('openShift', () => {
  it('membuat shift berstatus open dan masuk antrean sync', async () => {
    const shift = await bukaKasir(200000);

    expect(shift).toMatchObject({
      store_id: STORE_ID,
      cashier_id: 'kasir-1',
      cashier_name: 'Budi',
      opening_cash: 200000,
      status: 'open',
      closed_at: null,
      closing_cash_actual: null,
      closing_cash_expected: null,
      cash_diff: null,
    });
    expect(await db.shifts.count()).toBe(1);
    expect((await getOpenShift(STORE_ID))?.id).toBe(shift.id);
    expect(await queueRows('shifts', shift.id)).toHaveLength(1);
  });

  it('dua kali berturut-turut -> yang kedua error SHIFT_SUDAH_DIBUKA', async () => {
    await bukaKasir();

    await expect(bukaKasir()).rejects.toMatchObject({ code: 'SHIFT_SUDAH_DIBUKA' });
    await expect(bukaKasir()).rejects.toThrow('SHIFT_SUDAH_DIBUKA');
    expect(await db.shifts.count()).toBe(1);
  });

  it('dua panggilan bersamaan (ketuk dobel) hanya membuat 1 shift', async () => {
    const results = await Promise.allSettled([bukaKasir(), bukaKasir()]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(await db.shifts.count()).toBe(1);
  });

  it('boleh modal awal 0, menolak nominal pecahan atau negatif', async () => {
    await expect(bukaKasir(-1)).rejects.toMatchObject({ code: 'NOMINAL_TIDAK_VALID' });
    await expect(bukaKasir(1500.5)).rejects.toMatchObject({ code: 'NOMINAL_TIDAK_VALID' });
    expect(await db.shifts.count()).toBe(0);

    expect((await bukaKasir(0)).opening_cash).toBe(0);
  });

  it('shift yang buka di toko lain tidak menghalangi toko ini', async () => {
    await bukaKasir(100000, 'toko-lain');

    const shift = await bukaKasir(200000, STORE_ID);
    expect(shift.store_id).toBe(STORE_ID);
    expect(await db.shifts.count()).toBe(2);
  });

  it('bisa buka kasir lagi setelah shift sebelumnya ditutup', async () => {
    const first = await bukaKasir();
    await closeShift({ shiftId: first.id, closingCashActual: 200000 });

    const second = await bukaKasir(150000);
    expect(second.id).not.toBe(first.id);
    expect((await getOpenShift(STORE_ID))?.id).toBe(second.id);
  });
});

describe('addExpense', () => {
  const belanja = {
    storeId: STORE_ID,
    category: 'bahan_baku' as const,
    title: 'Beli ayam 15 kg',
    amount: 450000,
    paidFromDrawer: true,
    createdBy: 'Budi',
  };

  it('tanpa shift dengan paid_from_drawer true -> shift_id null dan paid_from_drawer false', async () => {
    const expense = await addExpense(belanja);

    expect(expense.shift_id).toBeNull();
    expect(expense.paid_from_drawer).toBe(false);
    const stored = await db.expenses.get(expense.id);
    expect(stored?.shift_id).toBeNull();
    expect(stored?.paid_from_drawer).toBe(false);
    expect(await queueRows('expenses', expense.id)).toHaveLength(1);
  });

  it('saat shift buka -> terhubung ke shift itu dan paid_from_drawer dipertahankan', async () => {
    const shift = await bukaKasir();

    const dariLaci = await addExpense({ ...belanja, paidFromDrawer: true });
    const uangSendiri = await addExpense({ ...belanja, paidFromDrawer: false });

    expect(dariLaci).toMatchObject({ shift_id: shift.id, paid_from_drawer: true });
    expect(uangSendiri).toMatchObject({ shift_id: shift.id, paid_from_drawer: false });
  });

  it('setelah shift ditutup kembali ke shift_id null', async () => {
    const shift = await bukaKasir();
    await closeShift({ shiftId: shift.id, closingCashActual: 200000 });

    const expense = await addExpense(belanja);
    expect(expense.shift_id).toBeNull();
    expect(expense.paid_from_drawer).toBe(false);
  });

  it('memangkas spasi nama dan menolak nama kosong', async () => {
    expect((await addExpense({ ...belanja, title: '  Gas LPG 3kg  ' })).title).toBe('Gas LPG 3kg');
    await expect(addExpense({ ...belanja, title: '   ' })).rejects.toMatchObject({ code: 'NAMA_KOSONG' });
  });

  it('menolak nominal 0, negatif, atau pecahan', async () => {
    for (const amount of [0, -5000, 1000.5]) {
      await expect(addExpense({ ...belanja, amount })).rejects.toMatchObject({ code: 'NOMINAL_TIDAK_VALID' });
    }
    expect(await db.expenses.count()).toBe(0);
  });
});

describe('closeShift', () => {
  it('modal 200.000 + tunai 30.000 - belanja laci 50.000 = 180.000; uang fisik 175.000 -> selisih -5.000', async () => {
    const shift = await bukaKasir(200000);
    await db.orders.bulkAdd([
      makeOrder({ shift_id: shift.id, payment_method: 'cash', total_revenue: 30000 }),
      makeOrder({ shift_id: shift.id, payment_method: 'qris', total_revenue: 25000 }),
    ]);
    await addExpense({
      storeId: STORE_ID,
      category: 'operasional',
      title: 'Gas LPG 3kg',
      amount: 50000,
      paidFromDrawer: true,
      createdBy: 'Budi',
    });

    const closed = await closeShift({ shiftId: shift.id, closingCashActual: 175000, notes: '  Kurang 5 ribu  ' });

    expect(closed.closing_cash_expected).toBe(180000);
    expect(closed.closing_cash_actual).toBe(175000);
    expect(closed.cash_diff).toBe(-5000);
    expect(closed.status).toBe('closed');
    expect(closed.closed_at).not.toBeNull();
    expect(closed.notes).toBe('Kurang 5 ribu');

    expect(await db.shifts.get(shift.id)).toEqual(closed);
    expect(await getOpenShift(STORE_ID)).toBeUndefined();
  });

  it('mengabaikan order voided, order shift lain, dan belanja yang bukan dari laci', async () => {
    const shift = await bukaKasir(100000);
    await db.orders.bulkAdd([
      makeOrder({ shift_id: shift.id, payment_method: 'cash', total_revenue: 20000 }),
      makeOrder({ shift_id: shift.id, payment_method: 'cash', total_revenue: 99000, status: 'voided' }),
      makeOrder({ shift_id: shift.id, payment_method: 'ojol', total_revenue: 40000 }),
      makeOrder({ shift_id: 'shift-lain', payment_method: 'cash', total_revenue: 77000 }),
    ]);
    await addExpense({
      storeId: STORE_ID,
      category: 'bahan_baku',
      title: 'Beli tepung',
      amount: 60000,
      paidFromDrawer: false,
      createdBy: 'Budi',
    });

    const closed = await closeShift({ shiftId: shift.id, closingCashActual: 125000 });

    expect(closed.closing_cash_expected).toBe(120000);
    expect(closed.cash_diff).toBe(5000);
    expect(closed.notes).toBe('');
  });

  it('antrean sync tetap 1 baris untuk shift dan berisi data penutupan', async () => {
    const shift = await bukaKasir(200000);
    await closeShift({ shiftId: shift.id, closingCashActual: 200000 });

    const rows = await queueRows('shifts', shift.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toMatchObject({ status: 'closed', closing_cash_expected: 200000, cash_diff: 0 });
  });

  it('menolak shift yang tidak ada atau sudah ditutup', async () => {
    await expect(closeShift({ shiftId: 'tidak-ada', closingCashActual: 0 })).rejects.toMatchObject({
      code: 'SHIFT_TIDAK_DITEMUKAN',
    });

    const shift = await bukaKasir(200000);
    const closed = await closeShift({ shiftId: shift.id, closingCashActual: 190000 });
    await expect(closeShift({ shiftId: shift.id, closingCashActual: 500000 })).rejects.toMatchObject({
      code: 'SHIFT_SUDAH_DITUTUP',
    });
    expect(await db.shifts.get(shift.id)).toEqual(closed);
  });

  it('menolak uang fisik negatif atau pecahan dan shift tetap buka', async () => {
    const shift = await bukaKasir(200000);

    await expect(closeShift({ shiftId: shift.id, closingCashActual: -1 })).rejects.toMatchObject({
      code: 'NOMINAL_TIDAK_VALID',
    });
    await expect(closeShift({ shiftId: shift.id, closingCashActual: 0.5 })).rejects.toMatchObject({
      code: 'NOMINAL_TIDAK_VALID',
    });
    expect((await db.shifts.get(shift.id))?.status).toBe('open');
  });
});

describe('completeOrder', () => {
  const NOW = '2026-12-04T03:00:00.000Z';

  const toko: Store = {
    id: STORE_ID,
    owner_user_id: 'local',
    name: 'Toko Uji',
    address: '',
    phone: '',
    qris_image_data: null,
    ojol_commission_percent: { gofood: 20, grabfood: 0, shopeefood: 0 },
    updated_at: NOW,
  };
  const stok = (id: string, name: string, qty: number): StockItem => ({
    id,
    store_id: STORE_ID,
    name,
    unit: 'pcs',
    current_qty: qty,
    min_alert_qty: 5,
    is_active: true,
    updated_at: NOW,
  });
  const menu = (fields: Pick<MenuItem, 'id' | 'name' | 'price_direct' | 'price_ojol' | 'hpp'> & Partial<MenuItem>): MenuItem => ({
    store_id: STORE_ID,
    category_id: 'kategori-1',
    variants: [],
    sambal_options: [],
    stock_links: [],
    is_available: true,
    updated_at: NOW,
    ...fields,
  });

  const paketNasi = menu({
    id: 'paket-nasi',
    name: 'Paket Nasi Ayam',
    price_direct: 15000,
    price_ojol: 25000,
    hpp: 9000,
    stock_links: [
      { stock_item_id: 'ayam', qty: 1 },
      { stock_item_id: 'box', qty: 1 },
    ],
  });
  const ayamKrispi = menu({
    id: 'ayam-krispi',
    name: 'Ayam Goreng Krispi',
    price_direct: 10000,
    price_ojol: 12500,
    hpp: 6000,
    variants: [
      { name: 'Dada', price_delta: 2000, hpp_delta: 1000 },
      { name: 'Sayap', price_delta: 0, hpp_delta: 0 },
    ],
    sambal_options: ['Original', 'Sambal Bawang'],
    stock_links: [{ stock_item_id: 'ayam', qty: 1 }],
  });
  const esTeh = menu({ id: 'es-teh', name: 'Es Teh Manis', price_direct: 4000, price_ojol: 5000, hpp: 1500 });

  const baris = (menuItemId: string, qty: number, fields: Partial<OrderLineInput> = {}): OrderLineInput => ({
    menuItemId,
    variantName: null,
    sambalOption: null,
    note: '',
    qty,
    ...fields,
  });
  const pesan = (lines: OrderLineInput[], fields: Partial<Parameters<typeof completeOrder>[0]> = {}) =>
    completeOrder({
      storeId: STORE_ID,
      channel: 'dine_in',
      paymentMethod: 'qris',
      lines,
      cashierName: 'Budi',
      ...fields,
    });
  const stokSekarang = async (id: string) => (await db.stock_items.get(id))?.current_qty;

  beforeEach(async () => {
    await db.stores.add(toko);
    await db.categories.add({
      id: 'kategori-1',
      store_id: STORE_ID,
      name: 'Ayam Satuan',
      sort_order: 1,
      is_active: true,
      updated_at: NOW,
    });
    await db.stock_items.bulkAdd([stok('ayam', 'Potongan Ayam', 50), stok('box', 'Box Nasi', 50)]);
    await db.menu_items.bulkAdd([paketNasi, ayamKrispi, esTeh]);
  });

  it('tanpa shift terbuka -> error SHIFT_BELUM_DIBUKA dan tabel orders tetap kosong', async () => {
    await expect(pesan([baris('paket-nasi', 1)])).rejects.toMatchObject({ code: 'SHIFT_BELUM_DIBUKA' });

    expect(await db.orders.count()).toBe(0);
    expect(await db.stock_movements.count()).toBe(0);
    expect(await db.sync_queue.count()).toBe(0);
    expect(await stokSekarang('ayam')).toBe(50);
  });

  it('2 porsi Paket Nasi -> 1 order, ayam -2 dan box -2, 2 movement sale, antrean berisi order + 2 stok + 2 movement', async () => {
    const shift = await bukaKasir();
    await db.sync_queue.clear();

    const order = await pesan([baris('paket-nasi', 2)]);

    expect(await db.orders.count()).toBe(1);
    expect(order).toMatchObject({
      shift_id: shift.id,
      status: 'completed',
      total_revenue: 30000,
      total_hpp: 18000,
      cashier_name: 'Budi',
      void_reason: null,
    });
    expect(order.items).toHaveLength(1);
    expect(order.items[0]).toMatchObject({
      menu_item_id: 'paket-nasi',
      name: 'Paket Nasi Ayam',
      category_name: 'Ayam Satuan',
      qty: 2,
      unit_price: 15000,
      unit_hpp: 9000,
      subtotal_revenue: 30000,
      subtotal_hpp: 18000,
      stock_links: paketNasi.stock_links,
    });

    expect(await stokSekarang('ayam')).toBe(48);
    expect(await stokSekarang('box')).toBe(48);

    const movements = await db.stock_movements.toArray();
    expect(movements).toHaveLength(2);
    expect(movements.every((m) => m.reason === 'sale' && m.delta_qty === -2 && m.note === order.order_number)).toBe(true);
    expect(movements.map((m) => m.stock_item_id).sort()).toEqual(['ayam', 'box']);

    const queue = await db.sync_queue.toArray();
    expect(queue.map((row) => row.table_name).sort()).toEqual([
      'orders',
      'stock_items',
      'stock_items',
      'stock_movements',
      'stock_movements',
    ]);
    expect(queue.find((row) => row.table_name === 'orders')?.record_id).toBe(order.id);
  });

  it('dua order pada hari yang sama bernomor ...-001 lalu ...-002', async () => {
    await bukaKasir();

    const first = await pesan([baris('es-teh', 1)]);
    const second = await pesan([baris('es-teh', 1)]);

    expect(first.order_number).toMatch(/^AG-\d{6}-001$/);
    expect(second.order_number).toBe(first.order_number.replace(/001$/, '002'));
  });

  it('nomor urut ikut menghitung order voided, tapi tidak menghitung order hari lain', async () => {
    await bukaKasir();
    const first = await pesan([baris('es-teh', 1)]);
    await db.orders.update(first.id, { status: 'voided' });
    await db.orders.add({ ...first, id: 'order-kemarin', created_at: '2020-01-01T03:00:00.000Z' });

    const second = await pesan([baris('es-teh', 1)]);
    expect(second.order_number.endsWith('-002')).toBe(true);
  });

  it('order GoFood 50.000 dengan komisi 20% -> commission_amount 10000; dine_in -> 0', async () => {
    await bukaKasir();

    const gofood = await pesan([baris('paket-nasi', 2)], { channel: 'gofood', paymentMethod: 'ojol' });
    const dineIn = await pesan([baris('paket-nasi', 2)]);

    expect(gofood.total_revenue).toBe(50000);
    expect(gofood.commission_amount).toBe(10000);
    expect(gofood.items[0].unit_price).toBe(25000);
    expect(dineIn.total_revenue).toBe(30000);
    expect(dineIn.commission_amount).toBe(0);
  });

  it('varian menambah harga dan HPP; varian/sambal berbeda menjadi item terpisah; baris kembar digabung', async () => {
    await bukaKasir();

    const order = await pesan([
      baris('ayam-krispi', 1, { variantName: 'Dada', sambalOption: 'Sambal Bawang' }),
      baris('ayam-krispi', 2, { variantName: 'Sayap', sambalOption: 'Original', note: ' tanpa lalapan ' }),
      baris('ayam-krispi', 1, { variantName: 'Dada', sambalOption: 'Sambal Bawang' }),
    ]);

    expect(order.items).toHaveLength(2);
    expect(order.items[0]).toMatchObject({
      cart_key: 'ayam-krispi__Dada__Sambal Bawang__',
      variant_name: 'Dada',
      sambal_option: 'Sambal Bawang',
      qty: 2,
      unit_price: 12000,
      unit_hpp: 7000,
      subtotal_revenue: 24000,
    });
    expect(order.items[1]).toMatchObject({ variant_name: 'Sayap', note: 'tanpa lalapan', qty: 2, unit_price: 10000 });
    expect(order.total_revenue).toBe(44000);
    expect(order.total_hpp).toBe(26000);
    expect(await stokSekarang('ayam')).toBe(46);
    expect(await db.stock_movements.count()).toBe(1);
  });

  it('menu tanpa link stok tidak mengubah stok dan tidak membuat movement', async () => {
    await bukaKasir();
    await pesan([baris('es-teh', 3)]);

    expect(await stokSekarang('ayam')).toBe(50);
    expect(await db.stock_movements.count()).toBe(0);
  });

  it('tunai: menyimpan uang diterima dan kembalian; uang kurang ditolak', async () => {
    await bukaKasir();

    const order = await pesan([baris('paket-nasi', 2)], { paymentMethod: 'cash', cashReceived: 50000 });
    expect(order).toMatchObject({ payment_method: 'cash', cash_received: 50000, change_amount: 20000 });

    await expect(
      pesan([baris('paket-nasi', 2)], { paymentMethod: 'cash', cashReceived: 29999 }),
    ).rejects.toMatchObject({ code: 'UANG_KURANG' });
    await expect(pesan([baris('paket-nasi', 2)], { paymentMethod: 'cash' })).rejects.toMatchObject({
      code: 'UANG_KURANG',
    });
    expect(await db.orders.count()).toBe(1);
    expect(await stokSekarang('ayam')).toBe(48);
  });

  it('non-tunai: cash_received dan change_amount 0 walau cashReceived dikirim', async () => {
    await bukaKasir();
    const order = await pesan([baris('es-teh', 1)], { paymentMethod: 'qris', cashReceived: 100000 });

    expect(order).toMatchObject({ cash_received: 0, change_amount: 0 });
  });

  it('stok tidak cukup -> STOK_TIDAK_CUKUP dan tidak ada yang tersimpan (termasuk stok lain di order yang sama)', async () => {
    await bukaKasir();
    await db.stock_items.update('box', { current_qty: 1 });
    await db.sync_queue.clear();

    await expect(pesan([baris('paket-nasi', 2)])).rejects.toMatchObject({ code: 'STOK_TIDAK_CUKUP' });

    expect(await db.orders.count()).toBe(0);
    expect(await stokSekarang('ayam')).toBe(50);
    expect(await stokSekarang('box')).toBe(1);
    expect(await db.stock_movements.count()).toBe(0);
    expect(await db.sync_queue.count()).toBe(0);
  });

  it('boleh menjual sampai stok tepat 0, dan stok nonaktif dianggap habis', async () => {
    await bukaKasir();
    await db.stock_items.update('box', { current_qty: 2 });
    await pesan([baris('paket-nasi', 2)]);
    expect(await stokSekarang('box')).toBe(0);

    await db.stock_items.update('ayam', { is_active: false });
    await expect(
      pesan([baris('ayam-krispi', 1, { variantName: 'Sayap', sambalOption: 'Original' })]),
    ).rejects.toMatchObject({ code: 'STOK_TIDAK_CUKUP' });
  });

  it('menolak menu nonaktif, menu toko lain, dan menu yang tidak ada', async () => {
    await bukaKasir();
    await db.menu_items.update('es-teh', { is_available: false });
    await db.menu_items.add(menu({ id: 'menu-toko-lain', store_id: 'toko-lain', name: 'X', price_direct: 1, price_ojol: 1, hpp: 1 }));

    for (const id of ['es-teh', 'menu-toko-lain', 'tidak-ada']) {
      await expect(pesan([baris(id, 1)])).rejects.toMatchObject({ code: 'MENU_TIDAK_TERSEDIA' });
    }
    expect(await db.orders.count()).toBe(0);
  });

  it('menolak varian atau sambal yang tidak dipilih atau tidak dikenal', async () => {
    await bukaKasir();

    const pilihanSalah: Partial<OrderLineInput>[] = [
      { variantName: null, sambalOption: 'Original' },
      { variantName: 'Ceker', sambalOption: 'Original' },
      { variantName: 'Dada', sambalOption: null },
      { variantName: 'Dada', sambalOption: 'Sambal Matah' },
    ];
    for (const pilihan of pilihanSalah) {
      await expect(pesan([baris('ayam-krispi', 1, pilihan)])).rejects.toMatchObject({ code: 'PILIHAN_TIDAK_VALID' });
    }
    await expect(pesan([baris('es-teh', 1, { variantName: 'Dada' })])).rejects.toMatchObject({
      code: 'PILIHAN_TIDAK_VALID',
    });
  });

  it('menolak keranjang kosong dan jumlah 0, negatif, atau pecahan', async () => {
    await bukaKasir();

    await expect(pesan([])).rejects.toMatchObject({ code: 'KERANJANG_KOSONG' });
    for (const qty of [0, -1, 1.5]) {
      await expect(pesan([baris('es-teh', qty)])).rejects.toMatchObject({ code: 'JUMLAH_TIDAK_VALID' });
    }
    expect(await db.orders.count()).toBe(0);
  });

  it('penjualan tunai masuk ke Uang Tunai Seharusnya saat tutup kasir', async () => {
    const shift = await bukaKasir(200000);
    await pesan([baris('paket-nasi', 2)], { paymentMethod: 'cash', cashReceived: 50000 });
    await pesan([baris('es-teh', 1)], { paymentMethod: 'qris' });

    const closed = await closeShift({ shiftId: shift.id, closingCashActual: 230000 });
    expect(closed.closing_cash_expected).toBe(230000);
    expect(closed.cash_diff).toBe(0);
  });
});

describe('stok bahan (adjustStock & saveStockItem)', () => {
  const NOW = '2026-12-04T03:00:00.000Z';
  const ayam: StockItem = {
    id: 'ayam',
    store_id: STORE_ID,
    name: 'Potongan Ayam',
    unit: 'potong',
    current_qty: 20,
    min_alert_qty: 10,
    is_active: true,
    updated_at: NOW,
  };

  beforeEach(async () => {
    await db.stock_items.add(ayam);
  });

  it('restock +50 -> current_qty naik 50 dan ada 1 movement restock', async () => {
    const updated = await adjustStock({ stockItemId: 'ayam', reason: 'restock', addQty: 50, note: ' Belanja pagi ' });

    expect(updated.current_qty).toBe(70);
    expect((await db.stock_items.get('ayam'))?.current_qty).toBe(70);
    const movements = await db.stock_movements.toArray();
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({ stock_item_id: 'ayam', delta_qty: 50, reason: 'restock', note: 'Belanja pagi' });
    expect(await queueRows('stock_items', 'ayam')).toHaveLength(1);
    expect(await queueRows('stock_movements', movements[0].id)).toHaveLength(1);
  });

  it('restock menerima pecahan (2,5 kg) dan menolak 0, negatif, atau bukan angka', async () => {
    expect((await adjustStock({ stockItemId: 'ayam', reason: 'restock', addQty: 2.5 })).current_qty).toBe(22.5);
    for (const addQty of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, 0.0001]) {
      await expect(adjustStock({ stockItemId: 'ayam', reason: 'restock', addQty })).rejects.toMatchObject({
        code: 'JUMLAH_TIDAK_VALID',
      });
    }
    expect(await db.stock_movements.count()).toBe(1);
  });

  it('penyesuaian menambah atau mengurangi stok sesuai angka yang diinput', async () => {
    const turun = await adjustStock({ stockItemId: 'ayam', reason: 'adjustment', deltaQty: -3, note: 'Hitung ulang' });
    expect(turun.current_qty).toBe(17);
    const naik = await adjustStock({ stockItemId: 'ayam', reason: 'adjustment', deltaQty: 1.5 });
    expect(naik.current_qty).toBe(18.5);

    const movements = await db.stock_movements.orderBy('created_at').toArray();
    expect(movements.map((m) => [m.reason, m.delta_qty]).sort()).toEqual([
      ['adjustment', -3],
      ['adjustment', 1.5],
    ]);
  });

  it('penyesuaian 0 tidak mencatat apa pun; pengurangan melebihi stok dan angka tidak valid ditolak', async () => {
    await adjustStock({ stockItemId: 'ayam', reason: 'adjustment', deltaQty: 0 });
    expect(await db.stock_movements.count()).toBe(0);
    expect(await db.sync_queue.count()).toBe(0);

    await expect(
      adjustStock({ stockItemId: 'ayam', reason: 'adjustment', deltaQty: -20.5 }),
    ).rejects.toMatchObject({ code: 'STOK_TIDAK_CUKUP' });
    await expect(
      adjustStock({ stockItemId: 'ayam', reason: 'adjustment', deltaQty: Number.NaN }),
    ).rejects.toMatchObject({ code: 'JUMLAH_TIDAK_VALID' });
    await expect(adjustStock({ stockItemId: 'tidak-ada', reason: 'restock', addQty: 1 })).rejects.toMatchObject({
      code: 'STOK_TIDAK_DITEMUKAN',
    });
  });

  it('kategori bahan tersimpan di antrean dan tidak mengubah jumlah stok atau mutasi', async () => {
    const base = { storeId: STORE_ID, name: 'Box Besar', unit: 'pcs', minAlertQty: 3 };
    const created = await saveStockItem({ ...base, categoryName: '  Kemasan   Kertas ', initialQty: 15 });
    expect(created.category_name).toBe('Kemasan Kertas');
    const edit = { ...base, stockItemId: created.id };
    expect((await saveStockItem(edit)).category_name).toBe('Kemasan Kertas');
    await saveStockItem({ ...edit, categoryName: 'Kemasan' });
    expect((await db.stock_items.get(created.id))?.current_qty).toBe(15);
    expect((await queueRows('stock_items', created.id))[0].payload.category_name).toBe('Kemasan');
    expect(await db.stock_movements.count()).toBe(1);
    expect((await saveStockItem({ ...edit, categoryName: ' ' })).category_name).toBeNull();
    await expect(saveStockItem({ ...edit, categoryName: 'x'.repeat(41) })).rejects.toMatchObject({ code: 'INVALID_STOCK_CATEGORY' });
    expect((await db.stock_items.get(created.id))?.category_name).toBeNull();
  });

  it('saveStockItem: bahan baru dengan stok awal mencatat movement "Stok awal"', async () => {
    const tepung = await saveStockItem({ storeId: STORE_ID, name: ' Tepung Bumbu ', unit: 'kg', minAlertQty: 2, initialQty: 7.5 });

    expect(tepung).toMatchObject({ name: 'Tepung Bumbu', unit: 'kg', current_qty: 7.5, min_alert_qty: 2, is_active: true });
    const movements = await db.stock_movements.where('stock_item_id').equals(tepung.id).toArray();
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({ delta_qty: 7.5, reason: 'restock', note: 'Stok awal' });

    const kosong = await saveStockItem({ storeId: STORE_ID, name: 'Kecap', unit: 'pcs', minAlertQty: 1 });
    expect(kosong.current_qty).toBe(0);
    expect(await db.stock_movements.where('stock_item_id').equals(kosong.id).count()).toBe(0);
  });

  it('saveStockItem: mengubah nama/satuan/batas/aktif tidak mengubah jumlah stok', async () => {
    const updated = await saveStockItem({
      storeId: STORE_ID,
      stockItemId: 'ayam',
      name: 'Ayam Potong Segar',
      unit: 'ekor',
      minAlertQty: 5,
      initialQty: 999,
      isActive: false,
    });

    expect(updated).toMatchObject({ name: 'Ayam Potong Segar', unit: 'ekor', min_alert_qty: 5, is_active: false, current_qty: 20 });
    expect(await db.stock_movements.count()).toBe(0);
  });

  it('saveStockItem: menolak nama/satuan kosong, batas negatif, dan bahan toko lain', async () => {
    const dasar = { storeId: STORE_ID, name: 'Minyak', unit: 'liter', minAlertQty: 1 };
    await expect(saveStockItem({ ...dasar, name: '  ' })).rejects.toMatchObject({ code: 'NAMA_KOSONG' });
    await expect(saveStockItem({ ...dasar, unit: '' })).rejects.toMatchObject({ code: 'NAMA_KOSONG' });
    await expect(saveStockItem({ ...dasar, minAlertQty: -1 })).rejects.toMatchObject({ code: 'JUMLAH_TIDAK_VALID' });
    await expect(saveStockItem({ ...dasar, storeId: 'toko-lain', stockItemId: 'ayam' })).rejects.toMatchObject({
      code: 'STOK_TIDAK_DITEMUKAN',
    });
  });
});

describe('produksi stok jadi (saveStockItem & produceStockItem)', () => {
  const NOW = '2026-12-04T03:00:00.000Z';

  async function siapkanProduksi() {
    await db.stock_items.bulkAdd([
      {
        id: 'ayam-mentah',
        store_id: STORE_ID,
        name: 'Ayam Mentah',
        unit: 'potong',
        current_qty: 20,
        min_alert_qty: 2,
        stock_type: 'raw',
        production_inputs: [],
        is_active: true,
        updated_at: NOW,
      },
      {
        id: 'ayam-goreng',
        store_id: STORE_ID,
        name: 'Ayam Goreng',
        unit: 'potong',
        current_qty: 5,
        min_alert_qty: 2,
        stock_type: 'finished',
        production_inputs: [{ stock_item_id: 'ayam-mentah', qty: 1 }],
        is_active: true,
        updated_at: NOW,
      },
      {
        id: 'ayam-goreng-kosong',
        store_id: STORE_ID,
        name: 'Ayam Goreng Tanpa Resep',
        unit: 'potong',
        current_qty: 0,
        min_alert_qty: 2,
        stock_type: 'finished',
        production_inputs: [],
        is_active: true,
        updated_at: NOW,
      },
      {
        id: 'box',
        store_id: STORE_ID,
        name: 'Box Nasi',
        unit: 'pcs',
        current_qty: 10,
        min_alert_qty: 2,
        stock_type: 'raw',
        production_inputs: [],
        is_packaging: true,
        is_active: true,
        updated_at: NOW,
      },
    ]);
  }

  beforeEach(siapkanProduksi);

  it('saveStockItem menyimpan tipe jadi dan resep produksi, serta menolak resep tidak valid', async () => {
    const goreng = await saveStockItem({
      storeId: STORE_ID,
      name: 'Ayam Goreng Baru',
      unit: 'potong',
      minAlertQty: 1,
      stockType: 'finished',
      productionInputs: [{ stock_item_id: 'ayam-mentah', qty: 1 }],
      initialQty: 3,
    });
    expect(goreng).toMatchObject({
      stock_type: 'finished',
      production_inputs: [{ stock_item_id: 'ayam-mentah', qty: 1 }],
    });

    const dasar = { storeId: STORE_ID, name: 'Produk Lain', unit: 'pcs', minAlertQty: 1, stockType: 'finished' as const };
    const resepSalah = [
      [{ stock_item_id: 'ayam-mentah', qty: 0 }],
      [{ stock_item_id: 'ayam-mentah', qty: 1 }, { stock_item_id: 'ayam-mentah', qty: 2 }],
      [{ stock_item_id: 'box', qty: 1 }],
      [{ stock_item_id: 'ayam-goreng', qty: 1 }],
      [{ stock_item_id: 'tidak-ada', qty: 1 }],
    ];
    for (const productionInputs of resepSalah) {
      await expect(saveStockItem({ ...dasar, productionInputs })).rejects.toMatchObject({
        code: 'RESEP_PRODUKSI_TIDAK_VALID',
      });
    }
    await expect(
      saveStockItem({
        storeId: STORE_ID,
        stockItemId: 'ayam-goreng',
        name: 'Ayam Goreng',
        unit: 'potong',
        minAlertQty: 2,
        stockType: 'finished',
        productionInputs: [{ stock_item_id: 'ayam-goreng', qty: 1 }],
      }),
    ).rejects.toMatchObject({ code: 'RESEP_PRODUKSI_TIDAK_VALID' });

    const jadiMentah = await saveStockItem({
      storeId: STORE_ID,
      stockItemId: goreng.id,
      name: goreng.name,
      unit: goreng.unit,
      minAlertQty: goreng.min_alert_qty,
      stockType: 'raw',
    });
    expect(jadiMentah.stock_type).toBe('raw');
    expect(jadiMentah.production_inputs).toEqual([]);

    const jadiKemasan = await saveStockItem({
      storeId: STORE_ID,
      stockItemId: 'ayam-goreng',
      name: 'Ayam Goreng',
      unit: 'potong',
      minAlertQty: 2,
      stockType: 'finished',
      isPackaging: true,
    });
    expect(jadiKemasan.stock_type).toBe('raw');
    expect(jadiKemasan.production_inputs).toEqual([]);
  });

  it('produceStockItem menambah stok jadi, mengurangi bahan mentah, mencatat mutasi produksi, dan sync', async () => {
    const updated = await produceStockItem({ stockItemId: 'ayam-goreng', qty: 10, note: ' Batch pagi ' });

    expect(updated.current_qty).toBe(15);
    expect((await db.stock_items.get('ayam-mentah'))?.current_qty).toBe(10);
    const movements = await db.stock_movements.toArray();
    expect(movements).toHaveLength(2);
    const hasil = movements.find((movement) => movement.stock_item_id === 'ayam-goreng')!;
    const terpakai = movements.find((movement) => movement.stock_item_id === 'ayam-mentah')!;
    expect(hasil).toMatchObject({ delta_qty: 10, reason: 'production', note: 'Batch pagi' });
    expect(terpakai).toMatchObject({ delta_qty: -10, reason: 'production', note: 'Batch pagi' });
    expect(await queueRows('stock_items', 'ayam-goreng')).toHaveLength(1);
    expect(await queueRows('stock_items', 'ayam-mentah')).toHaveLength(1);
    expect(await queueRows('stock_movements', hasil.id)).toHaveLength(1);
    expect(await queueRows('stock_movements', terpakai.id)).toHaveLength(1);
  });

  it('produceStockItem memakai catatan default berisi nama bahan jadi', async () => {
    await produceStockItem({ stockItemId: 'ayam-goreng', qty: 2 });

    const movements = await db.stock_movements.toArray();
    expect(movements).toHaveLength(2);
    expect(movements.every((movement) => movement.note === 'Produksi Ayam Goreng')).toBe(true);
  });

  it('produceStockItem menolak stok mentah kurang dan jumlah tidak valid tanpa mengubah data', async () => {
    await expect(produceStockItem({ stockItemId: 'ayam-goreng', qty: 30 })).rejects.toMatchObject({
      code: 'STOK_TIDAK_CUKUP',
    });
    for (const qty of [0, -2, Number.NaN, Number.POSITIVE_INFINITY, 0.0001]) {
      await expect(produceStockItem({ stockItemId: 'ayam-goreng', qty })).rejects.toMatchObject({
        code: 'JUMLAH_TIDAK_VALID',
      });
    }
    expect((await db.stock_items.get('ayam-goreng'))?.current_qty).toBe(5);
    expect((await db.stock_items.get('ayam-mentah'))?.current_qty).toBe(20);
    expect(await db.stock_movements.count()).toBe(0);
    expect(await db.sync_queue.count()).toBe(0);
  });

  it('produceStockItem menolak bahan mentah, bahan jadi tanpa resep, atau bahan yang tidak ada', async () => {
    for (const stockItemId of ['ayam-mentah', 'ayam-goreng-kosong', 'tidak-ada']) {
      await expect(produceStockItem({ stockItemId, qty: 1 })).rejects.toMatchObject({
        code: 'PRODUKSI_TIDAK_DIDUKUNG',
      });
    }
    expect(await db.stock_movements.count()).toBe(0);
  });

  it('deleteStockItem melepas bahan mentah terhapus dari resep produksi bahan jadi lain', async () => {
    await deleteStockItem({ storeId: STORE_ID, stockItemId: 'ayam-mentah' });

    const goreng = await db.stock_items.get('ayam-goreng');
    expect(goreng?.production_inputs).toEqual([]);
    const queue = await queueRows('stock_items', 'ayam-goreng');
    expect(queue).toHaveLength(1);
    expect(queue[0].payload.production_inputs).toEqual([]);
  });

  it('mengubah bahan yang sudah ada menjadi siap jual memakai stok yang sama dan melepasnya dari resep produksi bahan lain', async () => {
    await saveStockItem({
      storeId: STORE_ID,
      stockItemId: 'ayam-mentah',
      name: 'Ayam Mentah',
      unit: 'potong',
      minAlertQty: 2,
      stockType: 'finished',
    });

    expect(await db.stock_items.get('ayam-mentah')).toMatchObject({ stock_type: 'finished', current_qty: 20 });
    expect((await db.stock_items.get('ayam-goreng'))?.production_inputs).toEqual([]);
    expect(await queueRows('stock_items', 'ayam-goreng')).toHaveLength(1);
  });

  it('mengubah bahan mentah menjadi kemasan melepasnya dari resep produksi bahan lain', async () => {
    await saveStockItem({
      storeId: STORE_ID,
      stockItemId: 'ayam-mentah',
      name: 'Ayam Mentah',
      unit: 'potong',
      minAlertQty: 2,
      isPackaging: true,
    });

    expect((await db.stock_items.get('ayam-mentah'))?.is_packaging).toBe(true);
    expect((await db.stock_items.get('ayam-goreng'))?.production_inputs).toEqual([]);
    expect(await queueRows('stock_items', 'ayam-goreng')).toHaveLength(1);
  });

  it('bahan mentah nonaktif tetap tersimpan di resep tetapi tidak bisa diproduksi', async () => {
    await saveStockItem({
      storeId: STORE_ID,
      stockItemId: 'ayam-mentah',
      name: 'Ayam Mentah',
      unit: 'potong',
      minAlertQty: 2,
      isActive: false,
    });
    expect((await db.stock_items.get('ayam-goreng'))?.production_inputs).toHaveLength(1);

    const edited = await saveStockItem({
      storeId: STORE_ID,
      stockItemId: 'ayam-goreng',
      name: 'Ayam Goreng Renyah',
      unit: 'potong',
      minAlertQty: 2,
      stockType: 'finished',
    });
    expect(edited.production_inputs).toHaveLength(1);
    await expect(produceStockItem({ stockItemId: 'ayam-goreng', qty: 1 })).rejects.toMatchObject({
      code: 'RESEP_PRODUKSI_TIDAK_VALID',
    });
  });
});

describe('kategori & menu (saveCategory & saveMenu)', () => {
  const NOW = '2026-12-04T03:00:00.000Z';

  async function siapkan() {
    const kategori = await saveCategory({ storeId: STORE_ID, name: 'Ayam Satuan' });
    await db.stock_items.bulkAdd(
      ['ayam', 'box'].map((id) => ({
        id,
        store_id: STORE_ID,
        name: id,
        unit: 'pcs',
        current_qty: 5,
        min_alert_qty: 1,
        is_active: true,
        updated_at: NOW,
      })),
    );
    const input: SaveMenuInput = {
      storeId: STORE_ID,
      categoryId: kategori.id,
      name: ' Paket Hemat ',
      priceDirect: 18000,
      priceOjol: 22000,
      hpp: 10000,
      variants: [
        { name: ' Dada ', price_delta: 2000, hpp_delta: 1000 },
        { name: 'Sayap', price_delta: -1000, hpp_delta: 0 },
      ],
      sambalOptions: [' Original ', 'Pedas'],
      stockLinks: [
        { stock_item_id: 'ayam', qty: 1 },
        { stock_item_id: 'box', qty: 1 },
      ],
      isAvailable: true,
    };
    return { kategori, input };
  }

  it('saveCategory: kategori baru ditaruh di urutan terakhir; bisa diganti nama dan dinonaktifkan', async () => {
    const pertama = await saveCategory({ storeId: STORE_ID, name: ' Ayam Satuan ' });
    const kedua = await saveCategory({ storeId: STORE_ID, name: 'Minuman' });
    expect([pertama.name, pertama.sort_order, kedua.sort_order]).toEqual(['Ayam Satuan', 1, 2]);

    const diubah = await saveCategory({ storeId: STORE_ID, categoryId: pertama.id, name: 'Ayam', isActive: false });
    expect(diubah).toMatchObject({ id: pertama.id, name: 'Ayam', is_active: false, sort_order: 1 });
    expect(await db.categories.count()).toBe(2);

    await expect(saveCategory({ storeId: STORE_ID, name: ' ' })).rejects.toMatchObject({ code: 'NAMA_KOSONG' });
    await expect(saveCategory({ storeId: 'toko-lain', categoryId: pertama.id, name: 'X' })).rejects.toMatchObject({
      code: 'KATEGORI_TIDAK_DITEMUKAN',
    });
  });

  it('saveMenu: menu baru dengan 2 bahan stok tersimpan rapi dan masuk antrean sync', async () => {
    const { kategori, input } = await siapkan();
    const menu = await saveMenu(input);

    expect(menu).toMatchObject({
      store_id: STORE_ID,
      category_id: kategori.id,
      name: 'Paket Hemat',
      price_direct: 18000,
      price_ojol: 22000,
      hpp: 10000,
      sambal_options: ['Original', 'Pedas'],
      stock_links: input.stockLinks,
      is_available: true,
    });
    expect(menu.variants.map((variant) => variant.name)).toEqual(['Dada', 'Sayap']);
    expect(await db.menu_items.get(menu.id)).toEqual(menu);
    expect(await queueRows('menu_items', menu.id)).toHaveLength(1);
  });

  it('saveMenu: mengubah menu memakai id yang sama; menu toko lain atau yang tidak ada ditolak', async () => {
    const { input } = await siapkan();
    const menu = await saveMenu(input);

    const diubah = await saveMenu({ ...input, menuId: menu.id, priceDirect: 20000, isAvailable: false, stockLinks: [] });
    expect(diubah).toMatchObject({ id: menu.id, price_direct: 20000, is_available: false, stock_links: [] });
    expect(await db.menu_items.count()).toBe(1);

    await expect(saveMenu({ ...input, menuId: 'tidak-ada' })).rejects.toMatchObject({ code: 'MENU_TIDAK_DITEMUKAN' });
  });

  it('saveMenu: menolak nama kosong, harga pecahan/negatif, dan varian yang membuat harga minus', async () => {
    const { input } = await siapkan();

    await expect(saveMenu({ ...input, name: ' ' })).rejects.toMatchObject({ code: 'NAMA_KOSONG' });
    await expect(saveMenu({ ...input, priceDirect: 1000.5 })).rejects.toMatchObject({ code: 'NOMINAL_TIDAK_VALID' });
    await expect(saveMenu({ ...input, hpp: -1 })).rejects.toMatchObject({ code: 'NOMINAL_TIDAK_VALID' });
    await expect(
      saveMenu({ ...input, variants: [{ name: 'Mini', price_delta: -19000, hpp_delta: 0 }] }),
    ).rejects.toMatchObject({ code: 'NOMINAL_TIDAK_VALID' });
    await expect(
      saveMenu({ ...input, variants: [{ name: 'Mini', price_delta: 500.5, hpp_delta: 0 }] }),
    ).rejects.toMatchObject({ code: 'NOMINAL_TIDAK_VALID' });
  });

  it('saveMenu: menolak pilihan kosong atau kembar, bahan stok kembar/nol/tidak dikenal, dan kategori tidak dikenal', async () => {
    const { input } = await siapkan();
    const dada = { name: 'Dada', price_delta: 0, hpp_delta: 0 };

    await expect(saveMenu({ ...input, variants: [dada, { ...dada, name: ' dada ' }] })).rejects.toMatchObject({
      code: 'PILIHAN_TIDAK_VALID',
    });
    await expect(saveMenu({ ...input, variants: [{ ...dada, name: '  ' }] })).rejects.toMatchObject({
      code: 'PILIHAN_TIDAK_VALID',
    });
    await expect(saveMenu({ ...input, sambalOptions: ['Pedas', 'pedas'] })).rejects.toMatchObject({
      code: 'PILIHAN_TIDAK_VALID',
    });
    await expect(saveMenu({ ...input, stockLinks: [{ stock_item_id: 'ayam', qty: 0 }] })).rejects.toMatchObject({
      code: 'JUMLAH_TIDAK_VALID',
    });
    await expect(
      saveMenu({ ...input, stockLinks: [{ stock_item_id: 'ayam', qty: 1 }, { stock_item_id: 'ayam', qty: 2 }] }),
    ).rejects.toMatchObject({ code: 'JUMLAH_TIDAK_VALID' });
    await expect(saveMenu({ ...input, stockLinks: [{ stock_item_id: 'tidak-ada', qty: 1 }] })).rejects.toMatchObject({
      code: 'STOK_TIDAK_DITEMUKAN',
    });
    await expect(saveMenu({ ...input, categoryId: 'tidak-ada' })).rejects.toMatchObject({
      code: 'KATEGORI_TIDAK_DITEMUKAN',
    });
    expect(await db.menu_items.count()).toBe(0);
  });

  it('deleteMenu: soft-delete, nonaktif, antre sync, idempoten, dan menolak menu tidak dikenal/toko lain', async () => {
    const { input } = await siapkan();
    const menu = await saveMenu(input);

    const deleted = await deleteMenu({ storeId: STORE_ID, menuId: menu.id });
    expect(deleted).toMatchObject({ id: menu.id, is_deleted: true, is_available: false });
    expect((await db.menu_items.get(menu.id))?.is_deleted).toBe(true);
    const queue = await queueRows('menu_items', menu.id);
    expect(queue).toHaveLength(1);
    expect(queue[0].payload).toMatchObject({ is_deleted: true, is_available: false });

    const again = await deleteMenu({ storeId: STORE_ID, menuId: menu.id });
    expect(again).toEqual(deleted);
    expect(await queueRows('menu_items', menu.id)).toHaveLength(1);

    await expect(deleteMenu({ storeId: 'toko-lain', menuId: menu.id })).rejects.toMatchObject({
      code: 'MENU_TIDAK_DITEMUKAN',
    });
    await expect(deleteMenu({ storeId: STORE_ID, menuId: 'tidak-ada' })).rejects.toMatchObject({
      code: 'MENU_TIDAK_DITEMUKAN',
    });
    await expect(saveMenu({ ...input, menuId: menu.id })).rejects.toMatchObject({
      code: 'MENU_TIDAK_DITEMUKAN',
    });
  });

  it('menu yang dihapus tidak bisa dibayar', async () => {
    const { input } = await siapkan();
    await db.stores.add({
      id: STORE_ID,
      owner_user_id: 'local',
      name: 'Toko Uji',
      address: '',
      phone: '',
      qris_image_data: null,
      ojol_commission_percent: { gofood: 0, grabfood: 0, shopeefood: 0 },
      updated_at: NOW,
    });
    const menu = await saveMenu(input);
    await bukaKasir();
    await deleteMenu({ storeId: STORE_ID, menuId: menu.id });

    await expect(
      completeOrder({
        storeId: STORE_ID,
        channel: 'dine_in',
        paymentMethod: 'qris',
        cashierName: 'Budi',
        lines: [{ menuItemId: menu.id, variantName: 'Sayap', sambalOption: 'Pedas', note: '', qty: 1 }],
      }),
    ).rejects.toMatchObject({ code: 'MENU_TIDAK_TERSEDIA' });
    expect(await db.orders.count()).toBe(0);
  });

  it('menu baru dengan 2 bahan stok bisa dijual dan mengurangi kedua stoknya', async () => {
    const { input } = await siapkan();
    await db.stores.add({
      id: STORE_ID,
      owner_user_id: 'local',
      name: 'Toko Uji',
      address: '',
      phone: '',
      qris_image_data: null,
      ojol_commission_percent: { gofood: 0, grabfood: 0, shopeefood: 0 },
      updated_at: NOW,
    });
    const menu = await saveMenu(input);
    await bukaKasir();

    await completeOrder({
      storeId: STORE_ID,
      channel: 'dine_in',
      paymentMethod: 'qris',
      cashierName: 'Budi',
      lines: [{ menuItemId: menu.id, variantName: 'Sayap', sambalOption: 'Pedas', note: '', qty: 2 }],
    });

    expect((await db.stock_items.get('ayam'))?.current_qty).toBe(3);
    expect((await db.stock_items.get('box'))?.current_qty).toBe(3);
  });
});

describe('staf & PIN (saveStaff)', () => {
  async function siapkanStaf() {
    const [ownerHash, cashierHash] = await Promise.all([hashPin('1234'), hashPin('0000')]);
    const base = { store_id: STORE_ID, must_change_pin: true, is_active: true, updated_at: '2026-12-04T03:00:00.000Z' };
    await db.staff_pins.bulkAdd([
      { ...base, id: 'pemilik', name: 'Pemilik', role: 'owner', pin_hash: ownerHash },
      { ...base, id: 'kasir', name: 'Kasir', role: 'cashier', pin_hash: cashierHash },
    ]);
  }

  beforeEach(siapkanStaf);

  it('ganti PIN: hash baru, must_change_pin menjadi false, PIN lama tidak berlaku lagi', async () => {
    const updated = await saveStaff({ storeId: STORE_ID, staffId: 'pemilik', name: 'Pemilik', role: 'owner', pin: '482913' });

    expect(updated.must_change_pin).toBe(false);
    expect(updated.pin_hash.startsWith('pbkdf2$')).toBe(true);
    expect(updated.pin_hash).not.toContain('482913');
    expect(await verifyPin('482913', updated.pin_hash)).toBe(true);
    expect(await verifyPin('1234', updated.pin_hash)).toBe(false);
    expect(await queueRows('staff_pins', 'pemilik')).toHaveLength(1);
  });

  it('mengubah nama tanpa mengisi PIN tidak mengganti PIN dan tidak menghapus tanda PIN bawaan', async () => {
    const before = await db.staff_pins.get('kasir');
    const updated = await saveStaff({ storeId: STORE_ID, staffId: 'kasir', name: ' Budi ', role: 'cashier', pin: '' });

    expect(updated.name).toBe('Budi');
    expect(updated.pin_hash).toBe(before?.pin_hash);
    expect(updated.must_change_pin).toBe(true);
  });

  it('staf baru wajib punya PIN yang benar formatnya', async () => {
    const baru = await saveStaff({ storeId: STORE_ID, name: 'Siti', role: 'cashier', pin: '7391' });
    expect(baru).toMatchObject({ name: 'Siti', role: 'cashier', is_active: true, must_change_pin: false });
    expect(await verifyPin('7391', baru.pin_hash)).toBe(true);

    await expect(saveStaff({ storeId: STORE_ID, name: 'Tono', role: 'cashier' })).rejects.toMatchObject({ code: 'PIN_TIDAK_VALID' });
    for (const pin of ['123', '1234567', '12a4']) {
      await expect(saveStaff({ storeId: STORE_ID, name: 'Tono', role: 'cashier', pin })).rejects.toMatchObject({
        code: 'PIN_TIDAK_VALID',
      });
    }
    await expect(saveStaff({ storeId: STORE_ID, name: ' ', role: 'cashier', pin: '7392' })).rejects.toMatchObject({
      code: 'NAMA_KOSONG',
    });
    expect(await db.staff_pins.count()).toBe(3);
  });

  it('menolak PIN bawaan (1234 dan 0000) sebagai PIN baru', async () => {
    for (const pin of ['1234', '0000']) {
      await expect(
        saveStaff({ storeId: STORE_ID, staffId: 'pemilik', name: 'Pemilik', role: 'owner', pin }),
      ).rejects.toMatchObject({ code: 'PIN_TERLALU_MUDAH' });
    }
    expect((await db.staff_pins.get('pemilik'))?.must_change_pin).toBe(true);
  });

  it('menolak PIN yang sudah dipakai staf aktif lain, tapi boleh memakai PIN staf yang sudah nonaktif', async () => {
    await saveStaff({ storeId: STORE_ID, staffId: 'pemilik', name: 'Pemilik', role: 'owner', pin: '482913' });

    await expect(
      saveStaff({ storeId: STORE_ID, staffId: 'kasir', name: 'Kasir', role: 'cashier', pin: '482913' }),
    ).rejects.toMatchObject({ code: 'PIN_SUDAH_DIPAKAI' });

    const siti = await saveStaff({ storeId: STORE_ID, name: 'Siti', role: 'cashier', pin: '7391' });
    await saveStaff({ storeId: STORE_ID, staffId: siti.id, name: 'Siti', role: 'cashier', isActive: false });
    const tono = await saveStaff({ storeId: STORE_ID, name: 'Tono', role: 'cashier', pin: '7391' });
    expect(tono.is_active).toBe(true);
  });

  it('Pemilik aktif terakhir tidak bisa dinonaktifkan atau dijadikan Kasir', async () => {
    await expect(
      saveStaff({ storeId: STORE_ID, staffId: 'pemilik', name: 'Pemilik', role: 'owner', isActive: false }),
    ).rejects.toMatchObject({ code: 'PEMILIK_TERAKHIR' });
    await expect(
      saveStaff({ storeId: STORE_ID, staffId: 'pemilik', name: 'Pemilik', role: 'cashier' }),
    ).rejects.toMatchObject({ code: 'PEMILIK_TERAKHIR' });
    expect(await db.staff_pins.get('pemilik')).toMatchObject({ role: 'owner', is_active: true });

    // Setelah ada Pemilik kedua, Pemilik pertama boleh dinonaktifkan.
    await saveStaff({ storeId: STORE_ID, name: 'Ibu', role: 'owner', pin: '5566' });
    const nonaktif = await saveStaff({ storeId: STORE_ID, staffId: 'pemilik', name: 'Pemilik', role: 'owner', isActive: false });
    expect(nonaktif.is_active).toBe(false);
  });

  it('kasir boleh dinonaktifkan; staf toko lain tidak bisa diubah', async () => {
    const nonaktif = await saveStaff({ storeId: STORE_ID, staffId: 'kasir', name: 'Kasir', role: 'cashier', isActive: false });
    expect(nonaktif.is_active).toBe(false);

    await expect(
      saveStaff({ storeId: 'toko-lain', staffId: 'kasir', name: 'Kasir', role: 'cashier' }),
    ).rejects.toMatchObject({ code: 'STAF_TIDAK_DITEMUKAN' });
  });
});

describe('profil toko (updateStore)', () => {
  const jpeg = (base64Length: number) => `data:image/jpeg;base64,${'A'.repeat(base64Length)}`;

  beforeEach(async () => {
    await db.stores.add({
      id: STORE_ID,
      owner_user_id: 'local',
      name: 'Toko Uji',
      address: 'Jl. Lama',
      phone: '0811',
      qris_image_data: null,
      ojol_commission_percent: { gofood: 0, grabfood: 0, shopeefood: 0 },
      updated_at: '2026-12-04T03:00:00.000Z',
    });
  });

  it('hanya mengubah field yang dikirim', async () => {
    const updated = await updateStore({ storeId: STORE_ID, name: ' Dkriuk ', phone: ' 08123456789 ' });

    expect(updated).toMatchObject({ name: 'Dkriuk', phone: '08123456789', address: 'Jl. Lama', qris_image_data: null });
    expect(await db.stores.get(STORE_ID)).toEqual(updated);
    expect(await queueRows('stores', STORE_ID)).toHaveLength(1);
  });

  it('komisi ojol 20% dipakai oleh order GoFood berikutnya', async () => {
    await updateStore({ storeId: STORE_ID, ojolCommissionPercent: { gofood: 20, grabfood: 15, shopeefood: 0 } });
    await db.menu_items.add({
      id: 'paket',
      store_id: STORE_ID,
      category_id: 'k',
      name: 'Paket',
      price_direct: 15000,
      price_ojol: 25000,
      hpp: 9000,
      variants: [],
      sambal_options: [],
      stock_links: [],
      is_available: true,
      updated_at: '2026-12-04T03:00:00.000Z',
    });
    await bukaKasir();

    const order = await completeOrder({
      storeId: STORE_ID,
      channel: 'gofood',
      paymentMethod: 'ojol',
      cashierName: 'Budi',
      lines: [{ menuItemId: 'paket', variantName: null, sambalOption: null, note: '', qty: 2 }],
    });
    expect(order.commission_amount).toBe(10000);
  });

  it('menolak persen di luar 0-100 atau pecahan, dan nama kosong', async () => {
    for (const gofood of [-1, 101, 12.5, Number.NaN]) {
      await expect(
        updateStore({ storeId: STORE_ID, ojolCommissionPercent: { gofood, grabfood: 0, shopeefood: 0 } }),
      ).rejects.toMatchObject({ code: 'PERSEN_TIDAK_VALID' });
    }
    await expect(updateStore({ storeId: STORE_ID, name: '  ' })).rejects.toMatchObject({ code: 'NAMA_KOSONG' });
    expect((await db.stores.get(STORE_ID))?.ojol_commission_percent.gofood).toBe(0);
  });

  it('gambar QRIS: hanya DataURL JPEG di bawah batas ukuran; null menghapus gambar', async () => {
    const terpasang = await updateStore({ storeId: STORE_ID, qrisImageData: jpeg(4000) });
    expect(terpasang.qris_image_data).toBe(jpeg(4000));

    for (const data of ['data:image/svg+xml;base64,AAAA', 'data:image/png;base64,AAAA', 'https://contoh.com/qris.jpg', jpeg(200_000)]) {
      await expect(updateStore({ storeId: STORE_ID, qrisImageData: data })).rejects.toMatchObject({
        code: 'GAMBAR_TIDAK_VALID',
      });
    }
    expect((await db.stores.get(STORE_ID))?.qris_image_data).toBe(jpeg(4000));

    expect((await updateStore({ storeId: STORE_ID, qrisImageData: null })).qris_image_data).toBeNull();
  });

  it('toko yang tidak ada ditolak', async () => {
    await expect(updateStore({ storeId: 'tidak-ada', name: 'X' })).rejects.toMatchObject({ code: 'TOKO_TIDAK_DITEMUKAN' });
  });
});

describe('completeOrder: saus lebih', () => {
  const toko: Store = {
    id: STORE_ID,
    owner_user_id: 'local',
    name: 'Dkriuk',
    address: '',
    phone: '',
    qris_image_data: null,
    ojol_commission_percent: { gofood: 0, grabfood: 0, shopeefood: 0 },
    updated_at: '2026-12-04T03:00:00.000Z',
  };
  const esTeh: MenuItem = {
    id: 'es-teh',
    store_id: STORE_ID,
    category_id: 'minuman',
    name: 'Es Teh Manis',
    price_direct: 4000,
    price_ojol: 5000,
    hpp: 1500,
    variants: [],
    sambal_options: [],
    stock_links: [],
    is_available: true,
    updated_at: '2026-12-04T03:00:00.000Z',
  };

  beforeEach(async () => {
    await db.stores.add(toko);
    await db.menu_items.add(esTeh);
    await bukaKasir();
  });

  const pesan = (extraSauce?: boolean) =>
    completeOrder({
      storeId: STORE_ID,
      channel: 'dine_in',
      paymentMethod: 'qris',
      cashierName: 'Budi',
      extraSauce,
      lines: [{ menuItemId: 'es-teh', variantName: null, sambalOption: null, note: '', qty: 1 }],
    });

  it('menyimpan permintaan saus lebih tanpa mengubah total', async () => {
    const order = await pesan(true);

    expect(order.extra_sauce).toBe(true);
    expect(order.total_revenue).toBe(4000);
    expect((await db.orders.get(order.id))?.extra_sauce).toBe(true);
  });

  it('default-nya tanpa saus lebih', async () => {
    const order = await pesan();
    expect(order.extra_sauce).toBe(false);
    expect(order.extra_sauce_used).toBeNull();
  });

  const sambal: StockItem = {
    id: 'sambal',
    store_id: STORE_ID,
    name: 'Sambal (porsi)',
    category_name: 'Bahan Baku',
    unit: 'porsi',
    current_qty: 5,
    min_alert_qty: 1,
    is_active: true,
    updated_at: '2026-12-04T03:00:00.000Z',
  };

  it('bila bahan saus diatur, saus lebih mengurangi stok itu dan dicatat di movement', async () => {
    await db.stock_items.add(sambal);
    await updateStore({ storeId: STORE_ID, extraSauceStock: { stockItemId: 'sambal', qty: 1 } });

    const order = await pesan(true);

    expect(order.extra_sauce).toBe(true);
    expect(order.extra_sauce_used).toEqual({ stock_item_id: 'sambal', qty: 1 });
    expect((await db.stock_items.get('sambal'))?.current_qty).toBe(4);
    const movement = (await db.stock_movements.toArray()).find((row) => row.stock_item_id === 'sambal');
    expect(movement).toMatchObject({ delta_qty: -1, reason: 'sale', note: order.order_number });
  });

  it('menolak checkout bila stok bahan saus tidak cukup', async () => {
    await db.stock_items.add({ ...sambal, current_qty: 0 });
    await updateStore({ storeId: STORE_ID, extraSauceStock: { stockItemId: 'sambal', qty: 1 } });

    await expect(pesan(true)).rejects.toMatchObject({ code: 'STOK_TIDAK_CUKUP' });
    expect(await db.orders.count()).toBe(0);
  });

  it('void mengembalikan stok bahan saus yang terpakai', async () => {
    await db.stock_items.add(sambal);
    await updateStore({ storeId: STORE_ID, extraSauceStock: { stockItemId: 'sambal', qty: 1 } });
    const order = await pesan(true);
    expect((await db.stock_items.get('sambal'))?.current_qty).toBe(4);

    await voidOrder(order.id, 'Salah input');

    expect((await db.stock_items.get('sambal'))?.current_qty).toBe(5);
  });

  it('updateStore menolak bahan saus yang tidak ada, nonaktif, kemasan, atau jumlah tidak valid', async () => {
    await db.stock_items.bulkAdd([
      sambal,
      { ...sambal, id: 'saus-mati', is_active: false },
      { ...sambal, id: 'box-saus', is_packaging: true },
      { ...sambal, id: 'ayam-potong', name: 'Potongan Ayam' },
      { ...sambal, id: 'saus-tomat', name: 'Saus Tomat' },
    ]);

    await expect(
      updateStore({ storeId: STORE_ID, extraSauceStock: { stockItemId: 'tidak-ada', qty: 1 } }),
    ).rejects.toMatchObject({ code: 'STOK_SAUS_TIDAK_VALID' });
    await expect(
      updateStore({ storeId: STORE_ID, extraSauceStock: { stockItemId: 'saus-mati', qty: 1 } }),
    ).rejects.toMatchObject({ code: 'STOK_SAUS_TIDAK_VALID' });
    await expect(
      updateStore({ storeId: STORE_ID, extraSauceStock: { stockItemId: 'box-saus', qty: 1 } }),
    ).rejects.toMatchObject({ code: 'STOK_SAUS_TIDAK_VALID' });
    await expect(
      updateStore({ storeId: STORE_ID, extraSauceStock: { stockItemId: 'ayam-potong', qty: 1 } }),
    ).rejects.toMatchObject({ code: 'STOK_SAUS_TIDAK_VALID' });
    await expect(
      updateStore({ storeId: STORE_ID, extraSauceStock: { stockItemId: 'sambal', qty: 0 } }),
    ).rejects.toMatchObject({ code: 'STOK_SAUS_TIDAK_VALID' });

    const saved = await updateStore({ storeId: STORE_ID, extraSauceStock: { stockItemId: 'sambal', qty: 0.5 } });
    expect(saved.extra_sauce_stock).toEqual({ stock_item_id: 'sambal', qty: 0.5 });
    const savedTomat = await updateStore({ storeId: STORE_ID, extraSauceStock: { stockItemId: 'saus-tomat', qty: 1 } });
    expect(savedTomat.extra_sauce_stock).toEqual({ stock_item_id: 'saus-tomat', qty: 1 });

    const cleared = await updateStore({ storeId: STORE_ID, extraSauceStock: null });
    expect(cleared.extra_sauce_stock).toBeNull();
  });
});

describe('voidOrder', () => {
  const NOW = '2026-12-04T03:00:00.000Z';
  const linkAyam = { stock_item_id: 'ayam', qty: 1 };
  const linkBox = { stock_item_id: 'box', qty: 1 };

  const pesanPaket = (qty = 1, fields: Partial<Parameters<typeof completeOrder>[0]> = {}) =>
    completeOrder({
      storeId: STORE_ID,
      channel: 'dine_in',
      paymentMethod: 'qris',
      cashierName: 'Budi',
      lines: [{ menuItemId: 'paket-nasi', variantName: null, sambalOption: null, note: '', qty }],
      ...fields,
    });
  const stokSekarang = async (id: string) => (await db.stock_items.get(id))?.current_qty;

  beforeEach(async () => {
    await db.stores.add({
      id: STORE_ID,
      owner_user_id: 'local',
      name: 'Toko Uji',
      address: '',
      phone: '',
      qris_image_data: null,
      ojol_commission_percent: { gofood: 0, grabfood: 0, shopeefood: 0 },
      updated_at: NOW,
    });
    await db.stock_items.bulkAdd(
      ['ayam', 'box', 'sendok'].map((id) => ({
        id,
        store_id: STORE_ID,
        name: id,
        unit: 'pcs',
        current_qty: 50,
        min_alert_qty: 5,
        is_active: true,
        updated_at: NOW,
      })),
    );
    await db.menu_items.add({
      id: 'paket-nasi',
      store_id: STORE_ID,
      category_id: 'kategori-1',
      name: 'Paket Nasi Ayam',
      price_direct: 15000,
      price_ojol: 19000,
      hpp: 9000,
      variants: [],
      sambal_options: [],
      stock_links: [linkAyam, linkBox],
      is_available: true,
      updated_at: NOW,
    });
  });

  it('1 order Paket Nasi lalu void -> status voided, stok ayam dan box kembali, ada movement void_restore', async () => {
    await bukaKasir();
    const order = await pesanPaket(2);
    expect([await stokSekarang('ayam'), await stokSekarang('box')]).toEqual([48, 48]);

    const voided = await voidOrder(order.id, '  Salah input  ');

    expect(voided).toMatchObject({ id: order.id, status: 'voided', void_reason: 'Salah input', total_revenue: 30000 });
    expect(await db.orders.get(order.id)).toEqual(voided);
    expect(await db.orders.count()).toBe(1);
    expect([await stokSekarang('ayam'), await stokSekarang('box')]).toEqual([50, 50]);

    const restores = (await db.stock_movements.toArray()).filter((movement) => movement.reason === 'void_restore');
    expect(restores).toHaveLength(2);
    expect(restores.every((movement) => movement.delta_qty === 2 && movement.note === order.order_number)).toBe(true);
    expect(restores.map((movement) => movement.stock_item_id).sort()).toEqual(['ayam', 'box']);
  });

  it('void kedua kali pada order yang sama ditolak dan stok tidak bertambah lagi', async () => {
    await bukaKasir();
    const order = await pesanPaket();
    await voidOrder(order.id, 'Salah input');

    await expect(voidOrder(order.id, 'Coba lagi')).rejects.toMatchObject({ code: 'PESANAN_SUDAH_DIBATALKAN' });
    expect(await stokSekarang('ayam')).toBe(50);
    expect((await db.orders.get(order.id))?.void_reason).toBe('Salah input');
    expect(await db.stock_movements.count()).toBe(4);
  });

  it('void dengan alasan kosong ditolak dan order tetap completed', async () => {
    await bukaKasir();
    const order = await pesanPaket();

    for (const reason of ['', '   ']) {
      await expect(voidOrder(order.id, reason)).rejects.toMatchObject({ code: 'ALASAN_KOSONG' });
    }
    expect((await db.orders.get(order.id))?.status).toBe('completed');
    expect(await stokSekarang('ayam')).toBe(49);
  });

  it('order yang tidak ada ditolak', async () => {
    await expect(voidOrder('tidak-ada', 'Salah input')).rejects.toMatchObject({ code: 'PESANAN_TIDAK_DITEMUKAN' });
  });

  it('stok dikembalikan memakai stock_links yang tersimpan di order, bukan resep menu saat ini', async () => {
    await bukaKasir();
    const order = await pesanPaket(3);
    // Setelah terjual, resep menu diubah: tidak lagi memakai box, sekarang memakai sendok.
    await db.menu_items.update('paket-nasi', { stock_links: [linkAyam, { stock_item_id: 'sendok', qty: 2 }] });

    await voidOrder(order.id, 'Pembeli batal');

    expect([await stokSekarang('ayam'), await stokSekarang('box'), await stokSekarang('sendok')]).toEqual([50, 50, 50]);
  });

  it('stok yang sudah dinonaktifkan tetap dikembalikan', async () => {
    await bukaKasir();
    const order = await pesanPaket();
    await db.stock_items.update('box', { is_active: false });

    await voidOrder(order.id, 'Pembeli batal');
    expect(await stokSekarang('box')).toBe(50);
  });

  it('antrean sync: order berisi status voided, tiap stok dan movement 1 baris', async () => {
    await bukaKasir();
    const order = await pesanPaket();
    await db.sync_queue.clear();

    await voidOrder(order.id, 'Salah input');

    const queue = await db.sync_queue.toArray();
    expect(queue.map((row) => row.table_name).sort()).toEqual([
      'orders',
      'stock_items',
      'stock_items',
      'stock_movements',
      'stock_movements',
    ]);
    expect(queue.find((row) => row.table_name === 'orders')?.payload).toMatchObject({ status: 'voided', void_reason: 'Salah input' });
  });

  it('order tunai yang dibatalkan tidak lagi masuk Uang Tunai Seharusnya', async () => {
    const shift = await bukaKasir(200000);
    const order = await pesanPaket(2, { paymentMethod: 'cash', cashReceived: 30000 });
    await pesanPaket(1, { paymentMethod: 'cash', cashReceived: 15000 });
    await voidOrder(order.id, 'Pembeli batal, uang dikembalikan');

    const closed = await closeShift({ shiftId: shift.id, closingCashActual: 215000 });
    expect(closed.closing_cash_expected).toBe(215000);
    expect(closed.cash_diff).toBe(0);
  });

  it('order dari shift yang sudah ditutup tetap bisa dibatalkan; catatan shift itu tidak berubah', async () => {
    const shift = await bukaKasir(200000);
    const order = await pesanPaket(1, { paymentMethod: 'cash', cashReceived: 15000 });
    const closed = await closeShift({ shiftId: shift.id, closingCashActual: 215000 });

    const voided = await voidOrder(order.id, 'Komplain pembeli');

    expect(voided.status).toBe('voided');
    expect(await db.shifts.get(shift.id)).toEqual(closed);
    expect(await stokSekarang('ayam')).toBe(50);
  });

  it('nomor order berikutnya tetap melanjutkan urutan setelah ada yang dibatalkan', async () => {
    await bukaKasir();
    const first = await pesanPaket();
    await voidOrder(first.id, 'Salah input');
    const second = await pesanPaket();

    expect(second.order_number).toBe(first.order_number.replace(/001$/, '002'));
  });
});

describe('pilihan kemasan saat checkout', () => {
  const NOW = '2026-12-04T03:00:00.000Z';
  const toko: Store = {
    id: STORE_ID,
    owner_user_id: 'local',
    name: 'Toko Uji',
    address: '',
    phone: '',
    qris_image_data: null,
    ojol_commission_percent: { gofood: 0, grabfood: 0, shopeefood: 0 },
    updated_at: NOW,
  };
  const stok = (id: string, name: string, current_qty: number, is_packaging?: boolean): StockItem => ({
    id,
    store_id: STORE_ID,
    name,
    unit: 'pcs',
    current_qty,
    min_alert_qty: 5,
    is_active: true,
    ...(is_packaging === undefined ? {} : { is_packaging }),
    updated_at: NOW,
  });
  const paketNasi: MenuItem = {
    id: 'paket-nasi',
    store_id: STORE_ID,
    category_id: 'kategori-1',
    name: 'Paket Nasi Ayam',
    price_direct: 15000,
    price_ojol: 15000,
    hpp: 9000,
    variants: [],
    sambal_options: [],
    stock_links: [
      { stock_item_id: 'ayam', qty: 1 },
      { stock_item_id: 'box', qty: 1 },
    ],
    is_available: true,
    updated_at: NOW,
  };
  const barisPaket: OrderLineInput = {
    menuItemId: 'paket-nasi',
    variantName: null,
    sambalOption: null,
    note: '',
    qty: 2,
  };
  const pesan = (packaging?: { stockItemId: string; qty: number }[]) =>
    completeOrder({
      storeId: STORE_ID,
      channel: 'takeaway',
      paymentMethod: 'qris',
      cashierName: 'Budi',
      lines: [barisPaket],
      ...(packaging === undefined ? {} : { packaging }),
    });
  const sisa = async (id: string) => (await db.stock_items.get(id))?.current_qty;

  beforeEach(async () => {
    await db.stores.add(toko);
    await db.stock_items.bulkAdd([
      stok('ayam', 'Potongan Ayam', 50),
      stok('box', 'Box Nasi', 50, true),
      stok('karton', 'Box Besar', 5, true),
    ]);
    await db.menu_items.add(paketNasi);
    await bukaKasir();
  });

  it('kemasan pilihan kasir menggantikan resep: box tidak terpakai, karton terpakai', async () => {
    const order = await pesan([{ stockItemId: 'karton', qty: 1 }]);

    expect(await sisa('ayam')).toBe(48); // bahan baku tetap otomatis
    expect(await sisa('box')).toBe(50); // resep tidak dipakai untuk kemasan
    expect(await sisa('karton')).toBe(4);
    expect(order.packaging_used).toEqual([{ stock_item_id: 'karton', qty: 1 }]);
    expect(order.items[0].stock_links).toEqual([{ stock_item_id: 'ayam', qty: 1 }]);
    expect(await db.stock_movements.where('stock_item_id').equals('box').count()).toBe(0);
  });

  it('tanpa pilihan, kemasan memakai rencana otomatis dari resep', async () => {
    const order = await pesan();

    expect(await sisa('ayam')).toBe(48);
    expect(await sisa('box')).toBe(48);
    expect(order.packaging_used).toEqual([{ stock_item_id: 'box', qty: 2 }]);
  });

  it('stok yang bukan kemasan ditolak', async () => {
    await expect(pesan([{ stockItemId: 'ayam', qty: 1 }])).rejects.toMatchObject({ code: 'KEMASAN_TIDAK_VALID' });
    expect(await sisa('ayam')).toBe(50);
    expect(await db.orders.count()).toBe(0);
  });

  it('kemasan milik toko lain ditolak dan tidak terpakai', async () => {
    await db.stock_items.add({ ...stok('karton-lain', 'Karton Toko Lain', 5, true), store_id: 'toko-lain' });

    await expect(pesan([{ stockItemId: 'karton-lain', qty: 1 }])).rejects.toMatchObject({ code: 'KEMASAN_TIDAK_VALID' });

    expect(await sisa('karton-lain')).toBe(5);
    expect(await db.orders.count()).toBe(0);
    expect(await db.sync_queue.where('record_id').equals('karton-lain').count()).toBe(0);
  });

  it('entri kemasan yang sama digabung menjadi satu pemotongan', async () => {
    const order = await pesan([
      { stockItemId: 'karton', qty: 1 },
      { stockItemId: 'karton', qty: 2 },
    ]);

    expect(await sisa('karton')).toBe(2);
    expect(order.packaging_used).toEqual([{ stock_item_id: 'karton', qty: 3 }]);
  });

  it('kemasan yang dinonaktifkan ditolak', async () => {
    const karton = (await db.stock_items.get('karton'))!;
    await db.stock_items.put({ ...karton, is_active: false });

    await expect(pesan([{ stockItemId: 'karton', qty: 1 }])).rejects.toMatchObject({ code: 'KEMASAN_TIDAK_VALID' });
    expect(await db.orders.count()).toBe(0);
  });

  it('jumlah kemasan negatif atau pecahan ditolak', async () => {
    await expect(pesan([{ stockItemId: 'karton', qty: -1 }])).rejects.toMatchObject({ code: 'KEMASAN_TIDAK_VALID' });
    await expect(pesan([{ stockItemId: 'karton', qty: 1.5 }])).rejects.toMatchObject({ code: 'KEMASAN_TIDAK_VALID' });
    expect(await sisa('karton')).toBe(5);
  });

  it('pilihan kemasan melebihi stok -> STOK_TIDAK_CUKUP, tidak ada yang tersimpan', async () => {
    await expect(pesan([{ stockItemId: 'karton', qty: 6 }])).rejects.toMatchObject({ code: 'STOK_TIDAK_CUKUP' });

    expect(await sisa('ayam')).toBe(50);
    expect(await sisa('karton')).toBe(5);
    expect(await db.orders.count()).toBe(0);
    expect(await db.stock_movements.count()).toBe(0);
  });

  it('void mengembalikan kemasan sesuai pilihan kasir, bukan resep', async () => {
    const order = await pesan([{ stockItemId: 'karton', qty: 1 }]);
    await voidOrder(order.id, 'Salah bungkus');

    expect(await sisa('ayam')).toBe(50);
    expect(await sisa('box')).toBe(50);
    expect(await sisa('karton')).toBe(5);
    const kartonMovement = await db.stock_movements.where('stock_item_id').equals('karton').toArray();
    expect(kartonMovement.map((m) => m.reason).sort()).toEqual(['sale', 'void_restore']);
  });

  it('void order lama tanpa packaging_used tetap mengembalikan semua link resep', async () => {
    const orderLama = makeOrder({
      shift_id: (await getOpenShift(STORE_ID))!.id,
      payment_method: 'qris',
      total_revenue: 30000,
      items: [{
        cart_key: 'lama',
        menu_item_id: paketNasi.id,
        name: paketNasi.name,
        variant_name: null,
        sambal_option: null,
        note: '',
        qty: 2,
        unit_price: 15000,
        unit_hpp: 9000,
        subtotal_revenue: 30000,
        subtotal_hpp: 18000,
        stock_links: [{ stock_item_id: 'ayam', qty: 1 }, { stock_item_id: 'box', qty: 1 }],
      }],
    });
    await db.orders.add(orderLama);
    await db.stock_items.put({ ...(await db.stock_items.get('ayam'))!, current_qty: 48 });
    await db.stock_items.put({ ...(await db.stock_items.get('box'))!, current_qty: 48 });

    await voidOrder(orderLama.id, 'Order lama');

    expect(await sisa('ayam')).toBe(50);
    expect(await sisa('box')).toBe(50);
  });

  it('saveStockItem menyimpan penanda kemasan saat tambah dan saat edit', async () => {
    const dibuat = await saveStockItem({
      storeId: STORE_ID,
      name: 'Plastik Kecil',
      categoryName: 'Kemasan',
      unit: 'pcs',
      minAlertQty: 10,
      initialQty: 20,
      isPackaging: true,
    });
    expect(dibuat.is_packaging).toBe(true);
    expect((await db.stock_items.get(dibuat.id))?.is_packaging).toBe(true);

    const diedit = await saveStockItem({
      storeId: STORE_ID,
      stockItemId: dibuat.id,
      name: 'Kantong Plastik',
      unit: 'pcs',
      minAlertQty: 10,
      isPackaging: false,
    });
    expect(diedit.is_packaging).toBe(false);
  });
});

describe('deleteStockItem', () => {
  const NOW = '2026-12-04T03:00:00.000Z';

  async function siapkan() {
    await db.stores.add({
      id: STORE_ID,
      owner_user_id: 'local',
      name: 'Toko Uji',
      address: '',
      phone: '',
      qris_image_data: null,
      ojol_commission_percent: { gofood: 0, grabfood: 0, shopeefood: 0 },
      updated_at: NOW,
    });
    await db.stock_items.bulkAdd([
      {
        id: 'ayam',
        store_id: STORE_ID,
        name: 'Potongan Ayam',
        unit: 'potong',
        current_qty: 20,
        min_alert_qty: 10,
        is_active: true,
        updated_at: NOW,
      },
      {
        id: 'sambal',
        store_id: STORE_ID,
        name: 'Sambal Bawang',
        unit: 'pcs',
        current_qty: 10,
        min_alert_qty: 2,
        is_active: true,
        updated_at: NOW,
      },
    ]);
    await db.categories.add({ id: 'kat', store_id: STORE_ID, name: 'Utama', sort_order: 1, is_active: true, updated_at: NOW });
    await db.menu_items.add({
      id: 'menu-ayam',
      store_id: STORE_ID,
      category_id: 'kat',
      name: 'Ayam Goreng',
      price_direct: 15000,
      price_ojol: 19000,
      hpp: 9000,
      variants: [],
      sambal_options: [],
      stock_links: [{ stock_item_id: 'ayam', qty: 1 }],
      is_available: true,
      updated_at: NOW,
    });
  }

  beforeEach(siapkan);

  it('menandai is_deleted dan is_active, tanpa mengubah jumlah stok atau membuat mutasi, dan masuk antrean sync', async () => {
    const deleted = await deleteStockItem({ storeId: STORE_ID, stockItemId: 'ayam' });

    expect(deleted).toMatchObject({ id: 'ayam', is_deleted: true, is_active: false, current_qty: 20 });
    expect(await db.stock_items.get('ayam')).toEqual(deleted);
    expect(await db.stock_movements.count()).toBe(0);
    const queue = await queueRows('stock_items', 'ayam');
    expect(queue).toHaveLength(1);
    expect(queue[0].payload).toMatchObject({ is_deleted: true, is_active: false });
  });

  it('memanggil hapus dua kali bersifat idempoten dan tidak menambah antrean sync', async () => {
    const pertama = await deleteStockItem({ storeId: STORE_ID, stockItemId: 'ayam' });
    const kedua = await deleteStockItem({ storeId: STORE_ID, stockItemId: 'ayam' });

    expect(kedua).toEqual(pertama);
    expect(await db.sync_queue.count()).toBe(2); // stock_items + menu_items, tanpa duplikasi
  });

  it('menolak bahan milik toko lain atau yang tidak ada', async () => {
    await expect(deleteStockItem({ storeId: 'toko-lain', stockItemId: 'ayam' })).rejects.toMatchObject({
      code: 'STOK_TIDAK_DITEMUKAN',
    });
    await expect(deleteStockItem({ storeId: STORE_ID, stockItemId: 'tidak-ada' })).rejects.toMatchObject({
      code: 'STOK_TIDAK_DITEMUKAN',
    });
    expect((await db.stock_items.get('ayam'))?.is_deleted).not.toBe(true);
  });

  it('mengosongkan bahan saus lebih di profil toko bila bahan itu dihapus', async () => {
    await updateStore({ storeId: STORE_ID, extraSauceStock: { stockItemId: 'sambal', qty: 1 } });
    expect((await db.stores.get(STORE_ID))?.extra_sauce_stock).toEqual({ stock_item_id: 'sambal', qty: 1 });

    await deleteStockItem({ storeId: STORE_ID, stockItemId: 'sambal' });

    expect((await db.stores.get(STORE_ID))?.extra_sauce_stock).toBeNull();
    const queue = await queueRows('stores', STORE_ID);
    expect(queue).toHaveLength(1);
    expect(queue[0].payload.extra_sauce_stock).toBeNull();
  });

  it('melepas bahan terhapus dari resep menu sehingga kasir tetap bisa checkout', async () => {
    await bukaKasir();
    await deleteStockItem({ storeId: STORE_ID, stockItemId: 'ayam' });

    expect((await db.menu_items.get('menu-ayam'))?.stock_links).toEqual([]);
    const queue = await queueRows('menu_items', 'menu-ayam');
    expect(queue).toHaveLength(1);
    expect(queue[0].payload.stock_links).toEqual([]);

    const order = await completeOrder({
      storeId: STORE_ID,
      channel: 'dine_in',
      paymentMethod: 'qris',
      cashierName: 'Budi',
      lines: [{ menuItemId: 'menu-ayam', variantName: null, sambalOption: null, note: '', qty: 1 }],
    });
    expect(order.items[0].stock_links).toEqual([]);
  });

  it('bahan terhapus ditolak oleh restock, ubah bahan, resep menu, dan bahan saus lebih', async () => {
    await deleteStockItem({ storeId: STORE_ID, stockItemId: 'ayam' });

    await expect(adjustStock({ stockItemId: 'ayam', reason: 'restock', addQty: 5 })).rejects.toMatchObject({
      code: 'STOK_TIDAK_DITEMUKAN',
    });
    await expect(
      saveStockItem({ storeId: STORE_ID, stockItemId: 'ayam', name: 'Ayam', unit: 'potong', minAlertQty: 1 }),
    ).rejects.toMatchObject({ code: 'STOK_TIDAK_DITEMUKAN' });
    await expect(
      saveMenu({
        storeId: STORE_ID,
        categoryId: 'kat',
        name: 'Ayam Goreng',
        priceDirect: 15000,
        priceOjol: 19000,
        hpp: 9000,
        variants: [],
        sambalOptions: [],
        stockLinks: [{ stock_item_id: 'ayam', qty: 1 }],
        isAvailable: true,
      }),
    ).rejects.toMatchObject({ code: 'STOK_TIDAK_DITEMUKAN' });
    await expect(updateStore({ storeId: STORE_ID, extraSauceStock: { stockItemId: 'ayam', qty: 1 } })).rejects.toMatchObject({
      code: 'STOK_SAUS_TIDAK_VALID',
    });
  });

  it('void order lama tetap mengembalikan stok ke bahan yang sudah dihapus', async () => {
    await db.stock_items.put({ ...(await db.stock_items.get('ayam'))!, current_qty: 18 });
    const order = makeOrder({
      shift_id: 'shift-1',
      payment_method: 'qris',
      total_revenue: 15000,
      items: [
        {
          cart_key: 'menu-ayam',
          menu_item_id: 'menu-ayam',
          name: 'Ayam Goreng',
          variant_name: null,
          sambal_option: null,
          note: '',
          qty: 2,
          unit_price: 15000,
          unit_hpp: 9000,
          subtotal_revenue: 30000,
          subtotal_hpp: 18000,
          stock_links: [{ stock_item_id: 'ayam', qty: 1 }],
        },
      ],
    });
    await db.orders.add(order);
    await deleteStockItem({ storeId: STORE_ID, stockItemId: 'ayam' });

    await voidOrder(order.id, 'Salah input');

    expect((await db.stock_items.get('ayam'))?.current_qty).toBe(20);
    const restores = (await db.stock_movements.toArray()).filter((movement) => movement.reason === 'void_restore');
    expect(restores).toHaveLength(1);
    expect(restores[0]).toMatchObject({ stock_item_id: 'ayam', delta_qty: 2 });
  });
});

describe('laporan Telegram otomatis', () => {
  const NOW = '2026-12-04T03:00:00.000Z';

  async function siapkan(aktif = false) {
    await db.stores.add({
      id: STORE_ID,
      owner_user_id: 'local',
      name: 'Toko Uji',
      address: '',
      phone: '',
      qris_image_data: null,
      ojol_commission_percent: { gofood: 20, grabfood: 0, shopeefood: 0 },
      telegram_chat_id: aktif ? '123456789' : null,
      telegram_enabled: aktif,
      updated_at: NOW,
    });
    await db.stock_items.add({
      id: 'ayam',
      store_id: STORE_ID,
      name: 'Potongan Ayam',
      unit: 'potong',
      current_qty: 50,
      min_alert_qty: 10,
      is_active: true,
      updated_at: NOW,
    });
    await db.categories.add({ id: 'kat', store_id: STORE_ID, name: 'Utama', sort_order: 1, is_active: true, updated_at: NOW });
    await db.menu_items.add({
      id: 'paket',
      store_id: STORE_ID,
      category_id: 'kat',
      name: 'Paket Nasi Ayam',
      price_direct: 15000,
      price_ojol: 19000,
      hpp: 9000,
      variants: [],
      sambal_options: [],
      stock_links: [{ stock_item_id: 'ayam', qty: 1 }],
      is_available: true,
      updated_at: NOW,
    });
  }

  function bayar(channel: 'dine_in' | 'gofood' = 'dine_in') {
    return completeOrder({
      storeId: STORE_ID,
      channel,
      paymentMethod: 'qris',
      cashierName: 'Budi',
      lines: [{ menuItemId: 'paket', variantName: null, sambalOption: null, note: '', qty: 2 }],
    });
  }

  it('updateStore menyimpan, memvalidasi, dan bisa menghapus Chat ID Telegram', async () => {
    await siapkan();

    await expect(updateStore({ storeId: STORE_ID, telegramEnabled: true })).rejects.toMatchObject({
      code: 'TELEGRAM_TIDAK_VALID',
    });
    await expect(updateStore({ storeId: STORE_ID, telegramChatId: 'abc' })).rejects.toMatchObject({
      code: 'TELEGRAM_TIDAK_VALID',
    });

    const aktif = await updateStore({ storeId: STORE_ID, telegramChatId: ' 123456789 ', telegramEnabled: true });
    expect(aktif).toMatchObject({ telegram_chat_id: '123456789', telegram_enabled: true });

    const nonaktif = await updateStore({ storeId: STORE_ID, telegramChatId: '', telegramEnabled: false });
    expect(nonaktif).toMatchObject({ telegram_chat_id: null, telegram_enabled: false });
    expect(await queueRows('stores', STORE_ID)).toHaveLength(1);
  });

  it('completeOrder mencatat 1 laporan payment saat Telegram aktif, lengkap dengan kasir dan angka internal', async () => {
    await siapkan(true);
    await bukaKasir();

    const order = await bayar('gofood');

    const antrean = await db.telegram_outbox.toArray();
    expect(antrean).toHaveLength(1);
    expect(antrean[0]).toMatchObject({ store_id: STORE_ID, kind: 'payment', order_id: order.id, attempts: 0 });
    const pesan = antrean[0].messages.join('\n');
    expect(pesan).toContain(order.order_number);
    expect(pesan).toContain('Kasir: Budi');
    expect(pesan).toContain('<b>Total: Rp 38.000</b>');
    expect(pesan).toContain('HPP: Rp 18.000');
    expect(pesan).toContain('Untung Kotor: Rp 20.000');
    expect(pesan).toContain('Komisi Ojol: Rp 7.600');
    expect(pesan).toContain('Laba Bersih: Rp 12.400');
  });

  it('completeOrder tidak mencatat laporan saat Telegram nonaktif', async () => {
    await siapkan();
    await bukaKasir();

    await bayar();

    expect(await db.telegram_outbox.count()).toBe(0);
  });

  it('voidOrder mencatat 1 laporan void berisi alasan; void kedua tidak menambah laporan', async () => {
    await siapkan(true);
    await bukaKasir();
    const order = await bayar();

    const voided = await voidOrder(order.id, '  Pembeli batal  ');

    const antrean = await db.telegram_outbox.toArray();
    expect(antrean).toHaveLength(2); // 1 payment + 1 void
    const laporanVoid = antrean.find((item) => item.kind === 'void')!;
    expect(laporanVoid.order_id).toBe(voided.id);
    expect(laporanVoid.messages.join('\n')).toContain('Alasan: Pembeli batal');
    expect(laporanVoid.messages.join('\n')).toContain('PESANAN DIBATALKAN');

    await expect(voidOrder(order.id, 'Ulang')).rejects.toMatchObject({ code: 'PESANAN_SUDAH_DIBATALKAN' });
    expect(await db.telegram_outbox.count()).toBe(2);
  });
});
