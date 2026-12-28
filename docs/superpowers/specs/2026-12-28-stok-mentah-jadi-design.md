# Desain: Stok Mentah vs Jadi dan Produksi

## Intent
Pemilik bisa memantau sisa ayam goreng siap jual di HP tanpa mengecek etalase langsung. Bahan mentah (mis. Ayam Mentah) dan bahan jadi (mis. Ayam Goreng) dibedakan; saat pemilik mencatat selesai menggoreng, stok jadi bertambah dan stok mentah otomatis berkurang. Kasir tetap bekerja seperti biasa: menjual menu yang terhubung ke stok jadi.

## Goals
- `StockItem` punya tipe `raw` / `finished`; data lama otomatis `raw`.
- Bahan jadi bisa punya resep produksi berisi bahan mentah dan jumlahnya per 1 satuan hasil.
- Tombol **Selesai Produksi** pada bahan jadi di halaman Stok (khusus pemilik) menambah stok jadi, mengurangi bahan mentah, dan mencatat `StockMovement` alasan `production`.
- Tab/filter **Jenis Bahan** (Semua / Mentah / Jadi) dan badge **Jadi** di daftar stok.
- Menunya di Kasir tetap memakai `stock_links` yang ada; bila menunya tertaut ke stok jadi, badge `Stok: N` dan `Habis` otomatis mengikuti stok jadi.
- Riwayat stok menampilkan mutasi produksi.

## Non-goals / Anti-goals
- Tidak menambah peran/permission baru; halaman Stok tetap hanya bisa dibuka dalam Mode Pemilik dan kasir tidak mencatat produksi.
- Tidak mendukung produksi bertingkat (bahan jadi menjadi input bahan jadi lain), multi-output, atau satu resep menghasilkan beberapa produk.
- Tidak mengubah perhitungan HPP/laba atau laporan keuangan.
- Tidak membuat tabel baru; resep produksi menempel pada `StockItem` bahan jadi.

## Constraints
- Supabase tanpa grant DELETE; semua perubahan data lewat `src/db/actions.ts` dengan `enqueueSync` dalam transaksi Dexie `rw` yang sama.
- `supabase/schema.sql` idempoten dan diterapkan manual: kolom baru + constraint `stock_movements.reason` diperbarui.
- Data lama dari Dexie, cloud, dan cadangan harus tetap valid (`stock_type` tidak ada = `raw`, `production_inputs` tidak ada = `[]`).
- UI, pesan error, komentar, dan nama tes berbahasa Indonesia; kode error `SCREAMING_SNAKE_CASE`.
- Stok boleh pecahan (pembulatan 3 desimal); jumlah produksi harus > 0.

## Approaches
1. **Tipe + resep produksi menempel di `StockItem` (dipilih)**: tambah `stock_type` dan `production_inputs: MenuStockLink[]` (qty bahan mentah per 1 satuan hasil) pada bahan jadi, plus aksi `produceStockItem`. Tidak ada tabel baru sehingga sync/backup/schema ringan; cukup untuk alur ayam mentah → ayam goreng.
2. **Tabel `production_recipes` terpisah**: lebih fleksibel untuk banyak resep dan hasil, tapi menambah tabel sync, backup, schema, RLS, dan UI pengelolaan resep. Berlebihan untuk kebutuhan saat ini.
3. **Hanya penanda kategori tanpa tombol produksi**: paling murah, tapi pemilik harus mengurangi stok mentah dan menambah stok jadi manual dua kali; rawan selisih dan tidak mencapai tujuan memantau etalase dengan akurat.

## Design
- `src/types/models.ts`:
  - `StockType = 'raw' | 'finished'`.
  - `StockItem.stock_type?: StockType` (tidak ada = `raw`) dan `StockItem.production_inputs?: MenuStockLink[]`.
  - `StockMovement.reason` ditambah `'production'`.
- `src/lib/stockCategories.ts`: helper `isFinishedStock` / `filterStockItems` diperluas dengan filter jenis bahan (finish = `stock_type === 'finished'`; mentah = bukan finished dan bukan kemasan).
- `src/lib/stockProduction.ts`: helper rencana produksi untuk pratinjau UI dan validasi (kebutuhan tiap bahan mentah, sisa setelah produksi, cukup/tidak).
- `src/db/dexie.ts` `version(9)`: `.upgrade` mengisi `stock_type = 'raw'` dan `production_inputs = []` pada `stock_items` lama.
- `src/db/actions.ts`:
  - `SaveStockItemInput` menerima `stockType?` dan `productionInputs?`. `saveStockItem` menyimpan tipe (default `raw` untuk baru, pertahankan lama saat edit bila tidak dikirim), menormalkan resep produksi, menolak resep berisi bahan terhapus/kemasan/bahan jadi/diri sendiri/duplikat/qty ≤ 0 dengan `RESEP_PRODUKSI_TIDAK_VALID`, dan mengosongkan `production_inputs` bila bahan bukan `finished` atau kemasan. Bahan mentah nonaktif tetap boleh tersimpan di resep lama, tetapi tidak bisa diproduksi dan ditandai jelas di pratinjau.
  - `deleteStockItem`, serta perubahan bahan mentah menjadi stok jadi atau kemasan, melepas bahan itu dari `production_inputs` semua bahan jadi lain dan mengantrekan sinkronisasinya.
  - `produceStockItem({ stockItemId, qty, note? })`: transaksi `rw [db.stock_items, db.stock_movements, db.sync_queue]`. Validasi bahan ada, bukan terhapus, bertipe `finished`, dan punya resep (`PRODUKSI_TIDAK_DIDUKUNG`); `qty > 0` (`JUMLAH_TIDAK_VALID`); semua bahan mentah ada/aktif/valid (`RESEP_PRODUKSI_TIDAK_VALID`) dan stoknya cukup (`STOK_TIDAK_CUKUP`). Tambah `current_qty` bahan jadi, kurangi tiap bahan mentah, `updated_at` sama, dan tulis satu `StockMovement` alasan `'production'` per bahan yang berubah (delta negatif untuk bahan mentah, positif untuk bahan jadi; catatan = `note` atau `Produksi ${nama bahan jadi}`). Semua tersinkron dalam transaksi itu.
- `src/lib/sync.ts` & `src/lib/backup.ts`: normalisasi baris stok lama `stock_type == null -> 'raw'`, `production_inputs == null -> []`; cadangan lama tetap bisa dipulihkan.
- `supabase/schema.sql`: tambah kolom `stock_type text not null default 'raw'` + check `raw/finished`, `production_inputs jsonb not null default '[]'::jsonb`; perbarui check `stock_movements_reason_check` agar menerima `'production'` (drop constraint if exists lalu add).
- `src/db/seed.ts` & data seed: set `stock_type: 'raw'`, `production_inputs: []`.
- `src/lib/stockHistory.ts`: label `production` = `Hasil produksi` (delta positif) / `Dipakai produksi` (delta negatif), catatan tetap ditampilkan.
- `src/pages/InventoryPage.tsx`:
  - `StockFormSheet`: pilihan **Jenis Bahan** (`Mentah` / `Jadi`); bila `Jadi` tampilkan fieldset **Resep Produksi** (pilih bahan mentah + qty per 1 satuan hasil, mirip bahan menu). Checkbox kemasan menyembunyikan/menonaktifkan pilihan jadi dan resep.
  - `StockTab`: filter **Jenis Bahan** (Semua / Mentah / Jadi), badge `Jadi` pada kartu, dan tombol utama **+ Selesai Produksi** pada bahan jadi yang punya resep.
  - `ProductionSheet`: input jumlah hasil, pratinjau `Bahan Jadi +N` dan tiap `Bahan Mentah -X` beserta sisa, catatan opsional, validasi stok mentah kurang sebelum simpan; memanggil `produceStockItem`, toast ringkas, lalu tutup.
- `PosPage` tidak perlu berubah: menu yang `stock_links`-nya menunjuk bahan jadi sudah otomatis menampilkan `Stok: N`, memblokir saat habis, mengurangi saat checkout, dan mengembalikan saat void.

## Open Decisions
- Label tombol generik **Selesai Produksi** untuk semua bahan jadi (bukan khusus "Selesai Goreng") agar berlaku untuk bahan jadi lain.
- Bahan kemasan tetap memakai `is_packaging`; filter `Mentah` tidak menampilkan kemasan.
