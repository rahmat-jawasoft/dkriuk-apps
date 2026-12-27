import type { FinanceSummary, SalesBreakdown } from '../lib/calculations';
import { CHANNEL_LABELS, formatRupiah, PAYMENT_METHOD_LABELS } from '../lib/format';
import type { OrderChannel, PaymentMethod } from '../types/models';

const CARD = 'min-w-0 rounded-2xl border border-stone-200 bg-white p-4 shadow-xs';
const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'qris', 'ojol'];
const CHANNELS: OrderChannel[] = ['dine_in', 'takeaway', 'gofood', 'grabfood', 'shopeefood'];

function SummaryRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-start justify-between gap-3 ${strong ? 'border-t border-stone-200 pt-2' : ''}`}>
      <dt className="min-w-0 text-stone-800">{label}</dt>
      <dd className="shrink-0 font-bold tabular-nums">{value}</dd>
    </div>
  );
}

export function ProfitSummaryCard({ summary, completedCount }: { summary: FinanceSummary; completedCount: number }) {
  const isLoss = summary.estimasiLabaBersih < 0;

  return (
    <section className={CARD} aria-label="Rincian Untung">
      <h3 className="font-bold">Rincian Untung</h3>
      <p className="mt-0.5 text-xs text-stone-600">{completedCount} pesanan selesai</p>
      <dl className="mt-3 space-y-2 text-sm">
        <SummaryRow label="Omzet" value={formatRupiah(summary.omzetKotor)} />
        <SummaryRow label="Modal bahan" value={formatRupiah(-summary.totalHpp)} />
        <SummaryRow label="Untung kotor" value={formatRupiah(summary.labaKotor)} strong />
        <SummaryRow label="Komisi ojol" value={formatRupiah(-summary.komisiOjol)} />
        <SummaryRow label="Biaya operasional" value={formatRupiah(-summary.bebanOperasional)} />
      </dl>
      <div
        className={`mt-3 flex items-baseline justify-between gap-3 rounded-xl px-3 py-2 ${
          isLoss ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'
        }`}
      >
        <span className="font-semibold">{isLoss ? 'Estimasi Rugi' : 'Estimasi Untung Bersih'}</span>
        <span className="shrink-0 text-xl font-bold tabular-nums">
          {formatRupiah(Math.abs(summary.estimasiLabaBersih))}
        </span>
      </div>
    </section>
  );
}

export function MaterialsSpendCard({ amount }: { amount: number }) {
  return (
    <section className={CARD} aria-label="Belanja Bahan Baku">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-bold text-stone-900">Belanja Bahan Baku</h3>
        <p className="shrink-0 text-lg font-bold tabular-nums text-stone-900">{formatRupiah(amount)}</p>
      </div>
      <p className="mt-1 text-xs text-stone-600">
        Modal bahan sudah dihitung per porsi, jadi tidak dikurangkan dua kali.
      </p>
    </section>
  );
}

function BreakdownRow({ label, count, total }: { label: string; count: number; total: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="min-w-0 text-stone-800">
        {label} <span className="text-xs text-stone-500">· {count} pesanan</span>
      </dt>
      <dd className="shrink-0 font-semibold tabular-nums">{formatRupiah(total)}</dd>
    </div>
  );
}

export function SalesBreakdownCard({ breakdown }: { breakdown: SalesBreakdown }) {
  return (
    <section className={CARD} aria-label="Rincian Pembayaran dan Saluran">
      <div className="grid gap-4 sm:grid-cols-2">
        <div aria-label="Per Cara Bayar">
          <h3 className="font-bold">Cara Bayar</h3>
          <dl className="mt-2 space-y-2 text-sm">
            {PAYMENT_METHODS.map((method) => (
              <BreakdownRow
                key={method}
                label={PAYMENT_METHOD_LABELS[method]}
                count={breakdown.byPaymentMethod[method].count}
                total={breakdown.byPaymentMethod[method].total}
              />
            ))}
          </dl>
        </div>
        <div className="border-t border-stone-200 pt-3 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4" aria-label="Per Saluran">
          <h3 className="font-bold">Saluran</h3>
          <dl className="mt-2 space-y-2 text-sm">
            {CHANNELS.map((channel) => (
              <BreakdownRow
                key={channel}
                label={CHANNEL_LABELS[channel]}
                count={breakdown.byChannel[channel].count}
                total={breakdown.byChannel[channel].total}
              />
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}
