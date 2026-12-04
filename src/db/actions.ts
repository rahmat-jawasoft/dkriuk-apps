import type { SyncQueueItem } from '../types/models';
import { db } from './dexie';

export type SyncTableName = SyncQueueItem['table_name'];

/**
 * Catat record ke antrean sync. WAJIB dipanggil di dalam transaksi Dexie yang sama
 * dengan penulisan record-nya (transaksi itu harus menyertakan db.sync_queue).
 * Satu baris antrean per record: baris lama untuk record yang sama dihapus dulu.
 */
export async function enqueueSync(tableName: SyncTableName, record: { id: string }): Promise<void> {
  await db.sync_queue.where('[table_name+record_id]').equals([tableName, record.id]).delete();
  await db.sync_queue.add({
    table_name: tableName,
    record_id: record.id,
    payload: { ...record },
    created_at: new Date().toISOString(),
    retry_count: 0,
    last_error: null,
  });
}

/**
 * Simpan satu record (kategori, menu, stok, PIN, profil toko):
 * set updated_at ke waktu sekarang, put ke tabel, lalu masukkan ke antrean sync.
 */
export async function saveRecord<T extends { id: string; updated_at: string }>(
  tableName: SyncTableName,
  record: T,
): Promise<T> {
  const saved: T = { ...record, updated_at: new Date().toISOString() };
  const table = db.table<T, string>(tableName);
  await db.transaction('rw', [table, db.sync_queue], async () => {
    await table.put(saved);
    await enqueueSync(tableName, saved);
  });
  return saved;
}
