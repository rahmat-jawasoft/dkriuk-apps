# Desain: Hapus Bahan Stok (soft-delete)

## Intent
Pemilik bisa menghapus bahan stok yang salah atau sudah tidak dipakai dari daftar, tanpa menghilangkan riwayat mutasi/order maupun merusak sinkronisasi cloud.

## Goals
- Tombol *Hapus Bahan* + konfirmasi pada tiap kartu bahan di tab `Stok Bahan`.
- Bahan yang dihapus tidak tampil lagi di daftar stok, pilihan bahan resep menu, pilihan kemasan/saus kasir, maupun pengaturan "Saus Lebih".
- Riwayat `stock_movements`, `orders`, dan `voidOrder` tetap utuh; sinkronisasi tetap upsert (tanpa DELETE).

## Non-goals / Anti-goals
- Tidak ada tampilan arsip/pemulihan bahan terhapus.
- Tidak menghapus baris fisik dari Dexie atau Supabase.
- Tidak mengubah arti checkbox *"Bahan masih dipakai"* (`is_active`): menonaktifkan ≠ menghapus.

## Constraints
- Supabase tidak punya grant DELETE; `stock_movements.stock_item_id` ber-FK ke `stock_items`.
- Setiap mutasi lewat `src/db/actions.ts`, menulis `enqueueSync` dalam transaksi Dexie yang sama.
- Boolean tidak bisa diindeks di IndexedDB; saring dengan `.filter()`.
- Money integer rupiah; jumlah stok boleh pecahan.
- UI, pesan error, komentar, dan nama tes berbahasa Indonesia; kode error `SCREAMING_SNAKE_CASE`.

## Approaches
1. **Soft-delete `is_deleted` (dipilih)**: menandai baris terhapus; status berbeda dari `is_active`, kompatibel dengan FK/void/sync tanpa DELETE grant. Biaya: perubahan di 6 lapis (model, Dexie, actions, sync, backup, schema) + UI.
2. **Pakai `is_active = false` + sembunyikan**: tanpa perubahan skema, tapi "tidak dipakai" dan "dihapus" jadi satu status dan tidak bisa dibedakan di masa depan.
3. **Hapus fisik**: ditolak karena FK `stock_movements`, tidak ada grant DELETE di Supabase, dan `voidOrder` butuh baris stok untuk mengembalikan stok.

## Design
- `StockItem.is_deleted?: boolean` (opsional agar data lama/cadangan lama valid; tidak ada = false).
- `src/db/dexie.ts` `version(4)`: menandai `is_deleted = false` pada baris lama (tanpa index baru).
- `src/db/actions.ts` `deleteStockItem({ storeId, stockItemId })`: satu transaksi `rw [db.stock_items, db.stores, db.menu_items, db.sync_queue]`; set `is_deleted: true` + `is_active: false` + `updated_at`, `enqueueSync('stock_items', ...)`; idempoten bila sudah terhapus; kosongkan `store.extra_sauce_stock` dan lepas bahan itu dari `menu_items.stock_links` (keduanya ikut di-antrekan) agar kasir tidak gagal checkout. Tanpa `StockMovement`, tanpa perubahan `current_qty`. `adjustStock`, `saveStockItem` (edit), `saveMenu`, dan `updateStore` menolak bahan ber-`is_deleted`. `voidOrder` tetap mengembalikan stok ke baris terhapus.
- `src/lib/sync.ts` & `src/lib/backup.ts`: normalisasi `is_deleted == null -> false` untuk baris lama; `PUSH_TABLE_ORDER` tidak berubah.
- `supabase/schema.sql`: `is_deleted boolean not null default false` pada `stock_items` + `alter table ... add column if not exists`; grant/trigger/RLS tidak berubah.
- UI: `InventoryPage` menyaring bahan terhapus; tiap kartu ada tombol *Hapus Bahan* dengan `Sheet` konfirmasi; `MenuFormSheet` membuang `stock_links` ke bahan terhapus; `PosPage` dan `SettingsPage` menyaring bahan terhapus.
