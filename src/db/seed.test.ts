import { beforeEach, describe, expect, it } from 'vitest';
import { verifyPin } from '../lib/crypto';
import { enqueueSync, saveRecord } from './actions';
import { db } from './dexie';
import { createLocalStore, DEFAULT_CASHIER_PIN, DEFAULT_OWNER_PIN, seedStoreData } from './seed';

async function queueRowsPerRecord(): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const item of await db.sync_queue.toArray()) {
    const key = `${item.table_name}:${item.record_id}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('seedStoreData', () => {
  it('mengisi 2 PIN, 4 kategori, 6 menu, dan 2 stok', async () => {
    await seedStoreData('toko-1');

    expect(await db.staff_pins.count()).toBe(2);
    expect(await db.categories.count()).toBe(4);
    expect(await db.menu_items.count()).toBe(6);
    expect(await db.stock_items.count()).toBe(2);
    expect(await db.stores.count()).toBe(0);
  });

  it('PIN bawaan ter-hash PBKDF2, wajib diganti, dan bisa diverifikasi', async () => {
    await seedStoreData('toko-1');
    const pins = await db.staff_pins.where('store_id').equals('toko-1').toArray();
    const owner = pins.find((pin) => pin.role === 'owner');
    const cashier = pins.find((pin) => pin.role === 'cashier');

    expect(owner?.must_change_pin).toBe(true);
    expect(cashier?.must_change_pin).toBe(true);
    expect(owner?.pin_hash.startsWith('pbkdf2$')).toBe(true);
    expect(await verifyPin(DEFAULT_OWNER_PIN, owner!.pin_hash)).toBe(true);
    expect(await verifyPin(DEFAULT_CASHIER_PIN, cashier!.pin_hash)).toBe(true);
    expect(await verifyPin(DEFAULT_CASHIER_PIN, owner!.pin_hash)).toBe(false);
  });

  it('Paket Nasi mengurangi ayam dan box, ayam satuan hanya ayam, minuman tidak melacak stok', async () => {
    await seedStoreData('toko-1');
    const stock = await db.stock_items.toArray();
    const ayam = stock.find((item) => item.name === 'Potongan Ayam')!;
    const box = stock.find((item) => item.name === 'Box Nasi')!;
    const menus = await db.menu_items.toArray();
    const byName = (name: string) => menus.find((item) => item.name === name)!;

    expect(byName('Paket Nasi Ayam Krispi').stock_links).toEqual([
      { stock_item_id: ayam.id, qty: 1 },
      { stock_item_id: box.id, qty: 1 },
    ]);
    expect(byName('Ayam Goreng Krispi').stock_links).toEqual([{ stock_item_id: ayam.id, qty: 1 }]);
    expect(byName('Es Teh Manis').stock_links).toEqual([]);
    expect(box.is_packaging).toBe(true);
    expect(ayam.is_packaging).not.toBe(true);
    expect(stock.every((item) => item.stock_type === 'raw')).toBe(true);
    expect(stock.every((item) => Array.isArray(item.production_inputs) && item.production_inputs.length === 0)).toBe(true);
  });

  it('semua harga dan HPP berupa bilangan bulat', async () => {
    await seedStoreData('toko-1');
    for (const item of await db.menu_items.toArray()) {
      expect(Number.isInteger(item.price_direct)).toBe(true);
      expect(Number.isInteger(item.price_ojol)).toBe(true);
      expect(Number.isInteger(item.hpp)).toBe(true);
    }
  });

  it('sync_queue hanya punya 1 baris per record', async () => {
    await seedStoreData('toko-1');

    expect(await db.sync_queue.count()).toBe(14);
    const counts = await queueRowsPerRecord();
    expect(counts.size).toBe(14);
    expect([...counts.values()].every((count) => count === 1)).toBe(true);
  });
});

describe('enqueueSync & saveRecord', () => {
  it('menyimpan ulang record yang sama tidak menambah baris antrean dan payload-nya yang terbaru', async () => {
    await seedStoreData('toko-1');
    const category = (await db.categories.toArray())[0];

    await saveRecord('categories', { ...category, name: 'Ayam Utuh' });
    await saveRecord('categories', { ...category, name: 'Ayam Bakar' });

    expect(await db.sync_queue.count()).toBe(14);
    const rows = await db.sync_queue
      .where('[table_name+record_id]')
      .equals(['categories', category.id])
      .toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0].payload.name).toBe('Ayam Bakar');
    expect((await db.categories.get(category.id))?.name).toBe('Ayam Bakar');
  });

  it('saveRecord memperbarui updated_at', async () => {
    const saved = await saveRecord('categories', {
      id: 'kategori-1',
      store_id: 'toko-1',
      name: 'Minuman',
      sort_order: 1,
      is_active: true,
      updated_at: '2020-01-01T00:00:00.000Z',
    });
    expect(saved.updated_at > '2020-01-01T00:00:00.000Z').toBe(true);
  });

  it('enqueueSync memisahkan record ber-id sama dari tabel berbeda', async () => {
    await db.transaction('rw', db.sync_queue, async () => {
      await enqueueSync('categories', { id: 'sama' });
      await enqueueSync('menu_items', { id: 'sama' });
      await enqueueSync('categories', { id: 'sama' });
    });
    expect(await db.sync_queue.count()).toBe(2);
  });
});

describe('createLocalStore', () => {
  it('membuat 1 toko Mode Lokal ber-id acak beserta data contoh', async () => {
    const store = await createLocalStore();

    expect(store.owner_user_id).toBe('local');
    expect(store.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(store.ojol_commission_percent).toEqual({ gofood: 0, grabfood: 0, shopeefood: 0 });
    expect(await db.stores.count()).toBe(1);
    expect(await db.menu_items.where('store_id').equals(store.id).count()).toBe(6);
    expect(await db.sync_queue.count()).toBe(15);
  });

  it('dipanggil dua kali tidak membuat toko atau data contoh dobel', async () => {
    const first = await createLocalStore();
    const second = await createLocalStore();

    expect(second.id).toBe(first.id);
    expect(await db.stores.count()).toBe(1);
    expect(await db.staff_pins.count()).toBe(2);
    expect(await db.categories.count()).toBe(4);
    expect(await db.menu_items.count()).toBe(6);
    expect(await db.stock_items.count()).toBe(2);
  });

  it('dua panggilan bersamaan (ketuk dobel) tetap menghasilkan 1 toko', async () => {
    const [first, second] = await Promise.all([createLocalStore(), createLocalStore()]);

    expect(second.id).toBe(first.id);
    expect(await db.stores.count()).toBe(1);
    expect(await db.menu_items.count()).toBe(6);
  });
});
