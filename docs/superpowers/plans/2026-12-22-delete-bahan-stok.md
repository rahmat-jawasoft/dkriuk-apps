# Hapus Bahan Stok (soft-delete) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Menambahkan aksi hapus bahan stok berbasis penanda `is_deleted` yang menjaga riwayat, void, dan sinkronisasi cloud.

**Architecture:** Local Dexie adalah source of truth; semua mutasi lewat `src/db/actions.ts` dengan `enqueueSync` dalam transaksi yang sama. Bahan terhapus tetap ada sebagai baris (soft-delete) karena Supabase tanpa DELETE grant dan `stock_movements` ber-FK ke `stock_items`.

**Tech Stack:** React 19 + TypeScript strict + Vite + Tailwind 4 + Dexie/IndexedDB + Vitest (`node`, `fake-indexeddb`, `TZ=Asia/Jakarta`).

**Spec:** `docs/superpowers/specs/2026-12-22-delete-bahan-stok-design.md`

## Global Constraints
- UI copy, error messages, komentar, dan nama tes berbahasa Indonesia; kode error `SCREAMING_SNAKE_CASE` (`ActionErrorCode` di `src/db/actions.ts`).
- Setiap mutasi menulis record + `enqueueSync`/`saveRecord` dalam **satu** transaksi Dexie `rw` yang menyertakan `db.sync_queue`.
- Jangan `await` Web Crypto di dalam transaksi Dexie; boolean tidak bisa diindeks di IndexedDB (pakai `.filter()`).
- Uang integer rupiah; stok boleh pecahan.
- `npm test` menjalankan `TZ=Asia/Jakarta vitest run`; `npm run build` menjalankan `tsc --noEmit && vite build`.

## Review Focus
- Bahan yang dihapus tetap bisa di-void pada order lama → tes di Task 2 memastikan `voidOrder` tetap mengembalikan stok ke baris ber-`is_deleted`.
- Menu lama yang `stock_links`-nya mengarah ke bahan terhapus tidak boleh tampil sebagai opsi kosong di formulir menu → tes render di Task 4 + penyaringan link.
- `store.extra_sauce_stock` yang merujuk ke bahan terhapus harus dikosongkan agar Pengaturan & kasir tidak memotong bahan hantu → tes di Task 2.
- Ketuk dobel tombol hapus / pemanggilan ulang harus idempoten dan hanya 1 baris antrean sync → tes di Task 2.
- Data lama (tanpa `is_deleted`) dari Dexie, cloud, maupun file cadangan harus dianggap belum terhapus → tes di Task 1 & Task 3.

---

### Task 1: Model, migrasi Dexie, dan skema Supabase

**Files:**
- Modify: `src/types/models.ts` (`StockItem`)
- Modify: `src/db/dexie.ts` (`version(4)`)
- Modify: `supabase/schema.sql` (`stock_items`)
- Test: `src/db/dexie.test.ts`

**Interfaces:**
- Produces: `StockItem.is_deleted?: boolean` (tidak ada / `false` = belum terhapus); `db` versi 4 menjamin `is_deleted === false` pada baris lama.

- [ ] **Step 1: Tulis tes gagal di `src/db/dexie.test.ts`**

Tambah tes: buat `Dexie('dkriuk_kasir')` versi 1 dengan tabel `stock_items` berisi 1 baris tanpa `is_deleted`, tutup, buka `db`, lalu harapkan `(await db.stock_items.get('box'))?.is_deleted === false`.

- [ ] **Step 2: Jalankan tes untuk memastikan gagal**

Run: `npm test -- src/db/dexie.test.ts`
Expected: FAIL (`is_deleted` undefined).

- [ ] **Step 3: Implementasi**

`src/types/models.ts`: tambah `is_deleted?: boolean; // Penanda hapus sementara; baris tetap ada untuk riwayat & sinkronisasi. Data lama tidak punya field ini.` pada `StockItem`.
`src/db/dexie.ts`: tambah `this.version(4).stores({}).upgrade((tx) => tx.table('stock_items').toCollection().modify((stock: StockItem) => { stock.is_deleted = false; }));`.
`supabase/schema.sql`: tambah `is_deleted boolean not null default false,` pada definisi `create table if not exists public.stock_items`, dan `alter table public.stock_items add column if not exists is_deleted boolean not null default false;` setelah blok `alter table` existing untuk `stock_items`.

- [ ] **Step 4: Jalankan tes untuk memastikan lulus**

Run: `npm test -- src/db/dexie.test.ts`
Expected: PASS.

### Task 2: Aksi `deleteStockItem` dan penjagaan di `actions.ts`

**Files:**
- Modify: `src/db/actions.ts`
- Test: `src/db/actions.test.ts`

**Interfaces:**
- Consumes: `StockItem.is_deleted?: boolean`, `enqueueSync` dari Task 1.
- Produces: `deleteStockItem(input: { storeId: string; stockItemId: string }): Promise<StockItem>`; `ActionErrorCode` tidak berubah.

- [ ] **Step 1: Tulis tes gagal di `src/db/actions.test.ts`**

Tambah `describe('deleteStockItem', ...)` dengan helper seed yang sama seperti blok tes stok, mencakup:
1. `deleteStockItem` menandai `is_deleted: true` dan `is_active: false`, tidak mengubah `current_qty`, tidak membuat `stock_movements`, dan tepat 1 baris `sync_queue` untuk `stock_items` dengan payload terbaru.
2. Memanggil ulang untuk id yang sama bersifat idempoten (tidak menambah antrean sync).
3. Bahan milik toko lain atau id tidak ada → `ActionError('STOK_TIDAK_DITEMUKAN')`.
4. Jika `store.extra_sauce_stock.stock_item_id` sama dengan bahan terhapus, `store.extra_sauce_stock` menjadi `null` dan ada 1 baris antrean `stores`.
5. Setelah terhapus, `adjustStock`, `saveStockItem` (edit), `saveMenu` (memakai link bahan itu), dan `updateStore` (saus lebih memakai bahan itu) ditolak.
6. `voidOrder` pada order lama yang memakai bahan terhapus tetap mengembalikan `current_qty` dan mencatat `void_restore`.

- [ ] **Step 2: Jalankan tes untuk memastikan gagal**

Run: `npm test -- src/db/actions.test.ts -t "deleteStockItem"`
Expected: FAIL (`deleteStockItem` belum ada).

- [ ] **Step 3: Implementasi**

`src/db/actions.ts`:
- Tambah `export interface DeleteStockItemInput { storeId: string; stockItemId: string }` dan `export async function deleteStockItem(input: DeleteStockItemInput): Promise<StockItem>` tepat setelah `saveStockItem`. Transaksi `rw [db.stock_items, db.stores, db.menu_items, db.sync_queue]`: ambil stock, tolak `STOK_TIDAK_DITEMUKAN` bila tidak ada / `store_id !== storeId`; bila `existing.is_deleted === true` kembalikan `existing`; buat `deleted = { ...existing, is_deleted: true, is_active: false, updated_at: new Date().toISOString() }`, `put` + `enqueueSync('stock_items', deleted)`; jika `store.extra_sauce_stock?.stock_item_id === deleted.id`, simpan store dengan `extra_sauce_stock: null` + `enqueueSync('stores', updatedStore)`; lepas `deleted.id` dari `stock_links` tiap menu toko itu lalu `enqueueSync('menu_items', ...)`; kembalikan `deleted`.
- Di `adjustStock`, `saveStockItem` (cabang edit), `saveMenu` (loop validasi link), dan `updateStore` (validasi saus lebih): tolak bila `stock.is_deleted === true` memakai kode error yang sudah ada (`STOK_TIDAK_DITEMUKAN` / `STOK_SAUS_TIDAK_VALID`).
- `voidOrder` sengaja tidak diubah.

- [ ] **Step 4: Jalankan tes untuk memastikan lulus**

Run: `npm test -- src/db/actions.test.ts`
Expected: PASS (termasuk tes lama).

### Task 3: Normalisasi data lama di sync & backup

**Files:**
- Modify: `src/lib/sync.ts` (`toLocalRow`)
- Modify: `src/lib/backup.ts` (`migrasiPenandaKemasan` atau helper migrasi baru)
- Test: `src/lib/backup.test.ts`, `src/lib/sync.test.ts`

**Interfaces:**
- Consumes: `StockItem.is_deleted?: boolean` dari Task 1.

- [ ] **Step 1: Tulis tes gagal**

`src/lib/backup.test.ts`: cadangan `stock_items` tanpa `is_deleted` dipulihkan → barisnya memiliki `is_deleted === false`.
`src/lib/sync.test.ts`: `toLocalRow` (atau alur pull yang memakainya) pada baris cloud `stock_items` tanpa `is_deleted` menghasilkan `is_deleted === false`.

- [ ] **Step 2: Jalankan tes untuk memastikan gagal**

Run: `npm test -- src/lib/backup.test.ts src/lib/sync.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementasi**

`src/lib/backup.ts`: di fungsi migrasi `stock_items`, tetapkan `is_deleted: row.is_deleted ?? false` (bila belum ada).
`src/lib/sync.ts`: di `toLocalRow`, setelah blok `is_packaging`, tambahkan `if (table === 'stock_items' && local.is_deleted == null) local.is_deleted = false;`.

- [ ] **Step 4: Jalankan tes untuk memastikan lulus**

Run: `npm test -- src/lib/backup.test.ts src/lib/sync.test.ts`
Expected: PASS.

### Task 4: UI hapus bahan di InventoryPage + penyaringan di halaman lain

**Files:**
- Modify: `src/pages/InventoryPage.tsx`
- Modify: `src/pages/PosPage.tsx`
- Modify: `src/pages/SettingsPage.tsx`
- Test: `src/pages/InventoryPage.test.tsx` (renderToStaticMarkup, sesuai konvensi tanpa jsdom)

**Interfaces:**
- Consumes: `deleteStockItem` dari Task 2; `StockItem.is_deleted` dari Task 1.

- [ ] **Step 1: Tulis tes gagal di `src/pages/InventoryPage.test.tsx`**

Tes `renderToStaticMarkup` memastikan: daftar kartu bahan yang mengandung satu item ber-`is_deleted: true` hanya merender tombol `Ubah bahan Ayam` dan `Hapus bahan Ayam`, tidak merender nama bahan terhapus; dan `MenuFormSheet` dengan menu yang `stock_links`-nya mengarah ke bahan terhapus tidak menampilkan opsi kosong. Ekspor komponen yang diperlukan untuk tes atau uji lewat `InventoryPage` bila memungkinkan tanpa jsdom (tetap mengikuti pola `renderToStaticMarkup` di proyek ini).

- [ ] **Step 2: Jalankan tes untuk memastikan gagal**

Run: `npm test -- src/pages/InventoryPage.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implementasi**

`src/pages/InventoryPage.tsx`:
- Impor `Trash2` dari `lucide-react` dan `deleteStockItem` dari `../db/actions`.
- Di `InventoryPage`, saring hasil `useLiveQuery` stok: `.filter((item) => item.is_deleted !== true)`.
- Di `StockSheetState`, tambah `{ kind: 'delete'; stock: StockItem }`.
- Buat `DeleteStockSheet({ stock, onClose })`: pakai `Sheet` dengan judul `Hapus Bahan`, `dismissible={!isBusy}`, teks peringatan bahwa bahan akan hilang dari daftar & pilihan menu, tetapi riwayat stok & transaksi tetap tersimpan; tombol `Batal` dan `Hapus` (merah) yang memanggil `deleteStockItem({ storeId: store.id, stockItemId: stock.id })`, `showToast(\`Bahan "${deleted.name}" dihapus\`)`, lalu `onClose()`; error lewat `describeError`.
- Di tiap kartu `StockTab`, tambah tombol `Hapus Bahan` dengan `aria-label={`Hapus bahan ${stock.name}`}` dan ikon `Trash2` yang membuka sheet konfirmasi; render sheet saat `sheet?.kind === 'delete'`.
- Di `MenuFormSheet`, saat inisialisasi `stockLinks`, buang link yang `stock_item_id`-nya tidak ada di daftar stok aktif/tersaring (bahan terhapus sudah disaring di `InventoryPage`), sehingga tidak tampil `<option>` kosong.

`src/pages/PosPage.tsx`: saring `is_deleted !== true` pada `useLiveQuery` `stock_items` (menjaga `remainingStockById` dan pilihan kemasan).
`src/pages/SettingsPage.tsx`: tambahkan `stock.is_deleted !== true` pada filter `sauceOptions`.

- [ ] **Step 4: Jalankan tes, typecheck, dan build**

Run: `npm test && npm run build`
Expected: PASS semua tes, `tsc --noEmit` bersih, `vite build` sukses.
