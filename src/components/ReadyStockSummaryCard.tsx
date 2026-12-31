import { formatUnitTotals, type UnitTotal } from '../lib/readyStockSummary';

interface SoldSummaryView {
  soldTotals?: UnitTotal[];
  /** Nama field lama, tetap didukung agar pemanggil lama tidak rusak. */
  movedTotals?: UnitTotal[];
}

/** Kartu total ayam terjual hari ini di layar Kasir. */
export function ReadyStockSummaryCard({ summary }: { summary: SoldSummaryView }) {
  const totals = summary.soldTotals ?? summary.movedTotals ?? [];
  if (totals.length === 0) return null;

  return (
    <section className="mb-4" aria-label="Ringkasan terjual hari ini">
      <div className="rounded-2xl bg-success-soft p-3">
        <p className="text-xs font-semibold text-success">Total Terjual Hari Ini</p>
        <p className="mt-1 text-2xl font-bold tabular-nums">{formatUnitTotals(totals)}</p>
      </div>
    </section>
  );
}
