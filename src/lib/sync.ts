import type { SupabaseClient } from '@supabase/supabase-js';
import { linkStoreToOwner, type SyncTableName } from '../db/actions';
import { db, type PullCursor } from '../db/dexie';
import { createCloudStore } from '../db/seed';
import { roundQty } from './calculations';
import { normalizeStockCategory, usesRawReadyStock } from './stockCategories';
import type { Store, SyncQueueItem } from '../types/models';

/**
 * Urutan Push Wajib (induk -> anak) supaya tidak gagal Foreign Key di PostgreSQL.
 * Sama dengan urutan pembuatan tabel di supabase/schema.sql.
 */
export const PUSH_TABLE_ORDER: readonly SyncTableName[] = [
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
];

const PUSH_BATCH_SIZE = 50;

/** Mengurutkan antrean sync: tabel induk dulu, lalu nomor antrean menaik (yang lebih lama dulu). */
export function sortQueueForPush<T extends Pick<SyncQueueItem, 'id' | 'table_name'>>(items: readonly T[]): T[] {
  const rank = (item: T) => {
    const index = PUSH_TABLE_ORDER.indexOf(item.table_name);
    return index === -1 ? PUSH_TABLE_ORDER.length : index;
  };
  return [...items].sort((a, b) => rank(a) - rank(b) || (a.id ?? 0) - (b.id ?? 0));
}

export interface RemoteError {
  message: string;
  /** Status HTTP. 0 = server tidak terjangkau (internet mati). */
  status: number;
}

/** Bagian server yang dipakai sync. Dibuat sebagai antarmuka supaya bisa diganti tiruan saat tes. */
export interface SyncRemote {
  /** Simpan-atau-perbarui baris berdasarkan `id`. null = berhasil. */
  upsert(table: SyncTableName, rows: Record<string, unknown>[]): Promise<RemoteError | null>;
  /** Id toko milik akun yang sedang masuk (dibatasi RLS). */
  listOwnStoreIds(): Promise<{ ids: string[]; error: RemoteError | null }>;
  readStorePage(table: SyncTableName, storeId: string, afterId: string | null): Promise<Record<string, unknown>[]>;
}

export interface ChangeRemote extends SyncRemote {
  readChangesPage(table: SyncTableName, storeId: string, after: PullCursor | null): Promise<Record<string, unknown>[]>;
}

export function createSupabaseRemote(client: SupabaseClient): ChangeRemote {
  return {
    async upsert(table, rows) {
      try {
        const { error, status } = await client.from(table).upsert(rows, { onConflict: 'id' });
        return error ? { message: error.message, status } : null;
      } catch (cause) {
        return { message: cause instanceof Error ? cause.message : 'Server tidak terjangkau', status: 0 };
      }
    },
    async readStorePage(table, storeId, afterId) {
      let query = client.from(table).select('*').eq(table === 'stores' ? 'id' : 'store_id', storeId)
        .order('id', { ascending: true }).limit(500);
      if (afterId !== null) query = query.gt('id', afterId);
      const { data, error } = await query;
      if (error || !data) throw new CloudSetupError('SERVER_TIDAK_TERJANGKAU');
      return data;
    },
    async readChangesPage(table, storeId, after) {
      let query = client.from(table).select('*').eq(table === 'stores' ? 'id' : 'store_id', storeId)
        .order('server_updated_at').order('id').limit(500);
      if (after) {
        // Timestamp dan id berasal dari PostgreSQL; batasi format sebelum menyusun filter PostgREST.
        if (!/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(after.timestamp) || !/^[\da-f-]{36}$/i.test(after.id)) {
          throw new CloudSetupError('INVALID_CLOUD_DATA');
        }
        query = query.or(`server_updated_at.gt.${after.timestamp},and(server_updated_at.eq.${after.timestamp},id.gt.${after.id})`);
      }
      const { data, error } = await query;
      if (error || !data) throw new CloudSetupError('SERVER_TIDAK_TERJANGKAU');
      return data;
    },
    async listOwnStoreIds() {
      try {
        const { data, error, status } = await client.from('stores').select('id');
        if (error) return { ids: [], error: { message: error.message, status } };
        return { ids: (data ?? []).map((row) => String(row.id)), error: null };
      } catch (cause) {
        return { ids: [], error: { message: cause instanceof Error ? cause.message : 'Server tidak terjangkau', status: 0 } };
      }
    },
  };
}

/**
 * Error yang bukan salah datanya: internet mati, sesi habis, server sibuk atau rusak.
 * Push dihentikan dan dicoba lagi nanti; retry_count tidak ditambah.
 */
function isTransientError(error: RemoteError): boolean {
  return error.status === 0 || error.status === 401 || error.status === 408 || error.status === 429 || error.status >= 500;
}

export interface PushResult {
  /** Jumlah baris antrean yang terkirim dan dihapus dari antrean. */
  pushed: number;
  /** Jumlah baris yang ditolak server (tetap di antrean, retry_count bertambah). */
  failed: number;
  /** Pesan error jika push dihentikan di tengah jalan (internet mati, sesi habis, server bermasalah). */
  abortedBy: string | null;
}

async function runPush(remote: SyncRemote, batchSize: number, scope?: { storeId: string; ownerId: string }): Promise<PushResult> {
  const result: PushResult = { pushed: 0, failed: 0, abortedBy: null };
  const queue = sortQueueForPush(await db.sync_queue.toArray());
  if (scope && queue.some(item => item.table_name === 'stores'
    ? item.payload.id !== scope.storeId || item.payload.owner_user_id !== scope.ownerId
    : item.payload.store_id !== scope.storeId)) throw new CloudSetupError('BUKAN_PEMILIK_TOKO');

  /** Mengirim satu kelompok. Mengembalikan false jika push harus dihentikan. */
  async function send(table: SyncTableName, batch: SyncQueueItem[]): Promise<boolean> {
    const error = await remote.upsert(
      table,
      batch.map((item) => item.payload),
    );
    if (!error) {
      // Aman walau record berubah saat dikirim: enqueueSync mengganti baris antrean dengan nomor baru,
      // jadi menghapus nomor lama tidak menghapus perubahan yang lebih baru.
      await db.sync_queue.bulkDelete(batch.map((item) => item.id as number));
      result.pushed += batch.length;
      return true;
    }
    if (isTransientError(error)) {
      result.abortedBy = error.message;
      return false;
    }
    if (batch.length > 1) {
      // Satu baris bermasalah menggagalkan seluruh kelompok; kirim satu per satu untuk menemukannya.
      for (const item of batch) {
        if (!(await send(table, [item]))) return false;
      }
      return true;
    }
    const [item] = batch;
    await db.sync_queue.update(item.id as number, { retry_count: item.retry_count + 1, last_error: error.message });
    result.failed += 1;
    return true;
  }

  for (const table of PUSH_TABLE_ORDER) {
    const items = queue.filter((item) => item.table_name === table);
    for (let start = 0; start < items.length; start += batchSize) {
      if (!(await send(table, items.slice(start, start + batchSize)))) return result;
    }
  }
  return result;
}

let activePush: Promise<PushResult> | null = null;

/**
 * Mengirim isi sync_queue ke server mengikuti PUSH_TABLE_ORDER. Baris yang berhasil dihapus dari antrean;
 * yang ditolak tetap di antrean dengan retry_count + 1 dan last_error.
 * Panggilan yang tumpang-tindih digabung: selama satu push berjalan, pemanggil lain menunggu hasil yang sama.
 * Syarat boleh push (ada client, ada sesi, toko bukan Mode Lokal) diperiksa oleh pemanggil.
 */
export function pushQueue(remote: SyncRemote, options: { batchSize?: number } = {}): Promise<PushResult> {
  if (!activePush) {
    activePush = runPush(remote, Math.max(1, options.batchSize ?? PUSH_BATCH_SIZE)).finally(() => {
      activePush = null;
    });
  }
  return activePush;
}

export type CloudSetupErrorCode =
  | 'SERVER_TIDAK_TERJANGKAU'
  | 'AKUN_SUDAH_PUNYA_TOKO'
  | 'MULTIPLE_CLOUD_STORES' | 'LOCAL_DATA_PRESENT' | 'INVALID_CLOUD_DATA'
  | 'BUKAN_PEMILIK_TOKO';

export class CloudSetupError extends Error {
  readonly code: CloudSetupErrorCode;

  constructor(code: CloudSetupErrorCode) {
    super(code);
    this.name = 'CloudSetupError';
    this.code = code;
  }
}

export const CLOUD_SETUP_ERROR_MESSAGES: Record<CloudSetupErrorCode, string> = {
  SERVER_TIDAK_TERJANGKAU: 'Tidak bisa menghubungi server. Periksa internet lalu coba lagi.',
  AKUN_SUDAH_PUNYA_TOKO: 'Akun ini sudah punya data toko. Gunakan email lain.',
  MULTIPLE_CLOUD_STORES: 'Akun ini memiliki lebih dari satu toko. Tidak ada data yang diambil. Hubungi pengelola toko.',
  LOCAL_DATA_PRESENT: 'HP ini sudah menyimpan data toko. Data yang ada tidak diganti.',
  INVALID_CLOUD_DATA: 'Data toko di cloud belum lengkap. Jika HP lama masih tersedia, sinkronkan dulu, lalu coba masuk lagi.',
  BUKAN_PEMILIK_TOKO: 'Akun ini bukan pemilik toko di HP ini. Masuk dengan email yang dipakai saat menghubungkan toko.',
};

async function fetchOwnStoreIds(remote: SyncRemote): Promise<string[]> {
  const { ids, error } = await remote.listOwnStoreIds();
  if (error) throw new CloudSetupError('SERVER_TIDAK_TERJANGKAU');
  return ids;
}

type CloudRow = Record<string, unknown> & { id: string };

function toLocalRow(row: Record<string, unknown>, table: SyncTableName, storeId: string, ownerId: string): CloudRow {
  if (typeof row.id !== 'string' || !row.id ||
      (table === 'stores' ? row.id !== storeId || row.owner_user_id !== ownerId : row.store_id !== storeId)) {
    throw new CloudSetupError('INVALID_CLOUD_DATA');
  }
  const local: CloudRow = { ...row, id: row.id };
  delete local.server_updated_at;
  // Baris cloud lama belum punya flag; turunkan dari kategori agar sama dengan migrasi di perangkat.
  if (table === 'stock_items') {
    if (local.is_packaging == null) {
      const kategori = normalizeStockCategory(typeof local.category_name === 'string' ? local.category_name : null);
      if (kategori?.toLocaleLowerCase('id') === 'kemasan') local.is_packaging = true;
    }
    if (local.is_deleted == null) local.is_deleted = false;
    if (local.stock_type == null) local.stock_type = 'raw';
    if (local.production_inputs == null) local.production_inputs = [];
    const splitStock = usesRawReadyStock({
      name: typeof local.name === 'string' ? local.name : '',
      category_name: typeof local.category_name === 'string' ? local.category_name : null,
      is_packaging: local.is_packaging === true,
    });
    if (local.raw_qty == null) {
      const currentQty = typeof local.current_qty === 'number' ? local.current_qty : 0;
      if (splitStock) {
        local.raw_qty = currentQty;
        local.current_qty = 0;
      } else {
        local.raw_qty = 0;
        if (typeof local.current_qty !== 'number') local.current_qty = 0;
      }
    } else if (!splitStock && typeof local.raw_qty === 'number' && local.raw_qty > 0) {
      const currentQty = typeof local.current_qty === 'number' ? local.current_qty : 0;
      local.current_qty = roundQty(currentQty + local.raw_qty);
      local.raw_qty = 0;
    }
  }
  if (table === 'stock_movements' && local.stock_field == null) local.stock_field = 'raw';
  // Menu cloud lama belum punya penanda hapus; anggap masih aktif.
  if (table === 'menu_items' && local.is_deleted == null) local.is_deleted = false;
  // IndexedDB menyaring tanggal sebagai string UTC. Samakan +00:00 dari PostgreSQL dengan ISO ...Z dari kasir.
  for (const key of ['updated_at', 'created_at', 'opened_at', 'closed_at']) {
    if (local[key] == null) continue;
    const value = local[key];
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new CloudSetupError('INVALID_CLOUD_DATA');
    local[key] = new Date(value).toISOString();
  }
  return local;
}

/** Perangkat kosong: buat toko untuk akun baru, atau ambil toko yang sudah dimiliki akun ini. */
export async function openCloudStoreOnEmptyDevice(remote: SyncRemote, ownerUserId: string): Promise<Store> {
  const ids = await fetchOwnStoreIds(remote);
  if (ids.length === 0) {
    const store = await createCloudStore(ownerUserId);
    if (store.owner_user_id !== ownerUserId) throw new CloudSetupError('LOCAL_DATA_PRESENT');
    return store;
  }
  if (ids.length !== 1) throw new CloudSetupError('MULTIPLE_CLOUD_STORES');
  const [storeId] = ids;
  const snapshot = new Map<SyncTableName, CloudRow[]>();
  for (const table of PUSH_TABLE_ORDER) {
    const rows: CloudRow[] = [];
    let afterId: string | null = null;
    for (;;) {
      const page = await remote.readStorePage(table, storeId, afterId);
      if (page.length === 0) break; // Batas baris Supabase dapat lebih kecil dari ukuran yang diminta.
      for (const row of page) {
        const local = toLocalRow(row, table, storeId, ownerUserId);
        if (afterId !== null && local.id <= afterId) throw new CloudSetupError('INVALID_CLOUD_DATA');
        rows.push(local);
        afterId = local.id;
      }
    }
    snapshot.set(table, rows);
  }
  if (snapshot.get('stores')?.length !== 1 || !snapshot.get('staff_pins')?.some(
    staff => staff.role === 'owner' && staff.is_active === true && typeof staff.pin_hash === 'string' && staff.pin_hash.length > 0,
  )) throw new CloudSetupError('INVALID_CLOUD_DATA');

  // Jangan buka kasir setengah jadi. Pemeriksaan kosong juga melindungi data yang dibuat tab lain selama unduhan.
  return db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) {
      if (await table.count()) throw new CloudSetupError('LOCAL_DATA_PRESENT');
    }
    for (const [name, rows] of snapshot) await db.table(name).bulkAdd(rows);
    // Ini salinan dari cloud, bukan perubahan lokal: jangan buat antrean push.
    return (await db.stores.get(storeId))!;
  });
}

/**
 * "Hubungkan ke Akun Cloud" untuk toko Mode Lokal: id toko dan semua data lokal dipertahankan.
 * Ditolak jika akun itu sudah punya toko LAIN di cloud. Toko ber-id sama boleh (mengulang proses yang terputus).
 */
export async function connectLocalStoreToCloud(remote: SyncRemote, storeId: string, ownerUserId: string): Promise<Store> {
  const remoteStoreIds = await fetchOwnStoreIds(remote);
  if (remoteStoreIds.some((id) => id !== storeId)) throw new CloudSetupError('AKUN_SUDAH_PUNYA_TOKO');
  return linkStoreToOwner(storeId, ownerUserId);
}

interface StoreScope { storeId: string; ownerId: string }

async function assertStoreOwner({ storeId, ownerId }: StoreScope) {
  if (!ownerId || ownerId === 'local' || (await db.stores.get(storeId))?.owner_user_id !== ownerId) {
    throw new CloudSetupError('BUKAN_PEMILIK_TOKO');
  }
}

// Date.parse hanya sampai milidetik; id menjadi pembeda terakhir untuk baris dari satu transaksi server.
function compareCursors(a: PullCursor, b: PullCursor): number {
  const tail = (value: string) => (value.match(/\.(\d+)/)?.[1] ?? '').padEnd(6, '0').slice(3, 6);
  return Date.parse(a.timestamp) - Date.parse(b.timestamp) || Number(tail(a.timestamp)) - Number(tail(b.timestamp)) ||
    (a.id < b.id ? -1 : Number(a.id > b.id));
}

async function pullStoreChanges(remote: ChangeRemote, scope: StoreScope) {
  const { storeId, ownerId } = scope;
  for (const table of PUSH_TABLE_ORDER) {
    let after: PullCursor | null = await db.pull_cursors.get([storeId, table]) ?? null;
    for (;;) {
      const page = await remote.readChangesPage(table, storeId, after);
      if (!page.length) {
        if (table === 'stores' && !after) throw new CloudSetupError('INVALID_CLOUD_DATA');
        break;
      }
      let last = after;
      const rows = page.map(raw => {
        const row = toLocalRow(raw, table, storeId, ownerId);
        const timestamp = raw.server_updated_at;
        if (typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp))) throw new CloudSetupError('INVALID_CLOUD_DATA');
        const next = { timestamp, id: row.id };
        if (last && compareCursors(next, last) <= 0) throw new CloudSetupError('INVALID_CLOUD_DATA');
        last = next;
        return row;
      });
      const cursor = { timestamp: page[page.length - 1].server_updated_at as string, id: rows[rows.length - 1].id };
      const target = db.table<CloudRow, string>(table);
      await db.transaction('rw', [db.stores, target, db.sync_queue, db.pull_cursors], async () => {
        await assertStoreOwner(scope); // logout / ganti akun selama permintaan jaringan
        const saved = await db.pull_cursors.get([storeId, table]);
        if (saved && (!after || compareCursors(saved, after) !== 0)) throw new Error('Sinkronisasi lain sudah memperbarui data.');
        const pending = await db.sync_queue.where('table_name').equals(table).toArray();
        const dirtyIds = new Set(pending.map(item => item.record_id));
        const clean = rows.filter(row => !dirtyIds.has(row.id));
        // Jangan panggil saveRecord: hasil unduhan tidak boleh masuk kembali ke antrean kirim.
        if (clean.length) await target.bulkPut(clean);
        await db.pull_cursors.put({ ...cursor, store_id: storeId, table_name: table });
      });
      after = cursor;
    }
  }
}

const syncInFlight = new Map<string, Promise<PushResult>>();

/** Kirim dulu, lalu ambil perubahan server meskipun perangkat ini tidak mencatat penjualan. */
export function syncStore(remote: ChangeRemote, storeId: string, ownerId: string): Promise<PushResult> {
  const key = `dkriuk-sync:${ownerId}:${storeId}`;
  const existing = syncInFlight.get(key);
  if (existing) return existing;
  const run = async () => {
    const scope = { storeId, ownerId };
    await assertStoreOwner(scope);
    const result = await runPush(remote, PUSH_BATCH_SIZE, scope);
    if (!result.abortedBy) await pullStoreChanges(remote, scope);
    return result;
  };
  // Chrome dan PWA pada origin yang sama dapat berbagi IndexedDB. Urutkan pengiriman dan unduhan antar-tab.
  const locks = globalThis.navigator?.locks;
  const promise = (locks ? locks.request(key, run) : run()).finally(() => syncInFlight.delete(key));
  syncInFlight.set(key, promise);
  return promise;
}
