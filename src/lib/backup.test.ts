import { beforeEach, describe, expect, it } from 'vitest';
import { addExpense, completeOrder, openShift } from '../db/actions';
import { db } from '../db/dexie';
import { createLocalStore } from '../db/seed';
import {
  BACKUP_TABLES,
  backupFileName,
  exportBackup,
  importBackup,
  parseBackup,
  restoreBackup,
  type BackupFile,
} from './backup';

async function tableCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const name of BACKUP_TABLES) counts[name] = await db.table(name).count();
  return counts;
}

async function clearDatabase(): Promise<void> {
  await db.delete();
  await db.open();
}

/** Toko Mode Lokal berisi data contoh + 1 shift, 1 order, 1 pengeluaran. */
async function buatTokoBerisi() {
  const store = await createLocalStore();
  await openShift({ storeId: store.id, cashierId: 'kasir-1', cashierName: 'Budi', openingCash: 200000 });
  const esTeh = (await db.menu_items.toArray()).find((menu) => menu.name === 'Es Teh Manis')!;
  const paket = (await db.menu_items.toArray()).find((menu) => menu.name === 'Paket Nasi Ayam Geprek')!;
  await completeOrder({
    storeId: store.id,
    channel: 'dine_in',
    paymentMethod: 'cash',
    cashReceived: 50000,
    cashierName: 'Budi',
    lines: [
      { menuItemId: esTeh.id, variantName: null, sambalOption: null, note: '', qty: 1 },
      { menuItemId: paket.id, variantName: null, sambalOption: 'Original', note: '', qty: 1 },
    ],
  });
  await addExpense({ storeId: store.id, category: 'bahan_baku', title: 'Beli ayam', amount: 300000, paidFromDrawer: false, createdBy: 'Budi' });
  return store;
}

const asFile = (content: unknown) => new Blob([typeof content === 'string' ? content : JSON.stringify(content)]);

beforeEach(clearDatabase);

describe('exportBackup', () => {
  it('berisi version 1, exported_at, dan ke-9 tabel bisnis tanpa sync_queue', async () => {
    await buatTokoBerisi();
    const backup = await exportBackup();

    expect(backup.version).toBe(1);
    expect(Number.isNaN(Date.parse(backup.exported_at))).toBe(false);
    expect(Object.keys(backup.tables).sort()).toEqual([...BACKUP_TABLES].sort());
    expect(backup.tables).not.toHaveProperty('sync_queue');
    expect(backup.tables.stores).toHaveLength(1);
    expect(backup.tables.menu_items).toHaveLength(6);
    expect(backup.tables.orders).toHaveLength(1);
    expect(backup.tables.stock_movements).toHaveLength(2);
  });

  it('nama file memakai tanggal lokal', () => {
    expect(backupFileName(new Date('2026-12-03T22:00:00.000Z'))).toBe('cadangan-kiosku-261204.json');
  });
});

describe('importBackup', () => {
  it('ekspor -> kosongkan database -> impor: jumlah record tiap tabel sama seperti semula', async () => {
    await buatTokoBerisi();
    const before = await tableCounts();
    const orderBefore = (await db.orders.toArray())[0];
    const backup = await exportBackup();

    await clearDatabase();
    expect(await db.stores.count()).toBe(0);

    await importBackup(asFile(backup));

    expect(await tableCounts()).toEqual(before);
    expect((await db.orders.toArray())[0]).toEqual(orderBefore);
  });

  it('mengganti data yang ada (bukan menambah) dan antrean sync berisi tepat 1 baris per record', async () => {
    await buatTokoBerisi();
    const backup = await exportBackup();
    const totalRecords = Object.values(await tableCounts()).reduce((sum, count) => sum + count, 0);

    // Perubahan setelah cadangan dibuat harus hilang setelah dipulihkan.
    const store = (await db.stores.toArray())[0];
    await addExpense({ storeId: store.id, category: 'lainnya', title: 'Setelah cadangan', amount: 1000, paidFromDrawer: false, createdBy: 'Budi' });

    await importBackup(asFile(backup));

    expect(await db.expenses.count()).toBe(1);
    const queue = await db.sync_queue.toArray();
    expect(queue).toHaveLength(totalRecords);
    expect(new Set(queue.map((row) => `${row.table_name}:${row.record_id}`)).size).toBe(totalRecords);
  });

  it('cadangan lama tanpa is_packaging memulihkan penanda dari kategori Kemasan', async () => {
    await buatTokoBerisi();
    const backup = JSON.parse(JSON.stringify(await exportBackup())) as BackupFile;
    const box = backup.tables.stock_items.find((item) => item.name === 'Box Nasi')!;
    const ayam = backup.tables.stock_items.find((item) => item.name === 'Potongan Ayam')!;
    delete box.is_packaging;
    delete ayam.is_packaging;

    await clearDatabase();
    await importBackup(asFile(backup));

    expect((await db.stock_items.get(box.id))?.is_packaging).toBe(true);
    expect((await db.stock_items.get(ayam.id))?.is_packaging).not.toBe(true);
  });

  it('cadangan lama tanpa is_deleted memulihkan bahan sebagai belum terhapus', async () => {
    await buatTokoBerisi();
    const backup = JSON.parse(JSON.stringify(await exportBackup())) as BackupFile;
    for (const item of backup.tables.stock_items) delete item.is_deleted;

    await clearDatabase();
    await importBackup(asFile(backup));

    const stok = await db.stock_items.toArray();
    expect(stok.length).toBeGreaterThan(0);
    expect(stok.every((item) => item.is_deleted === false)).toBe(true);
  });

  it('cadangan lama tanpa tipe dan resep produksi memulihkan bahan sebagai mentah tanpa resep', async () => {
    await buatTokoBerisi();
    const backup = JSON.parse(JSON.stringify(await exportBackup())) as BackupFile;
    for (const item of backup.tables.stock_items) {
      delete item.stock_type;
      delete item.production_inputs;
    }

    await clearDatabase();
    await importBackup(asFile(backup));

    const stok = await db.stock_items.toArray();
    expect(stok.length).toBeGreaterThan(0);
    expect(stok.every((item) => item.stock_type === 'raw')).toBe(true);
    expect(stok.every((item) => Array.isArray(item.production_inputs) && item.production_inputs.length === 0)).toBe(true);
  });

  it('cadangan lama tanpa raw_qty dan stock_field memulihkan stok mentah dan siap jual', async () => {
    await buatTokoBerisi();
    const backup = JSON.parse(JSON.stringify(await exportBackup())) as BackupFile;
    for (const item of backup.tables.stock_items) {
      delete item.raw_qty;
      item.current_qty = 20;
      if (item.name === 'Box Nasi') {
        item.is_packaging = true;
      }
    }
    for (const movement of backup.tables.stock_movements) delete movement.stock_field;

    await clearDatabase();
    await importBackup(asFile(backup));

    const ayam = backup.tables.stock_items.find((item) => item.name === 'Potongan Ayam')!;
    const box = backup.tables.stock_items.find((item) => item.name === 'Box Nasi')!;
    expect(await db.stock_items.get(ayam.id)).toMatchObject({ current_qty: 0, raw_qty: 20 });
    expect(await db.stock_items.get(box.id)).toMatchObject({ current_qty: 20, raw_qty: 0 });
    const movements = await db.stock_movements.toArray();
    expect(movements.length).toBeGreaterThan(0);
    expect(movements.every((movement) => movement.stock_field === 'raw' || movement.stock_field === 'ready')).toBe(true);
  });

  it('cadangan lama tanpa is_deleted memulihkan menu sebagai belum terhapus', async () => {
    await buatTokoBerisi();
    const backup = JSON.parse(JSON.stringify(await exportBackup())) as BackupFile;
    for (const item of backup.tables.menu_items) delete item.is_deleted;

    await clearDatabase();
    await importBackup(asFile(backup));

    const menus = await db.menu_items.toArray();
    expect(menus.length).toBeGreaterThan(0);
    expect(menus.every((item) => item.is_deleted === false)).toBe(true);
  });

  it('mengosongkan antrean laporan Telegram lokal saat memulihkan cadangan', async () => {
    await buatTokoBerisi();
    const backup = await exportBackup();
    await db.telegram_outbox.add({
      id: '00000000-0000-4000-8000-000000000001',
      store_id: backup.tables.stores[0].id,
      kind: 'payment',
      order_id: '00000000-0000-4000-8000-000000000002',
      messages: ['<b>Laporan lama</b>'],
      created_at: '2026-12-23T06:00:00.000Z',
      attempts: 0,
      next_attempt_at: '2026-12-23T06:00:00.000Z',
      last_error: null,
    });

    await clearDatabase();
    await importBackup(asFile(backup));

    expect(await db.telegram_outbox.count()).toBe(0);
  });

  it('file dengan version 2 ditolak dan data yang ada tidak berubah', async () => {
    await buatTokoBerisi();
    const before = await tableCounts();
    const backup = await exportBackup();

    await expect(importBackup(asFile({ ...backup, version: 2 }))).rejects.toMatchObject({ code: 'VERSI_TIDAK_DIDUKUNG' });
    expect(await tableCounts()).toEqual(before);
  });

  it('menolak file yang bukan cadangan', async () => {
    for (const content of ['bukan json', '[]', 'null', '{"nama":"x"}']) {
      await expect(importBackup(asFile(content))).rejects.toMatchObject({ code: 'FILE_TIDAK_DIKENALI' });
    }
  });

  it('menolak cadangan yang tabelnya hilang, bukan array, tanpa id, id kembar, tanpa toko, atau berisi toko lain', async () => {
    await buatTokoBerisi();
    const backup = await exportBackup();
    const ubah = (edit: (tables: Record<string, unknown>) => void): BackupFile => {
      const copy = JSON.parse(JSON.stringify(backup));
      edit(copy.tables);
      return copy;
    };

    const rusak = [
      ubah((tables) => delete tables.expenses),
      ubah((tables) => (tables.orders = 'banyak')),
      ubah((tables) => (tables.categories = [{ name: 'tanpa id' }])),
      ubah((tables) => (tables.categories = [...(tables.categories as unknown[]), (tables.categories as unknown[])[0]])),
      ubah((tables) => (tables.stores = [])),
      ubah((tables) => ((tables.menu_items as { store_id: string }[])[0].store_id = 'toko-lain')),
      { version: 1, exported_at: '', tables: null } as unknown as BackupFile,
    ];
    for (const file of rusak) {
      await expect(importBackup(asFile(file))).rejects.toMatchObject({ code: 'ISI_TIDAK_LENGKAP' });
    }
    expect(await db.stores.count()).toBe(1);
    expect(await db.menu_items.count()).toBe(6);
  });

  it('menolak memulihkan di toko yang sudah terhubung ke cloud', async () => {
    const store = await buatTokoBerisi();
    const backup = await exportBackup();
    await db.stores.update(store.id, { owner_user_id: 'uid-supabase' });

    await expect(restoreBackup(backup)).rejects.toMatchObject({ code: 'BUKAN_MODE_LOKAL' });
    expect(await db.orders.count()).toBe(1);
  });

  it('parseBackup mengembalikan isi yang sama untuk cadangan yang benar', async () => {
    await buatTokoBerisi();
    const backup = await exportBackup();

    expect(parseBackup(JSON.stringify(backup))).toEqual(backup);
  });
});
