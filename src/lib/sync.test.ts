import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addExpense,
  completeOrder,
  deleteOrderDraft,
  linkStoreToOwner,
  listOrderDrafts,
  openShift,
  saveOrderDraft,
  saveRecord,
  saveStaff,
  type SyncTableName,
} from '../db/actions';
import { verifyPin } from './crypto';
import { db, type PullCursor } from '../db/dexie';
import { createLocalStore } from '../db/seed';
import type { Store, SyncQueueItem } from '../types/models';
import {
  connectLocalStoreToCloud,
  openCloudStoreOnEmptyDevice,
  PUSH_TABLE_ORDER,
  pushQueue,
  sortQueueForPush,
  syncStore,
  type ChangeRemote,
  type RemoteError,
  type SyncRemote,
} from './sync';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';

type Row = Record<string, unknown>;

/** Server tiruan: mencatat tiap panggilan upsert dan menyimpan baris per tabel seperti database. */
class FakeRemote implements SyncRemote {
  calls: { table: SyncTableName; ids: string[] }[] = [];
  tables = new Map<SyncTableName, Map<string, Row>>();
  /** Menentukan error untuk sebuah panggilan; null = berhasil. */
  failWhen: (table: SyncTableName, rows: Row[]) => RemoteError | null = () => null;
  storeIdsError: RemoteError | null = null;
  ownerOfStores: string | null = null;
  beforeUpsert: ((table: SyncTableName, rows: Row[]) => Promise<void>) | null = null;

  async upsert(table: SyncTableName, rows: Row[]): Promise<RemoteError | null> {
    this.calls.push({ table, ids: rows.map((row) => String(row.id)) });
    if (this.beforeUpsert) await this.beforeUpsert(table, rows);
    const error = this.failWhen(table, rows);
    if (error) return error;
    const stored = this.tables.get(table) ?? new Map<string, Row>();
    for (const row of rows) stored.set(String(row.id), row);
    this.tables.set(table, stored);
    return null;
  }

  async listOwnStoreIds() {
    if (this.storeIdsError) return { ids: [], error: this.storeIdsError };
    const stores = [...(this.tables.get('stores')?.values() ?? [])];
    return {
      ids: stores.filter((store) => this.ownerOfStores === null || store.owner_user_id === this.ownerOfStores).map((store) => String(store.id)),
      error: null,
    };
  }

  async readStorePage(table: SyncTableName, storeId: string, afterId: string | null): Promise<Row[]> {
    return [...(this.tables.get(table)?.values() ?? [])]
      .filter(row => (table === 'stores' ? row.id : row.store_id) === storeId && (afterId === null || String(row.id) > afterId))
      .sort((a, b) => String(a.id).localeCompare(String(b.id)))
      .slice(0, 500);
  }

  count(table: SyncTableName): number {
    return this.tables.get(table)?.size ?? 0;
  }
}

async function tableCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const name of PUSH_TABLE_ORDER) counts[name] = await db.table(name).count();
  return counts;
}

/** Toko Mode Lokal berisi data contoh + 1 shift, 1 order Paket Nasi, 1 pengeluaran. */
async function buatTokoLokalBerisi(): Promise<Store> {
  const store = await createLocalStore();
  const kasir = (await db.staff_pins.toArray()).find((staff) => staff.role === 'cashier')!;
  await openShift({ storeId: store.id, cashierId: kasir.id, cashierName: kasir.name, openingCash: 200000 });
  const paket = (await db.menu_items.toArray()).find((menu) => menu.name === 'Paket Nasi Ayam Geprek')!;
  await completeOrder({
    storeId: store.id,
    channel: 'dine_in',
    paymentMethod: 'cash',
    cashReceived: 20000,
    cashierName: kasir.name,
    lines: [{ menuItemId: paket.id, variantName: null, sambalOption: 'Original', note: '', qty: 1 }],
  });
  await addExpense({ storeId: store.id, category: 'bahan_baku', title: 'Beli ayam', amount: 300000, paidFromDrawer: false, createdBy: kasir.name });
  return store;
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('sortQueueForPush', () => {
  const item = (id: number, table_name: SyncTableName) => ({ id, table_name });

  it('antrean acak orders, stock_movements, stores, menu_items, stock_items -> stores, stock_items, menu_items, orders, stock_movements', () => {
    const queue = [item(1, 'orders'), item(2, 'stock_movements'), item(3, 'stores'), item(4, 'menu_items'), item(5, 'stock_items')];

    expect(sortQueueForPush(queue).map((row) => row.table_name)).toEqual([
      'stores',
      'stock_items',
      'menu_items',
      'orders',
      'stock_movements',
    ]);
  });

  it('urutan lengkap ke-10 tabel: induk dulu, anak belakangan', () => {
    const shuffled = [...PUSH_TABLE_ORDER].reverse().map((table, index) => item(index + 1, table));

    expect(sortQueueForPush(shuffled).map((row) => row.table_name)).toEqual([
      'stores',
      'staff_pins',
      'categories',
      'stock_items',
      'menu_items',
      'order_drafts',
      'shifts',
      'orders',
      'expenses',
      'stock_movements',
    ]);
  });

  it('dalam satu tabel, nomor antrean yang lebih kecil dikirim dulu, dan daftar asli tidak diubah', () => {
    const queue = [item(9, 'orders'), item(2, 'orders'), item(5, 'stores'), item(7, 'orders')];

    expect(sortQueueForPush(queue).map((row) => row.id)).toEqual([5, 2, 7, 9]);
    expect(queue.map((row) => row.id)).toEqual([9, 2, 5, 7]);
  });
});

describe('linkStoreToOwner (simulasi "Hubungkan ke Akun Cloud")', () => {
  it('store.id tidak berubah, owner_user_id berubah, dan sync_queue berisi tepat 1 baris untuk setiap record di semua tabel sync', async () => {
    const store = await createLocalStore();
    const before = await tableCounts();

    const linked = await linkStoreToOwner(store.id, USER_ID);

    expect(linked.id).toBe(store.id);
    expect(linked.owner_user_id).toBe(USER_ID);
    expect((await db.stores.get(store.id))?.owner_user_id).toBe(USER_ID);
    expect(await tableCounts()).toEqual(before);

    const queue = await db.sync_queue.toArray();
    const expectedKeys: string[] = [];
    for (const name of PUSH_TABLE_ORDER) {
      for (const row of await db.table<{ id: string }, string>(name).toArray()) expectedKeys.push(`${name}:${row.id}`);
    }
    expect(queue).toHaveLength(expectedKeys.length);
    expect(queue.map((row) => `${row.table_name}:${row.record_id}`).sort()).toEqual(expectedKeys.sort());
    expect(queue).toHaveLength(15);
  });

  it('riwayat lama (shift, order, pengeluaran, mutasi stok) ikut diantrekan, termasuk yang antreannya sudah pernah kosong', async () => {
    const store = await buatTokoLokalBerisi();
    await db.sync_queue.clear();

    await linkStoreToOwner(store.id, USER_ID);

    const tables = (await db.sync_queue.toArray()).map((row) => row.table_name);
    const jumlah = (table: SyncTableName) => tables.filter((name) => name === table).length;
    expect([jumlah('shifts'), jumlah('orders'), jumlah('expenses'), jumlah('stock_movements')]).toEqual([1, 1, 1, 2]);
    expect(tables).toHaveLength(Object.values(await tableCounts()).reduce((sum, count) => sum + count, 0));
  });

  it('baris antrean toko membawa owner_user_id yang baru, bukan "local"', async () => {
    const store = await createLocalStore();
    await linkStoreToOwner(store.id, USER_ID);

    const [row] = await db.sync_queue.where('[table_name+record_id]').equals(['stores', store.id]).toArray();
    expect(row.payload.owner_user_id).toBe(USER_ID);
    expect(JSON.stringify(await db.sync_queue.toArray())).not.toContain('"owner_user_id":"local"');
  });

  it('mengulang untuk akun yang sama aman; toko yang sudah milik akun lain ditolak', async () => {
    const store = await createLocalStore();
    await linkStoreToOwner(store.id, USER_ID);
    await linkStoreToOwner(store.id, USER_ID);
    expect(await db.sync_queue.count()).toBe(15);

    await expect(linkStoreToOwner(store.id, OTHER_USER_ID)).rejects.toMatchObject({ code: 'TOKO_SUDAH_TERHUBUNG' });
    expect((await db.stores.get(store.id))?.owner_user_id).toBe(USER_ID);
    await expect(linkStoreToOwner('tidak-ada', USER_ID)).rejects.toMatchObject({ code: 'TOKO_TIDAK_DITEMUKAN' });
  });
});

describe('pushQueue', () => {
  it('mengirim semua tabel sesuai urutan induk -> anak lalu mengosongkan antrean', async () => {
    const store = await buatTokoLokalBerisi();
    await linkStoreToOwner(store.id, USER_ID);
    const counts = await tableCounts();
    const remote = new FakeRemote();

    const result = await pushQueue(remote);

    expect(remote.calls.map((call) => call.table)).toEqual(
      PUSH_TABLE_ORDER.filter((table) => table !== 'order_drafts'),
    );
    // 15 record data contoh + 1 shift + 1 order + 1 pengeluaran + 2 mutasi stok.
    expect(result).toEqual({ pushed: 20, failed: 0, abortedBy: null });
    expect(await db.sync_queue.count()).toBe(0);
    for (const name of PUSH_TABLE_ORDER) expect(remote.count(name)).toBe(counts[name]);
    expect(remote.tables.get('stores')?.get(store.id)).toMatchObject({ id: store.id, owner_user_id: USER_ID });
  });

  it('payload yang dikirim adalah record apa adanya, tanpa field tambahan dari antrean', async () => {
    const store = await createLocalStore();
    await linkStoreToOwner(store.id, USER_ID);
    const remote = new FakeRemote();
    await pushQueue(remote);

    const sentMenu = [...(remote.tables.get('menu_items')?.values() ?? [])][0];
    expect(Object.keys(sentMenu).sort()).toEqual(
      ['category_id', 'hpp', 'id', 'is_available', 'is_deleted', 'name', 'price_direct', 'price_ojol', 'sambal_options', 'stock_links', 'store_id', 'updated_at', 'variants'].sort(),
    );
  });

  it('antrean kosong: tidak ada panggilan ke server', async () => {
    const remote = new FakeRemote();
    expect(await pushQueue(remote)).toEqual({ pushed: 0, failed: 0, abortedBy: null });
    expect(remote.calls).toHaveLength(0);
  });

  it('membagi kiriman per kelompok sesuai batchSize', async () => {
    const store = await createLocalStore();
    await linkStoreToOwner(store.id, USER_ID);
    const remote = new FakeRemote();

    await pushQueue(remote, { batchSize: 4 });

    const menuCalls = remote.calls.filter((call) => call.table === 'menu_items');
    expect(menuCalls.map((call) => call.ids.length)).toEqual([4, 2]);
    expect(await db.sync_queue.count()).toBe(0);
  });

  it('baris yang ditolak server tetap di antrean dengan retry_count + 1 dan last_error; baris lain tetap terkirim', async () => {
    const store = await createLocalStore();
    await linkStoreToOwner(store.id, USER_ID);
    const rusak = (await db.menu_items.toArray())[2];
    const remote = new FakeRemote();
    remote.failWhen = (table, rows) =>
      table === 'menu_items' && rows.some((row) => row.id === rusak.id) ? { message: 'violates check constraint', status: 400 } : null;

    const first = await pushQueue(remote);

    expect(first).toEqual({ pushed: 14, failed: 1, abortedBy: null });
    const left = await db.sync_queue.toArray();
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ table_name: 'menu_items', record_id: rusak.id, retry_count: 1, last_error: 'violates check constraint' });
    expect(remote.count('menu_items')).toBe(5);

    const second = await pushQueue(remote);
    expect(second).toEqual({ pushed: 0, failed: 1, abortedBy: null });
    expect((await db.sync_queue.toArray())[0].retry_count).toBe(2);

    remote.failWhen = () => null;
    expect(await pushQueue(remote)).toEqual({ pushed: 1, failed: 0, abortedBy: null });
    expect(await db.sync_queue.count()).toBe(0);
    expect(remote.count('menu_items')).toBe(6);
  });

  it('internet mati: push dihentikan, antrean utuh, retry_count tidak bertambah, dan lanjut saat internet kembali', async () => {
    const store = await createLocalStore();
    await linkStoreToOwner(store.id, USER_ID);
    const remote = new FakeRemote();
    remote.failWhen = (table) => (table === 'categories' ? { message: 'Failed to fetch', status: 0 } : null);

    const result = await pushQueue(remote);

    expect(result).toEqual({ pushed: 3, failed: 0, abortedBy: 'Failed to fetch' });
    expect(remote.calls.map((call) => call.table)).toEqual(['stores', 'staff_pins', 'categories']);
    const left = await db.sync_queue.toArray();
    expect(left).toHaveLength(12);
    expect(left.every((row) => row.retry_count === 0 && row.last_error === null)).toBe(true);

    remote.failWhen = () => null;
    expect(await pushQueue(remote)).toEqual({ pushed: 12, failed: 0, abortedBy: null });
    expect(await db.sync_queue.count()).toBe(0);
  });

  it('sesi habis (401) dan server rusak (500) juga menghentikan push tanpa menambah retry_count', async () => {
    const store = await createLocalStore();
    await linkStoreToOwner(store.id, USER_ID);

    for (const status of [401, 500, 429]) {
      const remote = new FakeRemote();
      remote.failWhen = () => ({ message: `status ${status}`, status });
      const result = await pushQueue(remote);
      expect(result).toEqual({ pushed: 0, failed: 0, abortedBy: `status ${status}` });
      expect(remote.calls).toHaveLength(1);
    }
    expect((await db.sync_queue.toArray()).every((row) => row.retry_count === 0)).toBe(true);
  });

  it('record yang berubah saat sedang dikirim tetap antre, lalu versi terbarunya terkirim di push berikutnya', async () => {
    const store = await createLocalStore();
    await linkStoreToOwner(store.id, USER_ID);
    const kategori = (await db.categories.toArray())[0];
    const remote = new FakeRemote();
    let sudahDiubah = false;
    remote.beforeUpsert = async (table) => {
      if (table === 'categories' && !sudahDiubah) {
        sudahDiubah = true;
        await saveRecord('categories', { ...kategori, name: 'Nama Baru' });
      }
    };

    await pushQueue(remote);

    const left = await db.sync_queue.toArray();
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ table_name: 'categories', record_id: kategori.id });
    expect(remote.tables.get('categories')?.get(kategori.id)?.name).toBe(kategori.name);

    await pushQueue(remote);
    expect(await db.sync_queue.count()).toBe(0);
    expect(remote.tables.get('categories')?.get(kategori.id)?.name).toBe('Nama Baru');
  });

  it('dua panggilan bersamaan digabung: tiap baris hanya dikirim sekali', async () => {
    const store = await createLocalStore();
    await linkStoreToOwner(store.id, USER_ID);
    const remote = new FakeRemote();

    const [first, second] = await Promise.all([pushQueue(remote), pushQueue(remote)]);

    expect(first).toEqual(second);
    expect(remote.calls.flatMap((call) => call.ids)).toHaveLength(15);
    expect(await db.sync_queue.count()).toBe(0);
  });

  it('transaksi yang dibuat setelah toko terhubung ikut terkirim, dengan order sebelum mutasi stoknya', async () => {
    const store = await buatTokoLokalBerisi();
    await linkStoreToOwner(store.id, USER_ID);
    const remote = new FakeRemote();
    await pushQueue(remote);
    remote.calls = [];

    const es = (await db.menu_items.toArray()).find((menu) => menu.name === 'Paket Nasi Ayam Geprek')!;
    await completeOrder({
      storeId: store.id,
      channel: 'gofood',
      paymentMethod: 'ojol',
      cashierName: 'Kasir',
      lines: [{ menuItemId: es.id, variantName: null, sambalOption: 'Original', note: '', qty: 1 }],
    });
    await pushQueue(remote);

    expect(remote.calls.map((call) => call.table)).toEqual(['stock_items', 'orders', 'stock_movements']);
    expect(remote.count('orders')).toBe(2);
    expect(await db.sync_queue.count()).toBe(0);
  });
});

describe('sinkronisasi draft pesanan', () => {
  it('draft toko lokal ikut terkirim saat dihubungkan dan penghapusannya tersebar sebagai soft-delete', async () => {
    const store = await createLocalStore();
    const menu = (await db.menu_items.toArray())[0];
    const draft = await saveOrderDraft({
      storeId: store.id,
      label: 'Bu Budi',
      channel: 'takeaway',
      lines: [
        {
          menu_item_id: menu.id,
          name: menu.name,
          variant_name: null,
          sambal_option: null,
          note: '',
          qty: 1,
        },
      ],
    });
    await linkStoreToOwner(store.id, USER_ID);
    const remote = new FakeRemote();

    await pushQueue(remote);
    expect(remote.tables.get('order_drafts')?.get(draft.id)).toMatchObject({
      label: 'Bu Budi',
      is_deleted: false,
    });

    remote.calls = [];
    await deleteOrderDraft(draft.id);
    await pushQueue(remote);
    expect(remote.calls.map((call) => call.table)).toEqual(['order_drafts']);
    expect(remote.tables.get('order_drafts')?.get(draft.id)).toMatchObject({ is_deleted: true });
  });

  it('HP pengganti menerima draft dari cloud, lalu draft terhapus tidak tampil lagi setelah sinkron', async () => {
    const store = await createLocalStore();
    const menu = (await db.menu_items.toArray())[0];
    const draft = await saveOrderDraft({
      storeId: store.id,
      label: 'Meja 2',
      channel: 'takeaway',
      lines: [
        {
          menu_item_id: menu.id,
          name: menu.name,
          variant_name: null,
          sambal_option: null,
          note: '',
          qty: 2,
        },
      ],
    });
    await linkStoreToOwner(store.id, USER_ID);
    const remote = new ChangeServer();
    await syncStore(remote, store.id, USER_ID);

    await db.delete();
    await db.open();
    await openCloudStoreOnEmptyDevice(remote, USER_ID);
    expect((await listOrderDrafts(store.id)).map((item) => item.id)).toEqual([draft.id]);

    await deleteOrderDraft(draft.id);
    await syncStore(remote, store.id, USER_ID);

    expect(remote.tables.get('order_drafts')?.get(draft.id)).toMatchObject({ is_deleted: true });
    expect(await listOrderDrafts(store.id)).toEqual([]);
  });
});

describe('connectLocalStoreToCloud', () => {
  it('akun tanpa toko di cloud: toko lokal terhubung dan seluruh datanya diantrekan', async () => {
    const store = await createLocalStore();
    const remote = new FakeRemote();

    const linked = await connectLocalStoreToCloud(remote, store.id, USER_ID);

    expect(linked).toMatchObject({ id: store.id, owner_user_id: USER_ID });
    expect(await db.sync_queue.count()).toBe(15);
  });

  it('akun yang sudah punya toko LAIN di cloud ditolak dan toko lokal tidak berubah', async () => {
    const store = await createLocalStore();
    const queueBefore = await db.sync_queue.count();
    const remote = new FakeRemote();
    await remote.upsert('stores', [{ id: 'toko-lain-di-cloud', owner_user_id: USER_ID }]);

    await expect(connectLocalStoreToCloud(remote, store.id, USER_ID)).rejects.toMatchObject({ code: 'AKUN_SUDAH_PUNYA_TOKO' });

    expect((await db.stores.get(store.id))?.owner_user_id).toBe('local');
    expect(await db.sync_queue.count()).toBe(queueBefore);
  });

  it('mengulang setelah terputus (toko ber-id sama sudah ada di cloud) tetap boleh', async () => {
    const store = await createLocalStore();
    const remote = new FakeRemote();
    await remote.upsert('stores', [{ id: store.id, owner_user_id: USER_ID }]);

    const linked = await connectLocalStoreToCloud(remote, store.id, USER_ID);
    expect(linked.owner_user_id).toBe(USER_ID);
  });

  it('server tidak terjangkau: ditolak dan toko tetap Mode Lokal', async () => {
    const store = await createLocalStore();
    const remote = new FakeRemote();
    remote.storeIdsError = { message: 'Failed to fetch', status: 0 };

    await expect(connectLocalStoreToCloud(remote, store.id, USER_ID)).rejects.toMatchObject({ code: 'SERVER_TIDAK_TERJANGKAU' });
    expect((await db.stores.get(store.id))?.owner_user_id).toBe('local');
  });
});

describe('openCloudStoreOnEmptyDevice', () => {
  it('akun baru di perangkat kosong: toko ber-id acak milik akun itu + data contoh, semuanya antre', async () => {
    const remote = new FakeRemote();

    const store = await openCloudStoreOnEmptyDevice(remote, USER_ID);

    expect(store.owner_user_id).toBe(USER_ID);
    expect(store.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await tableCounts()).toMatchObject({ stores: 1, staff_pins: 2, categories: 4, menu_items: 6, stock_items: 2 });
    const queue: SyncQueueItem[] = await db.sync_queue.toArray();
    expect(queue).toHaveLength(15);
    expect(new Set(queue.map((row) => `${row.table_name}:${row.record_id}`)).size).toBe(15);

    await pushQueue(remote);
    expect(remote.tables.get('stores')?.get(store.id)).toMatchObject({ owner_user_id: USER_ID });
    expect(await db.sync_queue.count()).toBe(0);
  });

  it('HP pengganti menerima toko, PIN yang sudah diganti, dan transaksi dari HP pertama tanpa push ulang', async () => {
    const remote = new FakeRemote();
    const store = await buatTokoLokalBerisi();
    const owner = (await db.staff_pins.toArray()).find(p => p.role === 'owner')!;
    await saveStaff({ storeId: store.id, staffId: owner.id, name: owner.name, role: 'owner', pin: '482913' });
    await linkStoreToOwner(store.id, USER_ID);
    await pushQueue(remote);
    const firstDevice = await Promise.all(PUSH_TABLE_ORDER.map(t => db.table(t).toArray()));
    const sent = remote.calls.length;
    await db.delete(); await db.open(); // Perangkat kedua: IndexedDB kosong, akun dan data cloud tetap sama.
    expect((await openCloudStoreOnEmptyDevice(remote, USER_ID)).id).toBe(store.id);
    expect(await Promise.all(PUSH_TABLE_ORDER.map(t => db.table(t).toArray()))).toEqual(firstDevice);
    expect(await verifyPin('482913', (await db.staff_pins.get(owner.id))!.pin_hash)).toBe(true);
    expect(await db.sync_queue.count()).toBe(0);
    expect(remote.calls).toHaveLength(sent);
  });

  async function populatedCloud() {
    const remote = new FakeRemote();
    const store = await createLocalStore();
    await linkStoreToOwner(store.id, USER_ID);
    await pushQueue(remote);
    await db.delete(); await db.open();
    return { store, remote };
  }

  it('stok cloud lama tanpa is_packaging dianggap kemasan jika kategorinya Kemasan', async () => {
    const { remote } = await populatedCloud();
    const box = [...(remote.tables.get('stock_items')?.values() ?? [])].find((row) => row.name === 'Box Nasi')!;
    delete box.is_packaging;

    await openCloudStoreOnEmptyDevice(remote, USER_ID);

    expect((await db.stock_items.get(String(box.id)))?.is_packaging).toBe(true);
  });

  it('stok cloud lama tanpa is_deleted dianggap belum terhapus', async () => {
    const { remote } = await populatedCloud();
    for (const row of remote.tables.get('stock_items')?.values() ?? []) delete row.is_deleted;

    await openCloudStoreOnEmptyDevice(remote, USER_ID);

    const stok = await db.stock_items.toArray();
    expect(stok.length).toBeGreaterThan(0);
    expect(stok.every((item) => item.is_deleted === false)).toBe(true);
  });

  it('stok cloud lama tanpa tipe, resep produksi, dan raw_qty dianggap bahan mentah', async () => {
    const { remote } = await populatedCloud();
    for (const row of remote.tables.get('stock_items')?.values() ?? []) {
      delete row.stock_type;
      delete row.production_inputs;
      delete row.raw_qty;
    }

    await openCloudStoreOnEmptyDevice(remote, USER_ID);

    const stok = await db.stock_items.toArray();
    expect(stok.length).toBeGreaterThan(0);
    expect(stok.every((item) => item.stock_type === 'raw')).toBe(true);
    expect(stok.every((item) => Array.isArray(item.production_inputs) && item.production_inputs.length === 0)).toBe(true);
    const ayam = stok.find((item) => item.name === 'Potongan Ayam')!;
    expect(ayam).toMatchObject({ current_qty: 0, raw_qty: 20 });
    const box = stok.find((item) => item.name === 'Box Nasi')!;
    expect(box).toMatchObject({ current_qty: 50, raw_qty: 0 });
  });

  it('menu cloud lama tanpa is_deleted dianggap belum terhapus', async () => {
    const { remote } = await populatedCloud();
    for (const row of remote.tables.get('menu_items')?.values() ?? []) delete row.is_deleted;

    await openCloudStoreOnEmptyDevice(remote, USER_ID);

    const menus = await db.menu_items.toArray();
    expect(menus.length).toBeGreaterThan(0);
    expect(menus.every((item) => item.is_deleted === false)).toBe(true);
  });

  it('mengambil lebih dari 1.000 baris dan menormalkan tanggal server untuk laporan lokal', async () => {
    const { store, remote } = await populatedCloud();
    const date = '2026-12-10T22:00:00+07:00';
    await remote.upsert('expenses', Array.from({ length: 1250 }, (_, i) => ({
      id: String(i).padStart(5, '0'), store_id: store.id, created_at: date, updated_at: date, server_updated_at: date,
    })));
    await openCloudStoreOnEmptyDevice(remote, USER_ID);
    expect(await db.expenses.count()).toBe(1250);
    const last = await db.expenses.get('01249');
    expect(last?.created_at).toBe('2026-12-10T15:00:00.000Z');
    expect(last).not.toHaveProperty('server_updated_at');
  });

  it('gagal di tengah unduhan: tidak ada data parsial dan bisa dicoba lagi', async () => {
    const { remote, store } = await populatedCloud();
    const read = vi.spyOn(remote, 'readStorePage');
    const normalRead = FakeRemote.prototype.readStorePage.bind(remote);
    read.mockImplementation((table, id, cursor) => table === 'stock_items' ? Promise.reject(new Error('offline')) : normalRead(table, id, cursor));
    await expect(openCloudStoreOnEmptyDevice(remote, USER_ID)).rejects.toThrow('offline');
    expect(Object.values(await tableCounts()).every(count => count === 0)).toBe(true);
    read.mockRestore();
    expect((await openCloudStoreOnEmptyDevice(remote, USER_ID)).id).toBe(store.id);
  });

  it('tidak membuka toko yang tidak punya PIN Pemilik aktif atau milik akun lain', async () => {
    const { remote, store } = await populatedCloud();
    await expect(openCloudStoreOnEmptyDevice(remote, OTHER_USER_ID)).rejects.toMatchObject({ code: 'INVALID_CLOUD_DATA' });
    remote.tables.get('staff_pins')?.clear();
    await expect(openCloudStoreOnEmptyDevice(remote, USER_ID)).rejects.toMatchObject({ code: 'INVALID_CLOUD_DATA' });
    expect(await db.stores.get(store.id)).toBeUndefined();
    expect(await db.sync_queue.count()).toBe(0);
  });

  it('tidak memilih toko secara sembarang jika akun memiliki beberapa toko', async () => {
    const { remote } = await populatedCloud();
    await remote.upsert('stores', [{ id: 'other', owner_user_id: USER_ID }]);
    await expect(openCloudStoreOnEmptyDevice(remote, USER_ID)).rejects.toMatchObject({ code: 'MULTIPLE_CLOUD_STORES' });
    expect(await db.stores.count()).toBe(0);
  });

  it('tidak menimpa toko dan antrean lokal yang ada', async () => {
    const { remote } = await populatedCloud();
    const local = await createLocalStore('Toko lokal');
    const pending = await db.sync_queue.toArray();
    await expect(openCloudStoreOnEmptyDevice(remote, USER_ID)).rejects.toMatchObject({ code: 'LOCAL_DATA_PRESENT' });
    expect(await db.stores.toArray()).toEqual([local]);
    expect(await db.sync_queue.toArray()).toEqual(pending);
  });

  it('server tidak terjangkau: ditolak dan tidak ada toko yang dibuat', async () => {
    const remote = new FakeRemote();
    remote.storeIdsError = { message: 'Failed to fetch', status: 0 };

    await expect(openCloudStoreOnEmptyDevice(remote, USER_ID)).rejects.toMatchObject({ code: 'SERVER_TIDAK_TERJANGKAU' });
    expect(await db.stores.count()).toBe(0);
  });
});

// Both clients share only this fake server, not their outgoing queue or cursor.
class ChangeServer extends FakeRemote implements ChangeRemote {
  readonly firstTime = '2026-12-01T08:00:00.111111+00:00';
  time = this.firstTime;
  requests: SyncTableName[] = [];
  async readChangesPage(table: SyncTableName, storeId: string, after: PullCursor | null) {
    this.requests.push(table);
    return [...(this.tables.get(table)?.values() ?? [])]
      .filter(row => (table === 'stores' ? row.id : row.store_id) === storeId)
      .map((row): Row => ({ server_updated_at: this.time, ...row }))
      .sort((a,b) => String(a.server_updated_at).localeCompare(String(b.server_updated_at)) || String(a.id).localeCompare(String(b.id)))
      .filter(row => !after || String(row.server_updated_at) > after.timestamp ||
        (row.server_updated_at === after.timestamp && String(row.id) > after.id)).slice(0, 2);
  }
}

async function connectedStore() {
  const store = await buatTokoLokalBerisi();
  await linkStoreToOwner(store.id, USER_ID);
  const remote = new ChangeServer();
  await syncStore(remote, store.id, USER_ID);
  return { remote, id: store.id };
}

describe('refresh toko cloud yang sudah terbuka', () => {
  it('antrean kosong: unduh perubahan perangkat lain di semua tabel, tanpa mengantrekan ulang atau menduplikasi data', async () => {
    const { remote, id } = await connectedStore();
    const order = (await db.orders.toArray())[0];
    const menu = (await db.menu_items.toArray())[0];
    const time = '2026-12-01T08:00:00.111112+00:00'; // satu mikrodetik kemudian
    const newOrders = Array.from({ length: 5 }, (_, i) => ({ ...order, id: `new-${i}`, server_updated_at: time }));
    await remote.upsert('orders', newOrders);
    await remote.upsert('menu_items', [{ ...menu, name: 'Nama baru dari web', server_updated_at: time }]);
    remote.calls = [];
    remote.requests = [];
    expect(await db.sync_queue.count()).toBe(0);
    await syncStore(remote, id, USER_ID);
    expect(new Set(remote.requests)).toEqual(new Set(PUSH_TABLE_ORDER));
    expect((await db.menu_items.get(menu.id))?.name).toBe('Nama baru dari web');
    expect(await db.orders.count()).toBe(6);
    expect(await db.pull_cursors.get([id, 'orders'])).toMatchObject({ timestamp: time, id: 'new-4' });
    await syncStore(remote, id, USER_ID);
    expect(await db.orders.count()).toBe(6);
    expect(await db.sync_queue.count()).toBe(0);
    expect(remote.calls).toEqual([]);
  });

  it('perubahan lokal saat unduhan berlangsung tidak ditimpa', async () => {
    const { remote, id } = await connectedStore();
    const category = (await db.categories.toArray())[0];
    const read = remote.readChangesPage.bind(remote);
    let edited = false;
    vi.spyOn(remote, 'readChangesPage').mockImplementation(async (...args) => {
      const page = await read(...args);
      if (args[0] === 'categories' && !edited) {
        edited = true;
        await saveRecord('categories', { ...category, name: 'Edit lokal' });
        return [{ ...category, name: 'Edit cloud', server_updated_at: '2026-12-02T01:00:00Z' }];
      }
      return page;
    });
    await syncStore(remote, id, USER_ID);
    expect((await db.categories.get(category.id))?.name).toBe('Edit lokal');
    expect(await db.sync_queue.count()).toBe(1);
  });

  it('gagal unduh tidak membuang data; retry melanjutkan dari halaman yang sudah tersimpan', async () => {
    const { remote, id } = await connectedStore();
    const old = (await db.expenses.toArray())[0];
    const time = '2026-12-03T00:00:00Z';
    await remote.upsert('expenses', [1,2,3].map(i => ({ ...old, id: `e-${i}`, server_updated_at: time })));
    const read = remote.readChangesPage.bind(remote);
    const spy = vi.spyOn(remote, 'readChangesPage').mockImplementation(async (...args) => {
      if (args[0] === 'expenses' && args[2]?.id === 'e-2') throw Error('putus');
      return read(...args);
    });
    await expect(syncStore(remote, id, USER_ID)).rejects.toThrow('putus');
    expect(await db.expenses.count()).toBe(3);
    spy.mockRestore();
    await syncStore(remote, id, USER_ID);
    expect(await db.expenses.count()).toBe(4);
    expect(await db.sync_queue.count()).toBe(0);
  });

  it('tidak menjalankan sync untuk akun lain atau Mode Lokal', async () => {
    const { remote, id } = await connectedStore();
    remote.requests = [];
    await expect(syncStore(remote, id, OTHER_USER_ID)).rejects.toMatchObject({ code: 'BUKAN_PEMILIK_TOKO' });
    await db.stores.update(id, { owner_user_id: 'local' });
    await expect(syncStore(remote, id, 'local')).rejects.toMatchObject({ code: 'BUKAN_PEMILIK_TOKO' });
    expect(remote.requests).toEqual([]);
  });

  it('menolak baris toko lain dan tidak memajukan cursor tabel tersebut', async () => {
    const { remote, id } = await connectedStore();
    const before = await db.pull_cursors.get([id, 'categories']);
    const read = remote.readChangesPage.bind(remote);
    vi.spyOn(remote, 'readChangesPage').mockImplementation((...args) => args[0] === 'categories'
      ? Promise.resolve([{ id: 'foreign', store_id: 'other', server_updated_at: '2026-12-03T00:00:00Z' }]) : read(...args));
    await expect(syncStore(remote, id, USER_ID)).rejects.toMatchObject({ code: 'INVALID_CLOUD_DATA' });
    expect(await db.categories.get('foreign')).toBeUndefined();
    expect(await db.pull_cursors.get([id, 'categories'])).toEqual(before);
  });
});
