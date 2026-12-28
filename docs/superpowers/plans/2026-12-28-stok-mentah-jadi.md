# Stok Mentah vs Jadi Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Memisahkan bahan stok mentah dan jadi, lalu memungkinkan pemilik mencatat produksi (mis. goreng ayam) yang menambah stok jadi dan mengurangi bahan mentah otomatis.

**Architecture:** `StockItem` menyimpan `stock_type` dan `production_inputs` (qty bahan mentah per 1 satuan jadi). Aksi `produceStockItem` di `src/db/actions.ts` mengubah stok dan menulis `StockMovement` alasan `'production'` dalam satu transaksi Dexie + sync queue. Kasir tidak berubah karena menu sudah memakai `stock_links`.

**Tech Stack:** React 19 + TypeScript strict + Vite + Tailwind 4 + Dexie/IndexedDB + Vitest (`node`, `fake-indexeddb`, `TZ=Asia/Jakarta`).

**Spec:** `docs/superpowers/specs/2026-12-28-stok-mentah-jadi-design.md`

## Global Constraints
- UI copy, error messages, komentar, dan nama tes berbahasa Indonesia; kode error `SCREAMING_SNAKE_CASE` di `ActionErrorCode`.
- Semua mutasi lewat `src/db/actions.ts`; tulis record + `enqueueSync` dalam satu transaksi `rw` yang menyertakan `db.sync_queue`.
- Jangan `await` Web Crypto di dalam transaksi Dexie; boolean tidak bisa diindeks IndexedDB.
- Stok boleh pecahan, dibulatkan 3 desimal (`roundQty`); jumlah produksi harus > 0.
- Data lama tanpa `stock_type`/`production_inputs` dianggap `raw`/`[]`.
- `npm test` memakai Node 22.14.0 (`PATH="$HOME/.nvm/versions/node/v22.14.0/bin:$PATH"`); verifikasi akhir `npm test` dan `npm run build`.

## Review Focus
- Data lama dari Dexie, cloud, dan file cadangan tanpa field baru tetap valid sebagai bahan mentah → tes Task 1.
- Produksi dengan stok mentah kurang tidak boleh mengubah stok/antrean apa pun → tes Task 2.
- Bahan mentah yang dihapus tidak boleh tertinggal di resep produksi bahan jadi → tes Task 2.
- Bahan jadi yang resepnya kosong atau item bukan `finished` tidak boleh bisa diproduksi → tes Task 2.
- Bahan kemasan tidak boleh muncul di filter `Mentah` dan tidak boleh dipilih sebagai bahan mentah resep → tes Task 2 & Task 4.

---

### Task 1: Model, migrasi Dexie, schema Supabase, seed, sync & backup

**Files:**
- Modify: `src/types/models.ts`
- Modify: `src/db/dexie.ts`
- Modify: `src/db/seed.ts`
- Modify: `src/lib/sync.ts`
- Modify: `src/lib/backup.ts`
- Modify: `supabase/schema.sql`
- Test: `src/db/dexie.test.ts`, `src/db/seed.test.ts`, `src/lib/sync.test.ts`, `src/lib/backup.test.ts`

**Interfaces:**
- Produces: `StockType = 'raw' | 'finished'`; `StockItem.stock_type?: StockType`; `StockItem.production_inputs?: MenuStockLink[]`; `StockMovement.reason` termasuk `'production'`; baris lama di Dexie/cloud/cadangan menjadi `stock_type: 'raw'`, `production_inputs: []`.

- [ ] **Step 1: Tulis tes gagal**
  - `dexie.test.ts`: buka DB versi lama dengan `stock_items` berisi baris tanpa field baru, buka `db` versi terbaru, harapkan `stock_type === 'raw'` dan `production_inputs` array kosong.
  - `seed.test.ts`: seed `stock_items` punya `stock_type: 'raw'` dan `production_inputs: []`.
  - `sync.test.ts`: baris cloud `stock_items` lama tanpa field baru setelah `toLocalRow`/pull punya `stock_type: 'raw'`, `production_inputs: []`.
  - `backup.test.ts`: cadangan lama tanpa field baru dipulihkan dengan nilai default tersebut.

- [ ] **Step 2: Jalankan tes untuk memastikan gagal**
  Run: `npm test -- src/db/dexie.test.ts src/db/seed.test.ts src/lib/sync.test.ts src/lib/backup.test.ts`
  Expected: FAIL karena field/ normalisasi belum ada.

- [ ] **Step 3: Implementasi**
  - `models.ts`: tambah `export type StockType = 'raw' | 'finished';`; field opsional di `StockItem`; tambah `'production'` ke union `reason` `StockMovement`.
  - `dexie.ts`: `this.version(9).stores({}).upgrade((tx) => tx.table('stock_items').toCollection().modify((stock: StockItem) => { stock.stock_type ??= 'raw'; stock.production_inputs ??= []; }));`.
  - `seed.ts`: setiap `StockItem` seed mendapat `stock_type: 'raw'`, `production_inputs: []`.
  - `sync.ts`: di `toLocalRow` blok `stock_items`, isi default `stock_type = 'raw'` dan `production_inputs = []` bila null/undefined.
  - `backup.ts`: `migrasiStokLama` normalisasi kedua field yang sama.
  - `supabase/schema.sql`: di `stock_items` tambah kolom `stock_type text not null default 'raw'`, `production_inputs jsonb not null default '[]'::jsonb`; `alter table ... add column if not exists` untuk keduanya; tambah check `stock_type in ('raw','finished')` secara idempoten (drop constraint if exists lalu add). Di `stock_movements` perbarui check reason agar menerima `'production'` (drop constraint if exists `stock_movements_reason_check`, lalu add ulang dengan 5 nilai).

- [ ] **Step 4: Jalankan tes untuk memastikan lulus**
  Run: `npm test -- src/db/dexie.test.ts src/db/seed.test.ts src/lib/sync.test.ts src/lib/backup.test.ts`
  Expected: PASS.

### Task 2: Aksi simpan resep produksi, hapus referensi, dan `produceStockItem`

**Files:**
- Modify: `src/db/actions.ts`
- Modify: `src/lib/stockHistory.ts`
- Test: `src/db/actions.test.ts`, `src/lib/stockHistory.test.ts`

**Interfaces:**
- Consumes: field `StockItem.stock_type` dan `StockItem.production_inputs` dari Task 1.
- Produces: `ActionErrorCode` ditambah `'RESEP_PRODUKSI_TIDAK_VALID' | 'PRODUKSI_TIDAK_DIDUKUNG'`; `SaveStockItemInput` ditambah `stockType?: StockType; productionInputs?: MenuStockLink[]`; `ProduceStockInput { stockItemId: string; qty: number; note?: string }`; `produceStockItem(input: ProduceStockInput): Promise<StockItem>`; helper `stockMovementLabel(movement: Pick<StockMovement, 'reason' | 'delta_qty'>): string`.

- [ ] **Step 1: Tulis tes gagal di `src/db/actions.test.ts`**
  1. `saveStockItem` bahan baru `stockType: 'finished'` dengan `productionInputs: [{ stock_item_id: 'ayam-mentah', qty: 1 }]` menyimpan `stock_type` dan `production_inputs`; resep ke bahan kemasan, bahan `finished`, diri sendiri, duplikat, atau qty ≤ 0 ditolak `RESEP_PRODUKSI_TIDAK_VALID`. Mengubah ke `raw` atau mencentang kemasan mengosongkan `production_inputs`.
  2. `produceStockItem`: ayam mentah 20, ayam goreng 5 dengan resep 1:1, produksi 10 → ayam goreng 15, ayam mentah 10, dua `StockMovement` alasan `'production'` (delta `+10` dan `-10`, catatan memuat `Ayam Goreng`), masing-masing stok + movement masuk `sync_queue`.
  3. Stok mentah kurang (mis. minta 30) ditolak `STOK_TIDAK_CUKUP`; stok dan antrean sync tidak berubah. Qty 0/negatif/NaN ditolak `JUMLAH_TIDAK_VALID`.
  4. Bahan bukan `finished` atau bahan jadi tanpa resep ditolak `PRODUKSI_TIDAK_DIDUKUNG`.
  5. `deleteStockItem` bahan mentah melepasnya dari `production_inputs` bahan jadi lain dan mengantrekan `stock_items` bahan jadi itu.
  6. `stockHistory.test.ts`: `stockMovementLabel` mengembalikan `Hasil produksi` untuk `production` delta positif dan `Dipakai produksi` untuk delta negatif; label alasan lain tetap.

- [ ] **Step 2: Jalankan tes untuk memastikan gagal**
  Run: `npm test -- src/db/actions.test.ts src/lib/stockHistory.test.ts`
  Expected: FAIL karena aksi/helper belum ada.

- [ ] **Step 3: Implementasi**
  - `actions.ts`: tambah dua kode error dan pesan di `ERROR_MESSAGES` halaman pemanggil nanti. Perluas `SaveStockItemInput`; di `saveStockItem` normalisasi `stockType` (`'finished'` hanya jika bukan kemasan) dan `productionInputs` lewat helper validasi yang mengecek `db.stock_items` di dalam transaksi (ada, `store_id` sama, tidak terhapus, aktif, bukan kemasan, `stock_type !== 'finished'`, bukan id sendiri, qty finite > 0, tidak duplikat). Simpan field pada record baru/edit.
  - `deleteStockItem`: transaksi juga membaca semua `stock_items` toko; untuk tiap bahan jadi yang `production_inputs`-nya memuat `deleted.id`, buang link itu, update `updated_at`, `put`, dan `enqueueSync('stock_items', ...)`.
  - `produceStockItem`: implementasi sesuai spesifikasi desain; pakai `roundQty`, satu `now`, perbarui semua stok terdampak dan tulis movement `'production'` untuk masing-masing, sync tiap record; kembalikan stok bahan jadi terbaru. Catatan default `Produksi ${nama bahan jadi}`; `note` input di-trim dan dipakai bila tidak kosong.
  - `stockHistory.ts`: tambah `stockMovementLabel`; `STOCK_MOVEMENT_LABELS` tetap mencakup semua alasan (`production: 'Produksi'`).

- [ ] **Step 4: Jalankan tes untuk memastikan lulus**
  Run: `npm test -- src/db/actions.test.ts src/lib/stockHistory.test.ts`
  Expected: PASS.

### Task 3: Helper rencana produksi & UI Stok (filter jenis, form, tombol Selesai Produksi)

**Files:**
- Create: `src/lib/stockProduction.ts`
- Modify: `src/pages/InventoryPage.tsx`
- Test: `src/lib/stockProduction.test.ts`, `src/pages/InventoryPage.test.tsx`

**Interfaces:**
- Consumes: `StockType`, `produceStockItem`, `saveStockItem` field baru, `stockMovementLabel` dari Task 1–2.
- Produces: `buildProductionPlan(finishedStock: StockItem, stockById: ReadonlyMap<string, StockItem>, qty: number): ProductionPlan` dengan `{ requestedQty, items: { stockItemId, name, unit, availableQty, neededQty, remainingQty, isEnough }[], canProduce }`; `StockTypeFilter = 'all' | 'raw' | 'finished'`; `filterStockItems` menerima `type`; komponen `ProductionSheet` dan `StockFormSheet`/`StockHistoryList` tetap export-able untuk tes.

- [ ] **Step 1: Tulis tes gagal**
  - `src/lib/stockProduction.test.ts`: resep 2 bahan (ayam mentah qty 1, bumbu qty 0.5), stok ayam 20 bumbu 3, produksi 6 → needed 6 & 3, remaining 14 & 0, `canProduce: true`; produksi 7 → bumbu kurang, `canProduce: false`; qty 0/negatif → `canProduce: false`.
  - `InventoryPage.test.tsx`: `filterStockItems` dengan `type: 'raw'` menampilkan bahan raw non-kemasan, `type: 'finished'` hanya `stock_type: 'finished'`; `ProductionSheet` (render `ToastProvider`) menampilkan judul `Selesai Produksi: Ayam Goreng`, input jumlah, pratinjau `+` hasil dan `−` bahan mentah, pesan stok mentah kurang; `StockHistoryList` menampilkan label `Hasil produksi`/`Dipakai produksi`.

- [ ] **Step 2: Jalankan tes untuk memastikan gagal**
  Run: `npm test -- src/lib/stockProduction.test.ts src/pages/InventoryPage.test.tsx`
  Expected: FAIL.

- [ ] **Step 3: Implementasi**
  - `stockProduction.ts`: hitung rencana dari `finishedStock.production_inputs` dan `stockById` memakai `roundQty`; qty tidak valid → `canProduce: false`; link tanpa stok dianggap available 0.
  - `InventoryPage.tsx`:
    - `StockFilterOptions` tambah `type?: StockTypeFilter`; filter `raw` = bukan finished dan bukan kemasan; `finished` = `stock_type === 'finished'`; tambah state + baris tombol filter `Jenis Bahan` (Semua / Mentah / Jadi) dan reset filter.
    - Kartu stok: badge `Jadi` untuk finished; tombol primary `+ Selesai Produksi` hanya untuk finished dengan `production_inputs?.length` > 0 sebelum baris Restock/Penyesuaian.
    - `StockFormSheet`: state `stockType` dan `productionRows` (reuse pola `StockLinkRow`); select `Jenis Bahan`; bila `Jadi` dan bukan kemasan tampilkan fieldset `Resep Produksi` (pilih bahan mentah aktif non-kemasan/non-finished + qty). Saat simpan kirim `stockType`, `productionInputs` (kosong bila mentah/kemasan). Tampilkan pesan error baru untuk `RESEP_PRODUKSI_TIDAK_VALID`.
    - `ProductionSheet`: props `{ stock, stockItems, onClose }`; input jumlah pakai `parseQty`, pratinjau via `buildProductionPlan` dan `stockById`, tombol simpan disabled bila `!canProduce`; submit `produceStockItem`, toast `Ayam Goreng +10 potong` (plus ringkasan mentah berkurang), panggil `onClose`; error pakai `describeError`. Tambah `{ kind: 'production'; stock }` di `StockSheetState` dan render sheet.
    - `StockHistoryList`: pakai `stockMovementLabel(movement)` untuk judul baris.
  - `PosPage` tidak diubah; pastikan menu yang tertaut ke bahan jadi tetap berfungsi lewat tes build.

- [ ] **Step 4: Jalankan tes, typecheck, dan build**
  Run: `npm test && npm run build`
  Expected: seluruh tes PASS, `tsc --noEmit` bersih, `vite build` sukses.
