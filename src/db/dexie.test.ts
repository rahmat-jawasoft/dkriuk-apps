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

describe('upgrade tipe dan resep produksi stok', () => {
  beforeEach(async () => {
    await db.delete();
  });

  it('stok lama tanpa stock_type dan production_inputs dianggap bahan mentah tanpa resep', async () => {
    const lama = new Dexie('dkriuk_kasir');
    lama.version(1).stores({ stock_items: 'id, store_id, updated_at' });
    await lama.open();
    await lama.table('stock_items').add({
      id: 'ayam',
      store_id: 'toko-1',
      name: 'Potongan Ayam',
      unit: 'potong',
      current_qty: 20,
      min_alert_qty: 5,
      is_active: true,
      updated_at: NOW,
    });
    await lama.close();

    await db.open();

    const ayam = await db.stock_items.get('ayam');
    expect(ayam?.stock_type).toBe('raw');
    expect(ayam?.production_inputs).toEqual([]);
  });
});

describe('upgrade stok mentah dan siap jual', () => {
  beforeEach(async () => {
    await db.delete();
  });

  it('memindahkan stok lama ke raw_qty, mempertahankan finished/kemasan di current_qty, dan menandai kolom mutasi', async () => {
    const lama = new Dexie('dkriuk_kasir');
    lama.version(1).stores({
      stock_items: 'id, store_id, updated_at',
      stock_movements: 'id, store_id, stock_item_id, created_at, updated_at',
    });
    await lama.open();
    await lama.table('stock_items').bulkAdd([
      {
        id: 'ayam',
        store_id: 'toko-1',
        name: 'Dada Ori',
        category_name: 'Ayam Ori',
        unit: 'potong',
        current_qty: 20,
        min_alert_qty: 5,
        is_active: true,
        updated_at: NOW,
      },
      {
        id: 'goreng',
        store_id: 'toko-1',
        name: 'Ayam Goreng Lama',
        unit: 'potong',
        current_qty: 5,
        min_alert_qty: 2,
        stock_type: 'finished',
        is_active: true,
        updated_at: NOW,
      },
      {
        id: 'box',
        store_id: 'toko-1',
        name: 'Box Nasi',
        category_name: 'Kemasan',
        unit: 'pcs',
        current_qty: 10,
        min_alert_qty: 2,
        is_active: true,
        updated_at: NOW,
      },
    ]);
    await lama.table('stock_movements').bulkAdd([
      {
        id: 'm-ayam',
        store_id: 'toko-1',
        stock_item_id: 'ayam',
        delta_qty: 20,
        reason: 'restock',
        note: 'Stok awal',
        created_at: NOW,
        updated_at: NOW,
      },
      {
        id: 'm-goreng',
        store_id: 'toko-1',
        stock_item_id: 'goreng',
        delta_qty: 5,
        reason: 'production',
        note: 'Batch pagi',
        created_at: NOW,
        updated_at: NOW,
      },
      {
        id: 'm-box',
        store_id: 'toko-1',
        stock_item_id: 'box',
        delta_qty: 10,
        reason: 'restock',
        note: 'Stok awal',
        created_at: NOW,
        updated_at: NOW,
      },
    ]);
    await lama.close();

    await db.open();

    expect(await db.stock_items.get('ayam')).toMatchObject({ current_qty: 0, raw_qty: 20 });
    expect(await db.stock_items.get('goreng')).toMatchObject({ current_qty: 5, raw_qty: 0 });
    expect(await db.stock_items.get('box')).toMatchObject({ current_qty: 10, raw_qty: 0, is_packaging: true });
    expect((await db.stock_movements.get('m-ayam'))?.stock_field).toBe('raw');
    expect((await db.stock_movements.get('m-goreng'))?.stock_field).toBe('ready');
    expect((await db.stock_movements.get('m-box'))?.stock_field).toBe('ready');
  });
});

describe('upgrade stok ayam mempertahankan stok siap jual', () => {
  beforeEach(async () => {
    await db.delete();
  });

  it('mempertahankan current_qty dan raw_qty ayam, serta menggabungkan stok non-ayam ke siap jual', async () => {
    const lama = new Dexie('dkriuk_kasir');
    lama.version(10).stores({
      stock_items: 'id, store_id, updated_at',
      stock_movements: 'id, store_id, stock_item_id, created_at, updated_at',
      sync_queue: '++id, table_name, record_id, [table_name+record_id], created_at',
    });
    await lama.open();
    await lama.table('stock_items').bulkAdd([
      {
        id: 'ayam',
        store_id: 'toko-1',
        name: 'Potongan Ayam',
        unit: 'potong',
        current_qty: 20,
        raw_qty: 30,
        min_alert_qty: 5,
        stock_type: 'raw',
        production_inputs: [],
        is_packaging: false,
        is_active: true,
        is_deleted: false,
        updated_at: NOW,
      },
      {
        id: 'ayam-terhapus',
        store_id: 'toko-1',
        name: 'Ayam Terhapus',
        unit: 'potong',
        current_qty: 5,
        raw_qty: 0,
        min_alert_qty: 5,
        is_packaging: false,
        is_active: false,
        is_deleted: true,
        updated_at: NOW,
      },
      {
        id: 'box',
        store_id: 'toko-1',
        name: 'Box Ayam',
        unit: 'pcs',
        current_qty: 10,
        raw_qty: 0,
        min_alert_qty: 2,
        is_packaging: true,
        is_active: true,
        is_deleted: false,
        updated_at: NOW,
      },
      {
        id: 'tepung',
        store_id: 'toko-1',
        name: 'Tepung Bumbu',
        unit: 'kg',
        current_qty: 4,
        raw_qty: 1,
        min_alert_qty: 1,
        is_packaging: false,
        is_active: true,
        is_deleted: false,
        updated_at: NOW,
      },
    ]);
    await lama.close();

    await db.open();

    expect(await db.stock_items.get('ayam')).toMatchObject({ current_qty: 20, raw_qty: 30 });
    expect(await db.stock_items.get('ayam-terhapus')).toMatchObject({ current_qty: 5, raw_qty: 0 });
    expect(await db.stock_items.get('box')).toMatchObject({ current_qty: 10, raw_qty: 0 });
    expect(await db.stock_items.get('tepung')).toMatchObject({ current_qty: 5, raw_qty: 0 });
    expect(await db.stock_movements.where('stock_item_id').equals('ayam').count()).toBe(0);

    const queue = await db.sync_queue.toArray();
    expect(queue.filter((item) => item.table_name === 'stock_items').map((item) => item.record_id)).toEqual([
      'tepung',
    ]);
    expect(queue.filter((item) => item.table_name === 'stock_movements')).toHaveLength(0);
  });
});

describe('upgrade stok ayam berdasarkan kategori', () => {
  beforeEach(async () => {
    await db.delete();
  });

  it('tidak memindahkan potongan ayam di kategori Ayam Hot/Ayam Ori ke stok mentah', async () => {
    const lama = new Dexie('dkriuk_kasir');
    lama.version(11).stores({
      stock_items: 'id, store_id, updated_at',
      stock_movements: 'id, store_id, stock_item_id, created_at, updated_at',
      sync_queue: '++id, table_name, record_id, [table_name+record_id], created_at',
    });
    await lama.open();
    await lama.table('stock_items').bulkAdd([
      {
        id: 'dada',
        store_id: 'toko-1',
        name: 'Dada',
        category_name: 'Ayam Hot',
        unit: 'potong',
        current_qty: 12,
        raw_qty: 3,
        min_alert_qty: 5,
        stock_type: 'raw',
        production_inputs: [],
        is_packaging: false,
        is_active: true,
        is_deleted: false,
        updated_at: NOW,
      },
      {
        id: 'paha',
        store_id: 'toko-1',
        name: 'Paha Atas',
        category_name: 'Ayam Ori',
        unit: 'potong',
        current_qty: 4,
        raw_qty: 0,
        min_alert_qty: 5,
        stock_type: 'raw',
        production_inputs: [],
        is_packaging: false,
        is_active: true,
        is_deleted: false,
        updated_at: NOW,
      },
      {
        id: 'box',
        store_id: 'toko-1',
        name: 'Box Nasi',
        category_name: 'Kemasan',
        unit: 'pcs',
        current_qty: 10,
        raw_qty: 0,
        min_alert_qty: 2,
        stock_type: 'raw',
        production_inputs: [],
        is_packaging: true,
        is_active: true,
        is_deleted: false,
        updated_at: NOW,
      },
      {
        id: 'saus',
        store_id: 'toko-1',
        name: 'Saus Sambal',
        category_name: 'Pelengkap',
        unit: 'pcs',
        current_qty: 6,
        raw_qty: 0,
        min_alert_qty: 2,
        stock_type: 'raw',
        production_inputs: [],
        is_packaging: false,
        is_active: true,
        is_deleted: false,
        updated_at: NOW,
      },
    ]);
    await lama.close();

    await db.open();

    expect(await db.stock_items.get('dada')).toMatchObject({ current_qty: 12, raw_qty: 3 });
    expect(await db.stock_items.get('paha')).toMatchObject({ current_qty: 4, raw_qty: 0 });
    expect(await db.stock_items.get('box')).toMatchObject({ current_qty: 10, raw_qty: 0 });
    expect(await db.stock_items.get('saus')).toMatchObject({ current_qty: 6, raw_qty: 0 });
    expect(await db.stock_movements.where('stock_item_id').equals('dada').count()).toBe(0);
    expect(await db.stock_movements.where('stock_item_id').equals('paha').count()).toBe(0);
    expect(await db.stock_movements.where('stock_item_id').equals('saus').count()).toBe(0);
  });
});

describe('pemulihan stok siap jual ayam yang terlanjur dipindahkan ke stok mentah', () => {
  const MOVED_AT = '2026-01-02T00:00:00.000Z';
  const LATER = '2026-01-03T00:00:00.000Z';

  beforeEach(async () => {
    await db.delete();
  });

  async function buatDatabaseVersi13(movements: Record<string, unknown>[], ayamQty = { current_qty: 0, raw_qty: 50 }) {
    const lama = new Dexie('dkriuk_kasir');
    lama.version(13).stores({
      stock_items: 'id, store_id, updated_at',
      stock_movements: 'id, store_id, stock_item_id, created_at, updated_at',
      sync_queue: '++id, table_name, record_id, [table_name+record_id], created_at',
    });
    await lama.open();
    await lama.table('stock_items').bulkAdd([
      {
        id: 'ayam',
        store_id: 'toko-1',
        name: 'Potongan Ayam',
        category_name: 'Bahan Baku',
        unit: 'potong',
        ...ayamQty,
        min_alert_qty: 5,
        stock_type: 'raw',
        production_inputs: [],
        is_packaging: false,
        is_active: true,
        is_deleted: false,
        updated_at: MOVED_AT,
      },
      {
        id: 'tepung',
        store_id: 'toko-1',
        name: 'Tepung Bumbu',
        category_name: 'Bumbu',
        unit: 'kg',
        current_qty: 5,
        raw_qty: 0,
        min_alert_qty: 1,
        stock_type: 'raw',
        production_inputs: [],
        is_packaging: false,
        is_active: true,
        is_deleted: false,
        updated_at: NOW,
      },
    ]);
    await lama.table('stock_movements').bulkAdd([
      {
        id: 'ready-out',
        store_id: 'toko-1',
        stock_item_id: 'ayam',
        delta_qty: -20,
        reason: 'adjustment',
        stock_field: 'ready',
        note: 'Dipindahkan ke stok mentah',
        created_at: MOVED_AT,
        updated_at: MOVED_AT,
      },
      {
        id: 'raw-in',
        store_id: 'toko-1',
        stock_item_id: 'ayam',
        delta_qty: 20,
        reason: 'adjustment',
        stock_field: 'raw',
        note: 'Dipindahkan ke stok mentah',
        created_at: MOVED_AT,
        updated_at: MOVED_AT,
      },
      ...movements,
    ]);
    await lama.close();
  }

  it('mengembalikan jumlah yang dipindahkan ke siap jual dan mencatat mutasinya', async () => {
    await buatDatabaseVersi13([]);

    await db.open();

    expect(await db.stock_items.get('ayam')).toMatchObject({ current_qty: 20, raw_qty: 30 });
    expect(await db.stock_items.get('tepung')).toMatchObject({ current_qty: 5, raw_qty: 0 });

    const movements = await db.stock_movements.where('stock_item_id').equals('ayam').toArray();
    expect(movements).toHaveLength(4);
    expect(movements.find((row) => row.stock_field === 'ready' && row.delta_qty === 20)).toMatchObject({
      reason: 'adjustment',
      note: 'Dikembalikan ke siap jual',
    });
    expect(movements.find((row) => row.stock_field === 'raw' && row.delta_qty === -20)).toMatchObject({
      reason: 'adjustment',
      note: 'Dikembalikan ke siap jual',
    });

    const queue = await db.sync_queue.toArray();
    expect(queue.filter((item) => item.table_name === 'stock_items').map((item) => item.record_id)).toEqual(['ayam']);
    expect(queue.filter((item) => item.table_name === 'stock_movements')).toHaveLength(2);
  });

  it('tidak mengembalikan lagi bila ada mutasi lain setelah perpindahan', async () => {
    await buatDatabaseVersi13(
      [
        {
          id: 'ready-lagi',
          store_id: 'toko-1',
          stock_item_id: 'ayam',
          delta_qty: 20,
          reason: 'production',
          stock_field: 'ready',
          note: 'Siap jual Potongan Ayam',
          created_at: LATER,
          updated_at: LATER,
        },
        {
          id: 'raw-kurang',
          store_id: 'toko-1',
          stock_item_id: 'ayam',
          delta_qty: -20,
          reason: 'production',
          stock_field: 'raw',
          note: 'Siap jual Potongan Ayam',
          created_at: LATER,
          updated_at: LATER,
        },
      ],
      // Mutasi produksi sesudah perpindahan sudah mengembalikan 20 ke siap jual.
      { current_qty: 20, raw_qty: 30 },
    );

    await db.open();

    expect(await db.stock_items.get('ayam')).toMatchObject({ current_qty: 20, raw_qty: 30 });
    expect(await db.sync_queue.count()).toBe(0);
  });
});

describe('upgrade stok non-ayam menjadi satu stok siap jual', () => {
  beforeEach(async () => {
    await db.delete();
  });

  it('menggabungkan raw_qty ke current_qty, menandai mutasi siap jual, dan mengantrekan sync', async () => {
    const lama = new Dexie('dkriuk_kasir');
    lama.version(12).stores({
      stock_items: 'id, store_id, updated_at',
      stock_movements: 'id, store_id, stock_item_id, created_at, updated_at',
      sync_queue: '++id, table_name, record_id, [table_name+record_id], created_at',
    });
    await lama.open();
    await lama.table('stock_items').bulkAdd([
      {
        id: 'tepung',
        store_id: 'toko-1',
        name: 'Tepung Bumbu',
        category_name: 'Bumbu',
        unit: 'kg',
        current_qty: 4,
        raw_qty: 1,
        min_alert_qty: 1,
        stock_type: 'raw',
        production_inputs: [],
        is_packaging: false,
        is_active: true,
        is_deleted: false,
        updated_at: NOW,
      },
      {
        id: 'dada',
        store_id: 'toko-1',
        name: 'Dada',
        category_name: 'Ayam Hot',
        unit: 'potong',
        current_qty: 2,
        raw_qty: 8,
        min_alert_qty: 1,
        stock_type: 'raw',
        production_inputs: [],
        is_packaging: false,
        is_active: true,
        is_deleted: false,
        updated_at: NOW,
      },
    ]);
    await lama.table('stock_movements').bulkAdd([
      {
        id: 'm-tepung',
        store_id: 'toko-1',
        stock_item_id: 'tepung',
        delta_qty: 5,
        reason: 'restock',
        stock_field: 'raw',
        note: 'Stok awal',
        created_at: NOW,
        updated_at: NOW,
      },
      {
        id: 'm-dada',
        store_id: 'toko-1',
        stock_item_id: 'dada',
        delta_qty: 8,
        reason: 'restock',
        stock_field: 'raw',
        note: 'Stok awal',
        created_at: NOW,
        updated_at: NOW,
      },
    ]);
    await lama.close();

    await db.open();

    expect(await db.stock_items.get('tepung')).toMatchObject({ current_qty: 5, raw_qty: 0 });
    expect((await db.stock_movements.get('m-tepung'))?.stock_field).toBe('ready');
    expect(await db.stock_items.get('dada')).toMatchObject({ current_qty: 2, raw_qty: 8 });
    expect((await db.stock_movements.get('m-dada'))?.stock_field).toBe('raw');
    const queue = await db.sync_queue.toArray();
    expect(queue.filter((item) => item.table_name === 'stock_items').map((item) => item.record_id)).toEqual(['tepung']);
    expect(queue.filter((item) => item.table_name === 'stock_movements').map((item) => item.record_id)).toEqual(['m-tepung']);
  });
});

describe('upgrade penanda hapus menu', () => {
  beforeEach(async () => {
    await db.delete();
  });

  it('menu lama tanpa is_deleted dianggap belum terhapus', async () => {
    const lama = new Dexie('dkriuk_kasir');
    lama.version(1).stores({ menu_items: 'id, store_id, category_id, updated_at' });
    await lama.open();
    await lama.table('menu_items').add({
      id: 'ayam',
      store_id: 'toko-1',
      category_id: 'kat',
      name: 'Ayam Goreng',
      price_direct: 10000,
      price_ojol: 12000,
      hpp: 6000,
      variants: [],
      sambal_options: [],
      stock_links: [],
      is_available: true,
      updated_at: NOW,
    });
    await lama.close();

    await db.open();

    expect((await db.menu_items.get('ayam'))?.is_deleted).toBe(false);
  });
});
