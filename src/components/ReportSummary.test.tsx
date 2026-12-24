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
