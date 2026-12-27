import type { RevenueBucket, TopMenuItem } from '../lib/calculations';
import { formatQty, formatRupiah } from '../lib/format';

// min-w-0 wajib: tanpa ini kartu grafik di grid melebar mengikuti lebar SVG dan membuat halaman bisa digeser ke samping.
const CHART_CARD = 'min-w-0 rounded-2xl border border-stone-200 bg-white p-4 shadow-xs';
const EMPTY_TEXT = 'mt-3 rounded-xl bg-stone-50 p-4 text-center text-sm text-stone-600';

/** Batang omzet per hari/jam. SVG ringan: tanpa library, tetap bisa di-scroll di layar sempit. */
export function RevenueBarChart({ title, buckets }: { title: string; buckets: readonly RevenueBucket[] }) {
  const max = Math.max(0, ...buckets.map((bucket) => bucket.total));
  const totalCount = buckets.reduce((sum, bucket) => sum + bucket.count, 0);
  const step = 30;
  const width = Math.max(280, buckets.length * step + 16);
  const plotBottom = 118;
  const plotHeight = 100;
  const labelEvery = buckets.length <= 10 ? 1 : Math.ceil(buckets.length / 10);

  return (
    <section className={CHART_CARD} aria-label={title}>
      <h3 className="font-bold">{title}</h3>
      {totalCount === 0 ? (
        <p className={EMPTY_TEXT}>Belum ada penjualan pada rentang ini.</p>
      ) : (
        <>
          <div className="mt-3 overflow-x-auto">
            <svg
              role="img"
              aria-label={`${title}: omzet tertinggi ${formatRupiah(max)}`}
              viewBox={`0 0 ${width} 150`}
              className="h-40"
              style={{ minWidth: width }}
            >
              <line x1={8} y1={plotBottom} x2={width - 8} y2={plotBottom} stroke="#e7e5e4" />
              {buckets.map((bucket, index) => {
                const height = max === 0 ? 0 : Math.max(2, Math.round((bucket.total / max) * plotHeight));
                const x = 14 + index * step;
                const y = plotBottom - height;
                return (
                  <g key={bucket.key}>
                    <rect
                      x={x}
                      y={y}
                      width={18}
                      height={height}
                      rx={4}
                      className={bucket.total > 0 ? 'fill-orange-500' : 'fill-stone-200'}
                    >
                      <title>{`${bucket.label}: ${formatRupiah(bucket.total)}, ${bucket.count} pesanan`}</title>
                    </rect>
                    {index % labelEvery === 0 && (
                      <text x={x + 9} y={140} textAnchor="middle" fontSize={10} className="fill-stone-500">
                        {bucket.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
          {/* role="img" merangkum SVG jadi satu gambar; daftar ini membacakan nilai tiap batang. */}
          <dl className="sr-only">
            {buckets.map((bucket) => (
              <div key={bucket.key}>
                <dt>{bucket.label}</dt>
                <dd>
                  {formatRupiah(bucket.total)}, {bucket.count} pesanan
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs text-stone-600">
            Tertinggi {formatRupiah(max)} • {totalCount} pesanan
          </p>
        </>
      )}
    </section>
  );
}

/** Batang horizontal menu paling laku, diurutkan dari jumlah porsi terbanyak. */
export function TopItemsChart({ items }: { items: readonly TopMenuItem[] }) {
  const max = Math.max(1, ...items.map((item) => item.qty));

  return (
    <section className={CHART_CARD} aria-label="Menu Terlaris">
      <h3 className="font-bold">Menu Terlaris</h3>
      {items.length === 0 ? (
        <p className={EMPTY_TEXT}>Belum ada penjualan pada rentang ini.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {items.map((item) => (
            <li key={item.name}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate font-medium">{item.name}</span>
                <span className="shrink-0 tabular-nums text-stone-600">
                  {formatQty(item.qty)} porsi • {formatRupiah(item.total)}
                </span>
              </div>
              <div className="mt-1 h-3 rounded-full bg-stone-100">
                <div
                  className="h-3 rounded-full bg-orange-500"
                  style={{ width: `${Math.round((item.qty / max) * 100)}%` }}
                  role="meter"
                  aria-valuenow={item.qty}
                  aria-valuemin={0}
                  aria-valuemax={max}
                  aria-label={`${item.name}: ${formatQty(item.qty)} porsi`}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
