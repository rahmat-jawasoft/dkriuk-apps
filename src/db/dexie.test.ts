import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './dexie';

const NOW = '2026-01-01T00:00:00.000Z';

describe('upgrade penanda kemasan', () => {
  beforeEach(async () => {
    await db.delete();
  });

  it('stok lama dengan kategori Kemasan otomatis ditandai sebagai kemasan', async () => {
    const lama = new Dexie('dkriuk_kasir');
    lama.version(1).stores({ stock_items: 'id, store_id, updated_at' });
    await lama.open();
    await lama.table('stock_items').bulkAdd([
      {
        id: 'box',
        store_id: 'toko-1',
        name: 'Box Nasi',
        category_name: ' Kemasan ',
        unit: 'pcs',
        current_qty: 20,
        min_alert_qty: 5,
        is_active: true,
        updated_at: NOW,
      },
      {
        id: 'ayam',
        store_id: 'toko-1',
        name: 'Potongan Ayam',
        category_name: 'Bahan Baku',
        unit: 'potong',
        current_qty: 20,
        min_alert_qty: 5,
        is_active: true,
        updated_at: NOW,
      },
    ]);
    await lama.close();

    await db.open();

    expect((await db.stock_items.get('box'))?.is_packaging).toBe(true);
    expect((await db.stock_items.get('ayam'))?.is_packaging).toBe(false);
  });
});

describe('upgrade penanda hapus bahan', () => {
  beforeEach(async () => {
    await db.delete();
  });

  it('stok lama tanpa is_deleted dianggap belum terhapus', async () => {
    const lama = new Dexie('dkriuk_kasir');
    lama.version(1).stores({ stock_items: 'id, store_id, updated_at' });
    await lama.open();
    await lama.table('stock_items').add({
      id: 'box',
      store_id: 'toko-1',
      name: 'Box Nasi',
      unit: 'pcs',
      current_qty: 20,
      min_alert_qty: 5,
      is_active: true,
      updated_at: NOW,
    });
    await lama.close();

    await db.open();

    expect((await db.stock_items.get('box'))?.is_deleted).toBe(false);
  });
});
