# Laporan: Ringkasan Sederhana, Semua Data Tetap Tampil

Tanggal: 2026-12-24
Status: Menunggu persetujuan

## Maksud dan alasan

Halaman Laporan saat ini terasa padat karena banyak teks penjelasan, angka yang
muncul berulang, dan kartu riwayat yang ramai. Pemilik warung perlu bisa membaca
laporan dengan cepat di layar HP tanpa kehilangan informasi apa pun.

## Tujuan

- Semua informasi yang sekarang tampil tetap ditampilkan dan terlihat langsung
  (tidak ada bagian yang dihapus atau dilipat di balik tombol).
- Angka utama hanya muncul sekali; tidak ada kartu ringkasan yang mengulang isi
  kartu hitungan untung.
- Label memakai bahasa sehari-hari; penjelasan panjang dihapus atau dipendekkan
  menjadi satu catatan singkat.
- Rincian cara bayar, saluran, dan riwayat transaksi lebih mudah dipindai.

## Bukan tujuan

- Tidak mengubah rumus, rentang tanggal, CSV, void, struk, atau sinkronisasi.
- Tidak menambah grafik atau fitur baru.
- Tidak mengubah halaman lain.

## Kendala

- Mobile-first (layar 375px); React 19 + TypeScript strict + Tailwind 4.
- Semua teks UI dalam bahasa Indonesia.
- Tanpa dependensi baru; perilaku dan data yang ada dipertahankan.

## Pendekatan

1. **Satu ringkasan, sisanya rincian (dipilih).** Gabungkan dua kartu atas dan
   "Hitungan Untung" menjadi satu kartu rincian untung; ringkas rincian
   pembayaran dan kartu riwayat. Semua bagian tetap tampil.
2. **Tabel padat.** Semua angka masuk tabel rapi. Ditolak karena terasa seperti
   spreadsheet dan kurang nyaman di layar HP.
3. **Bersihkan teks saja.** Hapus hint dan paragraf tanpa menata ulang. Ditolak
   karena angka Omzet dan Untung masih berulang sehingga tetap membingungkan.

## Rancangan

Urutan halaman:

1. Judul, pilihan rentang tanggal, dan label tanggal (tetap).
2. **Rincian Untung** — satu kartu menggantikan kartu Omzet Kotor, kartu Estimasi
   Untung Bersih, dan kartu Hitungan Untung:
   - Omzet → Modal bahan → Untung kotor → Komisi ojol → Biaya operasional →
     Estimasi untung bersih/rugi.
   - Baris terakhir diberi penekanan warna hijau/merah; bila rugi memakai label
     "Estimasi Rugi" dan nilai positif seperti perilaku sekarang.
   - Jumlah pesanan selesai tampil sebagai keterangan singkat di dekat Omzet.
   - Hint panjang dihapus; label disederhanakan ("Total Modal (HPP)" → "Modal
     bahan", "Potongan Komisi Ojol" → "Komisi ojol", "Beban Operasional" →
     "Biaya operasional").
3. **Grafik** — Omzet per Jam/Hari dan Menu Terlaris (tetap).
4. **Belanja Bahan Baku** — satu baris angka dengan catatan pendek satu kalimat:
   modal bahan sudah dihitung per porsi, jadi tidak dikurangkan dua kali.
5. **Cara Bayar** dan **Saluran** — baris ringkas: label dan jumlah pesanan di
   kiri, nominal di kanan; tetap dua kolom di layar lebar, bertumpuk di HP.
6. Tombol **Unduh Laporan CSV**.
7. **Riwayat Transaksi** — kartu lebih ringkas: nomor dan total di baris pertama,
   metadata dalam satu baris kecil, daftar menu, lalu tombol "Lihat Struk" dan
   "Batalkan". Badge status, alasan void, dan perilaku tombol tetap sama.

Semua data yang tampil sekarang (status batal, saus lebih, alasan void, kasir,
saluran, cara bayar, struk) tetap ada.

## Yang diputuskan builder

- Detail tipografi, jarak, dan gaya visual kartu agar konsisten dengan halaman
  lain.
- Cara memecah komponen kecil agar bisa diuji dengan `renderToStaticMarkup`.
- Penambahan tes fokus untuk kartu rincian untung dan riwayat ringkas.

## Verifikasi

- `npm test` lulus (termasuk tes baru untuk tampilan ringkasan laporan).
- `npm run build` (`tsc --noEmit && vite build`) lulus.
