import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RevenueBarChart, TopItemsChart } from './ReportCharts';

describe('grafik laporan', () => {
  it('menampilkan batang omzet dengan label dan nilai lengkap', () => {
    const html = renderToStaticMarkup(
      <RevenueBarChart
        title="Omzet per Hari"
        buckets={[
          { key: '19 Des', label: '19 Des', total: 20000, count: 1 },
          { key: '20 Des', label: '20 Des', total: 30000, count: 2 },
        ]}
      />,
    );

    expect(html).toContain('Omzet per Hari');
    expect(html).toContain('min-w-0');
    expect(html).toContain('20 Des');
    expect(html).toContain('Rp 30.000');
    expect(html).toContain('2 pesanan');
  });

  it('menampilkan pesan kosong bila tidak ada omzet', () => {
    const html = renderToStaticMarkup(<RevenueBarChart title="Omzet per Jam" buckets={[]} />);

    expect(html).toContain('Belum ada penjualan pada rentang ini.');
  });

  it('menampilkan pesan kosong bila semua batang harian bernilai nol', () => {
    const html = renderToStaticMarkup(
      <RevenueBarChart title="Omzet per Hari" buckets={[{ key: '20 Des', label: '20 Des', total: 0, count: 0 }]} />,
    );

    expect(html).toContain('Belum ada penjualan pada rentang ini.');
  });

  it('menyediakan ringkasan batang untuk pembaca layar', () => {
    const html = renderToStaticMarkup(
      <RevenueBarChart
        title="Omzet per Hari"
        buckets={[{ key: '20 Des', label: '20 Des', total: 30000, count: 2 }]}
      />,
    );

    expect(html).toContain('sr-only');
    expect(html).toContain('Rp 30.000');
  });

  it('menampilkan menu terlaris dengan porsi dan lebar batang', () => {
    const html = renderToStaticMarkup(
      <TopItemsChart
        items={[
          { name: 'Ayam Goreng', qty: 5, total: 50000 },
          { name: 'Es Teh', qty: 2, total: 8000 },
        ]}
      />,
    );

    expect(html).toContain('Menu Terlaris');
    expect(html).toContain('Ayam Goreng');
    expect(html).toContain('5 porsi');
    expect(html).toContain('width:100%');
  });

  it('memformat jumlah porsi pecahan sesuai Indonesia', () => {
    const html = renderToStaticMarkup(<TopItemsChart items={[{ name: 'Ayam Goreng', qty: 2.5, total: 25000 }]} />);

    expect(html).toContain('2,5 porsi');
  });

  it('menampilkan pesan kosong bila belum ada menu terjual', () => {
    const html = renderToStaticMarkup(<TopItemsChart items={[]} />);

    expect(html).toContain('Belum ada penjualan pada rentang ini.');
  });
});
