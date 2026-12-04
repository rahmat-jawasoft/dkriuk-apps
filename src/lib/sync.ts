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
  | 'TOKO_SUDAH_ADA_DI_CLOUD'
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
  TOKO_SUDAH_ADA_DI_CLOUD:
    'Akun ini sudah punya data toko di cloud. Membuka toko yang sama di HP lain belum tersedia di versi ini.',
  BUKAN_PEMILIK_TOKO: 'Akun ini bukan pemilik toko di HP ini. Masuk dengan email yang dipakai saat menghubungkan toko.',
};

async function fetchOwnStoreIds(remote: SyncRemote): Promise<string[]> {
  const { ids, error } = await remote.listOwnStoreIds();
  if (error) throw new CloudSetupError('SERVER_TIDAK_TERJANGKAU');
  return ids;
}

/**
 * Daftar/masuk di perangkat yang belum punya toko: membuat toko baru milik akun itu beserta data contoh.
 * Jika akun sudah punya toko di cloud, ditolak (menarik data ke perangkat baru dikerjakan di Phase 9),
 * supaya tidak tercipta toko kedua berisi data contoh untuk akun yang sama.
 */
export async function createCloudStoreOnEmptyDevice(remote: SyncRemote, ownerUserId: string): Promise<Store> {
  const remoteStoreIds = await fetchOwnStoreIds(remote);
  if (remoteStoreIds.length > 0) throw new CloudSetupError('TOKO_SUDAH_ADA_DI_CLOUD');
  return createCloudStore(ownerUserId);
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
