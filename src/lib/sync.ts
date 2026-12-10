import type { SupabaseClient } from '@supabase/supabase-js';
import { linkStoreToOwner, type SyncTableName } from '../db/actions';
import { db } from '../db/dexie';
import { createCloudStore } from '../db/seed';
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

export function createSupabaseRemote(client: SupabaseClient): SyncRemote {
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

async function runPush(remote: SyncRemote, batchSize: number): Promise<PushResult> {
  const result: PushResult = { pushed: 0, failed: 0, abortedBy: null };
  const queue = sortQueueForPush(await db.sync_queue.toArray());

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
