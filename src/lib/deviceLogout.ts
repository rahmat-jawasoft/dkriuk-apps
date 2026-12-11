import { db } from '../db/dexie';
import { supabase } from './supabase';

interface LogoutRequest {
  storeId: string;
  ownerId: string;
}

async function assertReady({ storeId, ownerId }: LogoutRequest) {
  const store = await db.stores.get(storeId);
  if (!store || store.owner_user_id === 'local' || store.owner_user_id !== ownerId || await db.stores.count() !== 1) {
    throw new Error('Hanya pemilik toko cloud yang sedang dibuka yang bisa keluar dari akun.');
  }
  if (await db.sync_queue.count() !== 0) {
    throw new Error('Masih ada data yang belum terkirim. Sinkronkan dulu sebelum keluar.');
  }
}

/** Pastikan toko memang bisa diambil kembali oleh pemilik, sebelum melepas satu-satunya salinan di HP. */
async function endDeviceSession({ storeId, ownerId }: LogoutRequest) {
  if (!supabase || !navigator.onLine) throw new Error('Hubungkan HP ke internet untuk keluar dengan aman.');
  const { data, error: authError } = await supabase.auth.getUser();
  if (authError || data.user?.id !== ownerId) throw new Error('Sesi pemilik tidak dapat diverifikasi. Masuk lagi dengan akun toko ini.');

  const { data: stores, error } = await supabase.from('stores').select('id').eq('owner_user_id', ownerId).limit(2);
  if (error || stores?.length !== 1 || stores[0].id !== storeId) {
    throw new Error('Toko belum bisa dipastikan dapat dibuka kembali dari cloud. Salinan di HP ini tetap disimpan.');
  }
  const { error: logoutError } = await supabase.auth.signOut({ scope: 'local' });
  if (logoutError) throw new Error('Server belum mengonfirmasi logout. Data toko tetap di HP ini. Masuk lagi dengan akun toko yang sama, lalu ulangi.');
}

/** Tidak digunakan untuk Mode Lokal. Tidak ada DELETE ke server ataupun perubahan sesi perangkat lain. */
export async function logoutCloudStore(request: LogoutRequest, endSession = endDeviceSession): Promise<void> {
  await db.transaction('r', [db.stores, db.sync_queue], () => assertReady(request));
  await endSession(request);
  // Jaringan tidak ditunggu di dalam transaksi. Baca ulang: tab lain bisa saja mencatat penjualan saat logout berlangsung.
  await db.transaction('rw', db.tables, async () => {
    await assertReady(request);
    for (const table of db.tables) {
      if (table.name === 'stores' || table.name === 'sync_queue') continue;
      await table.where('store_id').equals(request.storeId).delete();
      if (await table.count()) throw new Error('Ada data dari toko lain di HP ini. Data lokal tidak dihapus.');
    }
    await db.stores.delete(request.storeId);
  });
  try {
    localStorage.removeItem('dkriuk_active_staff_id');
    localStorage.removeItem('dkriuk_welcome_hidden');
  } catch { /* Pilihan tampilan tidak diperlukan untuk keluar. */ }
}
