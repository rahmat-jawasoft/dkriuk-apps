import { beforeEach, describe, expect, it } from 'vitest';
import type { MenuItem, Order, StockItem, Store } from '../types/models';
import { addExpense, closeShift, completeOrder, getOpenShift, openShift, type OrderLineInput } from './actions';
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
