import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/dexie';
import { createCloudStore, createLocalStore } from '../db/seed';
import { logoutCloudStore } from './deviceLogout';

const ownerId = 'account-a';
const ok = async () => {};
async function syncedStore() {
  const store = await createCloudStore(ownerId);
  await db.sync_queue.clear(); // Fixture: initial push acknowledged.
  return { storeId: store.id, ownerId };
}

beforeEach(async () => { await db.delete(); await db.open(); });

describe('logout di HP ini', () => {
  it('mengakhiri sesi lalu melepas data toko sehingga akun lain dapat dibuka di perangkat yang sama', async () => {
    const request = await syncedStore();
    const signOut = vi.fn(ok);
    await logoutCloudStore(request, signOut);
    expect(signOut).toHaveBeenCalledOnce();
    for (const table of db.tables) expect(await table.count()).toBe(0);
    const next = await createCloudStore('account-b');
    expect(next.owner_user_id).toBe('account-b');
    expect(await db.staff_pins.where('store_id').equals(request.storeId).count()).toBe(0);
  });

  it('tidak mengakhiri sesi saat model lokal adalah satu-satunya salinan', async () => {
    const local = await createLocalStore();
    const signOut = vi.fn(ok);
    await expect(logoutCloudStore({ storeId: local.id, ownerId: 'local' }, signOut)).rejects.toThrow('pemilik toko cloud');
    expect(await db.menu_items.count()).toBe(6);
    expect(signOut).not.toHaveBeenCalled();
  });

  it('tidak mengakhiri sesi atau menghapus data yang belum terkirim', async () => {
    const store = await createCloudStore(ownerId);
    const signOut = vi.fn(ok);
    await expect(logoutCloudStore({ storeId: store.id, ownerId }, signOut)).rejects.toThrow('belum terkirim');
    expect(await db.sync_queue.count()).toBe(15);
    expect(signOut).not.toHaveBeenCalled();
  });

  it('menolak akun yang berbeda dan toko tidak dikenal', async () => {
    const request = await syncedStore();
    const signOut = vi.fn(ok);
    await expect(logoutCloudStore({ ...request, ownerId: 'account-b' }, signOut)).rejects.toThrow('pemilik toko cloud');
    await expect(logoutCloudStore({ ...request, storeId: 'unknown' }, signOut)).rejects.toThrow('pemilik toko cloud');
    expect(signOut).not.toHaveBeenCalled();
    expect(await db.stores.get(request.storeId)).toBeDefined();
  });

  it('kegagalan verifikasi cloud atau sign-out tidak menghapus salinan lokal', async () => {
    const request = await syncedStore();
    const pins = await db.staff_pins.toArray();
    await expect(logoutCloudStore(request, async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    expect(await db.staff_pins.toArray()).toEqual(pins);
    expect(await db.stores.get(request.storeId)).toBeDefined();
  });

  it('memeriksa ulang antrean sesudah jaringan selesai agar perubahan tab lain tidak hilang', async () => {
    const request = await syncedStore();
    await expect(logoutCloudStore(request, async () => {
      await db.sync_queue.add({ table_name: 'categories', record_id: 'new', payload: {}, created_at: new Date().toISOString(), last_error: null, retry_count: 0 });
    })).rejects.toThrow('belum terkirim');
    expect(await db.sync_queue.count()).toBe(1);
    expect(await db.stores.count()).toBe(1);
    expect(await db.menu_items.count()).toBe(6);
  });

  it('semua tabel tetap utuh jika ditemukan data toko lain saat melepas salinan', async () => {
    const request = await syncedStore();
    const item = (await db.menu_items.toArray())[0];
    await db.menu_items.add({ ...item, id: 'other-menu', store_id: 'another-store' });
    const before = await db.menu_items.toArray();
    await expect(logoutCloudStore(request, ok)).rejects.toThrow('toko lain');
    expect(await db.menu_items.toArray()).toEqual(before);
    expect(await db.staff_pins.count()).toBe(2);
    expect(await db.stores.count()).toBe(1);
  });
});
