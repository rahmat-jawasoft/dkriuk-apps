# Report Page Simplification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rapikan halaman Laporan menjadi satu ringkasan untung yang mudah dipindai, dengan semua data tetap tampil dan teks yang lebih sedikit.

**Architecture:** Komponen presentasional baru di `src/components/` memisahkan kartu ringkasan dan kartu riwayat dari `ReportsPage`. `ReportsPage` tetap memegang query, state, dan aksi. Tes memakai `renderToStaticMarkup` sesuai pola proyek.

**Tech Stack:** React 19, TypeScript strict, Tailwind CSS 4, Vitest, `fake-indexeddb`.

**Spec:** `docs/superpowers/specs/2026-12-24-report-page-simplify-design.md`

## Global Constraints

- Semua teks UI dalam bahasa Indonesia.
- Semua informasi yang sekarang tampil tetap ditampilkan; tidak ada bagian yang dihapus atau dilipat.
- Tidak mengubah rumus, rentang tanggal, CSV, void, struk, atau sinkronisasi.
- Tanpa dependensi baru; mobile-first untuk layar 375px.
- Jalankan tes dengan `npm test` (sudah memakai `TZ=Asia/Jakarta`); verifikasi akhir dengan `npm run build`.
- Tes komponen memakai `renderToStaticMarkup` (bukan jsdom/testing-library).

## Review Focus

- Estimasi rugi (nilai negatif): label berubah menjadi "Estimasi Rugi" dengan nilai positif dan warna merah, tanpa minus ganda.
- Rentang tanpa data: kartu ringkasan tetap menampilkan `Rp 0` dan tidak error.
- Pesanan batal dengan saus lebih dan alasan void: badge, alasan, dan tombol struk tetap tampil; tombol Batalkan tidak muncul.
- Layar sempit: nominal panjang di baris rincian tidak menabrak label; semua saluran dan cara bayar tetap tampil.
- Pesanan dengan banyak item: ringkasan item tetap terbaca dan tombol aksi tetap punya label aksesibel.

---

### Task 1: Kartu Ringkasan Laporan

**Files:**
- Create: `src/components/ReportSummary.tsx`
- Create: `src/components/ReportSummary.test.tsx`
- Modify: `src/pages/ReportsPage.tsx`

**Interfaces:**
- Consumes: `FinanceSummary`, `SalesBreakdown` dari `../lib/calculations`; `formatRupiah`, `PAYMENT_METHOD_LABELS`, `CHANNEL_LABELS` dari `../lib/format`; tipe `PaymentMethod`, `OrderChannel` dari `../types/models`.
- Produces:
  - `ProfitSummaryCard({ summary, completedCount }: { summary: FinanceSummary; completedCount: number })`
  - `MaterialsSpendCard({ amount }: { amount: number })`
  - `SalesBreakdownCard({ breakdown }: { breakdown: SalesBreakdown })`

- [ ] **Step 1: Write the failing test**

Buat `src/components/ReportSummary.test.tsx` berisi:

```tsx
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { FinanceSummary, SalesBreakdown } from '../lib/calculations';
import { MaterialsSpendCard, ProfitSummaryCard, SalesBreakdownCard } from './ReportSummary';

const summary: FinanceSummary = {
  omzetKotor: 1_250_000,
  totalHpp: 600_000,
  labaKotor: 650_000,
  komisiOjol: 80_000,
  belanjaBahanBaku: 150_000,
  bebanOperasional: 250_000,
  estimasiLabaBersih: 320_000,
};

const breakdown: SalesBreakdown = {
  completedCount: 12,
  voidedCount: 1,
  byPaymentMethod: {
    cash: { count: 2, total: 30_000 },
    qris: { count: 1, total: 15_000 },
    ojol: { count: 0, total: 0 },
  },
  byChannel: {
    dine_in: { count: 1, total: 20_000 },
    takeaway: { count: 1, total: 10_000 },
    gofood: { count: 1, total: 15_000 },
    grabfood: { count: 0, total: 0 },
    shopeefood: { count: 0, total: 0 },
  },
};

describe('ProfitSummaryCard', () => {
  it('menampilkan rincian untung tanpa label dan hint lama', () => {
    const html = renderToStaticMarkup(<ProfitSummaryCard summary={summary} completedCount={12} />);

    expect(html).toContain('Rincian Untung');
    expect(html).toContain('12 pesanan selesai');
    expect(html).toContain('Omzet');
    expect(html).toContain('Modal bahan');
    expect(html).toContain('Untung kotor');
    expect(html).toContain('Komisi ojol');
    expect(html).toContain('Biaya operasional');
    expect(html).toContain('Estimasi Untung Bersih');
    expect(html).toContain('Rp 1.250.000');
    expect(html).toContain('-Rp 600.000');
    expect(html).toContain('Rp 320.000');
    expect(html).not.toContain('HPP');
    expect(html).not.toContain('Omzet Kotor');
    expect(html).not.toContain('Perkiraan biaya bahan');
    expect(html).not.toContain('Bagian yang diambil');
  });

  it('menampilkan Estimasi Rugi dengan nilai positif saat hasil negatif', () => {
    const html = renderToStaticMarkup(
      <ProfitSummaryCard summary={{ ...summary, estimasiLabaBersih: -50_000 }} completedCount={1} />,
    );

    expect(html).toContain('Estimasi Rugi');
    expect(html).toContain('Rp 50.000');
    expect(html).not.toContain('Estimasi Untung Bersih');
    expect(html).not.toContain('-Rp 50.000');
  });

  it('tetap aman untuk rentang tanpa data', () => {
    const kosong: FinanceSummary = {
      omzetKotor: 0,
      totalHpp: 0,
      labaKotor: 0,
      komisiOjol: 0,
      belanjaBahanBaku: 0,
      bebanOperasional: 0,
      estimasiLabaBersih: 0,
    };
    const html = renderToStaticMarkup(<ProfitSummaryCard summary={kosong} completedCount={0} />);

    expect(html).toContain('0 pesanan selesai');
    expect(html).toContain('Rp 0');
  });
});

describe('MaterialsSpendCard', () => {
  it('menampilkan nominal dan satu catatan pendek', () => {
    const html = renderToStaticMarkup(<MaterialsSpendCard amount={150_000} />);

    expect(html).toContain('Belanja Bahan Baku');
    expect(html).toContain('Rp 150.000');
    expect(html).toContain('Modal bahan sudah dihitung per porsi, jadi tidak dikurangkan dua kali.');
    expect(html).not.toContain('Uang keluar untuk belanja bahan');
  });
});

describe('SalesBreakdownCard', () => {
  it('menampilkan semua cara bayar dan saluran dalam baris ringkas', () => {
    const html = renderToStaticMarkup(<SalesBreakdownCard breakdown={breakdown} />);

    for (const label of [
      'Cara Bayar', 'Saluran', 'Tunai', 'QRIS', 'Ojol',
      'Makan Sini', 'Bungkus', 'GoFood', 'GrabFood', 'ShopeeFood',
    ]) {
      expect(html).toContain(label);
    }
    expect(html).toContain('2 pesanan');
    expect(html).toContain('Rp 30.000');
    expect(html).toContain('Rp 15.000');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- src/components/ReportSummary.test.tsx`
Expected: FAIL karena modul `./ReportSummary` belum ada.

- [ ] **Step 3: Implement `src/components/ReportSummary.tsx`**

Ekspor tiga komponen dengan signature di bagian Interfaces. Aturan yang sudah ditetapkan:

- `ProfitSummaryCard`: section `aria-label="Rincian Untung"` dengan kartu `rounded-2xl border border-stone-200 bg-white p-4 shadow-xs`. Judul `h3` "Rincian Untung", keterangan `{completedCount} pesanan selesai`. Daftar `dl` berisi baris: Omzet (`summary.omzetKotor`), Modal bahan (`-summary.totalHpp`), Untung kotor (`summary.labaKotor`, diberi garis atas), Komisi ojol (`-summary.komisiOjol`), Biaya operasional (`-summary.bebanOperasional`). Baris terakhir panel terpisah: label "Estimasi Rugi" bila `estimasiLabaBersih < 0` (nilai `Math.abs`) dengan warna merah `bg-red-50 text-red-700`, selain itu "Estimasi Untung Bersih" dengan `bg-emerald-50 text-emerald-700`; nominal `text-xl font-bold tabular-nums`.
- Baris rincian memakai `flex items-start justify-between gap-3`, label `min-w-0`, nilai `shrink-0 font-bold tabular-nums`; label dan nilai tidak memakai hint/teks penjelasan.
- `MaterialsSpendCard`: section `aria-label="Belanja Bahan Baku"` dengan judul dan nominal di baris atas, lalu satu paragraf `text-xs text-stone-600`: "Modal bahan sudah dihitung per porsi, jadi tidak dikurangkan dua kali."
- `SalesBreakdownCard`: section `aria-label="Rincian Pembayaran dan Saluran"`, grid `gap-4 sm:grid-cols-2`. Kolom "Cara Bayar" memakai urutan `cash`, `qris`, `ojol`; kolom "Saluran" memakai `dine_in`, `takeaway`, `gofood`, `grabfood`, `shopeefood`. Tiap baris: label + `· {count} pesanan` (count `text-xs text-stone-500`) di kiri, nominal `font-semibold tabular-nums` di kanan; semua tetap tampil walau nol.

- [ ] **Step 4: Ganti ringkasan lama di `ReportsPage.tsx` dengan komponen baru**

- Impor `MaterialsSpendCard`, `ProfitSummaryCard`, `SalesBreakdownCard`.
- Hapus lokal `SummaryRow` beserta pemakaiannya, konstanta `PAYMENT_METHODS` dan `CHANNELS`, serta variabel `isLoss`.
- Ganti blok dari `<div className="mt-2 grid gap-3">` (dua kartu Omzet/Untung) sampai akhir section "Rincian Pembayaran dan Saluran" dengan urutan:
  1. `<ProfitSummaryCard summary={summary} completedCount={breakdown.completedCount} />` (bungkus `mt-2`).
  2. `<section className="mt-3" aria-label="Grafik Laporan">` berisi grid grafik yang sama tanpa `h3` "Grafik".
  3. `<div className="mt-3 grid gap-3">` berisi `<MaterialsSpendCard amount={summary.belanjaBahanBaku} />` dan `<SalesBreakdownCard breakdown={breakdown} />`.
- Biarkan tombol CSV, riwayat, void sheet, dan receipt modal apa adanya untuk task ini.

- [ ] **Step 5: Run test dan verifikasi**

Run: `npm test -- src/components/ReportSummary.test.tsx && npm run build`
Expected: semua tes lulus dan build sukses.

- [ ] **Step 6: Commit**

```bash
git add src/components/ReportSummary.tsx src/components/ReportSummary.test.tsx src/pages/ReportsPage.tsx
git commit -m "Simplify report profit summary and breakdown cards"
```

---

### Task 2: Kartu Riwayat Transaksi Ringkas

**Files:**
- Create: `src/components/ReportOrderCard.tsx`
- Create: `src/components/ReportOrderCard.test.tsx`
- Modify: `src/pages/ReportsPage.tsx`

**Interfaces:**
- Consumes: tipe `Order` dari `../types/models`; `CHANNEL_LABELS`, `PAYMENT_METHOD_LABELS`, `formatRupiah`, `formatTanggal` dari `../lib/format`.
- Produces:
  - `export interface OrderCardProps { order: Order; onVoid: () => void; onShowReceipt: () => void }`
  - `export function OrderCard({ order, onVoid, onShowReceipt }: OrderCardProps)`

- [ ] **Step 1: Write the failing test**

Buat `src/components/ReportOrderCard.test.tsx` berisi:

```tsx
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Order } from '../types/models';
import { OrderCard } from './ReportOrderCard';

function order(overrides: Partial<Order> = {}): Order {
  return {
    id: 'o1',
    store_id: 'toko-1',
    shift_id: 'shift-1',
    order_number: 'AG-261224-001',
    channel: 'dine_in',
    payment_method: 'cash',
    items: [
      {
        cart_key: 'a',
        menu_item_id: 'm1',
        name: 'Ayam Goreng Krispi',
        variant_name: null,
        sambal_option: null,
        note: '',
        qty: 2,
        unit_price: 15_000,
        unit_hpp: 7_000,
        subtotal_revenue: 30_000,
        subtotal_hpp: 14_000,
        stock_links: [],
      },
      {
        cart_key: 'b',
        menu_item_id: 'm2',
        name: 'Es Teh Manis',
        variant_name: null,
        sambal_option: null,
        note: '',
        qty: 1,
        unit_price: 5_000,
        unit_hpp: 1_000,
        subtotal_revenue: 5_000,
        subtotal_hpp: 1_000,
        stock_links: [],
      },
    ],
    total_revenue: 35_000,
    total_hpp: 15_000,
    commission_amount: 0,
    cash_received: 50_000,
    change_amount: 15_000,
    status: 'completed',
    void_reason: null,
    cashier_name: 'Ani',
    created_at: '2026-12-24T05:30:00.000Z',
    updated_at: '2026-12-24T05:30:00.000Z',
    ...overrides,
  };
}

describe('OrderCard ringkas', () => {
  it('menampilkan pesanan selesai lengkap dengan aksi', () => {
    const html = renderToStaticMarkup(<OrderCard order={order()} onVoid={() => {}} onShowReceipt={() => {}} />);

    expect(html).toContain('AG-261224-001');
    expect(html).toContain('Rp 35.000');
    expect(html).toContain('2x Ayam Goreng Krispi, 1x Es Teh Manis');
    expect(html).toContain('Makan Sini');
    expect(html).toContain('Tunai');
    expect(html).toContain('Ani');
    expect(html).toContain('Lihat Struk');
    expect(html).toContain('Batalkan');
    expect(html).toContain('aria-label="Batalkan pesanan AG-261224-001"');
  });

  it('menampilkan badge, alasan void, dan tetap menyediakan tombol struk untuk pesanan batal', () => {
    const html = renderToStaticMarkup(
      <OrderCard
        order={order({
          status: 'voided',
          void_reason: 'Salah input',
          extra_sauce: true,
        })}
        onVoid={() => {}}
        onShowReceipt={() => {}}
      />,
    );

    expect(html).toContain('Dibatalkan');
    expect(html).toContain('Saus Lebih');
    expect(html).toContain('Alasan: Salah input');
    expect(html).toContain('Lihat Struk');
    expect(html).not.toContain('>Batalkan<');
    expect(html).not.toContain('Batalkan pesanan');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- src/components/ReportOrderCard.test.tsx`
Expected: FAIL karena modul `./ReportOrderCard` belum ada.

- [ ] **Step 3: Implement `src/components/ReportOrderCard.tsx`**

Pindahkan logika `describeItems` dan `OrderCard` dari `ReportsPage.tsx` ke file baru, dengan perubahan:

- Kartu memakai padding lebih rapat: `rounded-2xl border border-stone-200 bg-white p-3 shadow-xs`.
- Baris pertama: nomor pesanan (`font-semibold tabular-nums`) dan badge "Dibatalkan" / "Saus Lebih" dalam satu baris `flex flex-wrap items-center gap-1.5`; total di kanan (`shrink-0 font-bold tabular-nums`, `line-through` dan `text-stone-500` bila batal).
- Metadata satu baris `mt-0.5 text-xs text-stone-600`: tanggal • saluran • cara bayar • kasir (semua tetap tampil).
- Ringkasan item `mt-1 line-clamp-2 text-sm break-words text-stone-800`.
- Alasan void `mt-1 text-sm break-words text-red-700` ("Alasan: ...").
- Tombol aksi `mt-2 grid gap-2` dengan `grid-cols-2` untuk pesanan aktif dan `grid-cols-1` untuk batal; label, `aria-label`, dan kelas tombol tetap seperti sebelumnya (`min-h-11`, "Lihat Struk", "Batalkan").

- [ ] **Step 4: Pakai komponen baru di `ReportsPage.tsx`**

- Impor `OrderCard` dari `../components/ReportOrderCard`.
- Hapus definisi lokal `describeItems`, `OrderCardProps`, `OrderCard`, konstanta `CARD`, dan impor `CHANNEL_LABELS` bila tidak lagi terpakai.
- Pastikan daftar riwayat tetap memanggil `<OrderCard key={order.id} order={order} onVoid={...} onShowReceipt={...} />`.

- [ ] **Step 5: Run semua tes dan build**

Run: `npm test && npm run build`
Expected: semua tes lulus dan build sukses.

- [ ] **Step 6: Commit**

```bash
git add src/components/ReportOrderCard.tsx src/components/ReportOrderCard.test.tsx src/pages/ReportsPage.tsx
git commit -m "Compact report transaction cards"
```
