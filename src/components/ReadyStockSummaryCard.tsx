import { formatUnitTotals, type ReadyStockSummary } from '../lib/readyStockSummary';

/** Kartu ringkasan sisa stok siap jual dan total yang ditandai siap jual hari ini di layar Kasir. */
export function ReadyStockSummaryCard({ summary }: { summary: ReadyStockSummary }) {
  if (summary.readyTotals.length === 0) return null;

  return (
    <section className="mb-4" aria-label="Ringkasan siap jual">
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-success-soft p-3">
          <p className="text-xs font-semibold text-success">Sisa Siap Jual</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{formatUnitTotals(summary.readyTotals)}</p>
        </div>
        <div className="rounded-2xl bg-surface-muted p-3">
          <p className="text-xs font-semibold text-muted">Siap Jual Hari Ini</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{formatUnitTotals(summary.movedTotals)}</p>
          <p className="text-xs text-muted">dari stok mentah</p>
        </div>
      </div>
    </section>
  );
}
