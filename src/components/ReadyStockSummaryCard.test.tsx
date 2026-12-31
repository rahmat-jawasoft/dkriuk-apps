import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ReadyStockSummaryCard } from './ReadyStockSummaryCard';

describe('ReadyStockSummaryCard', () => {
  it('menampilkan sisa siap jual dan total yang ditandai siap jual hari ini', () => {
    const html = renderToStaticMarkup(
      <ReadyStockSummaryCard
        summary={{
          readyTotals: [{ unit: 'potong', qty: 25 }],
          movedTotals: [{ unit: 'potong', qty: 10 }],
        }}
      />,
    );

    expect(html).toContain('Sisa Siap Jual');
    expect(html).toContain('25 potong');
    expect(html).toContain('Siap Jual Hari Ini');
    expect(html).toContain('10 potong');
    expect(html).toContain('dari stok mentah');
  });

  it('tidak tampil bila toko tidak punya bahan ayam dengan stok siap jual', () => {
    const html = renderToStaticMarkup(
      <ReadyStockSummaryCard summary={{ readyTotals: [], movedTotals: [] }} />,
    );

    expect(html).toBe('');
  });
});
