import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ReadyStockSummaryCard } from './ReadyStockSummaryCard';

describe('ReadyStockSummaryCard', () => {
  it('menampilkan total ayam terjual hari ini', () => {
    const html = renderToStaticMarkup(
      <ReadyStockSummaryCard summary={{ soldTotals: [{ unit: 'potong', qty: 12 }] }} />,
    );

    expect(html).toContain('Total Terjual Hari Ini');
    expect(html).toContain('12 potong');
    expect(html).not.toContain('Sisa Siap Jual');
  });

  it('tidak tampil bila tidak ada bahan ayam yang dilacak', () => {
    const html = renderToStaticMarkup(
      <ReadyStockSummaryCard summary={{ soldTotals: [] }} />,
    );

    expect(html).toBe('');
  });
});
