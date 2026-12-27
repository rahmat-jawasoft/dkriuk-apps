import { CHANNEL_LABELS, formatRupiah, formatTanggal, PAYMENT_METHOD_LABELS } from '../lib/format';
import type { Order } from '../types/models';

const CARD = 'min-w-0 rounded-2xl border border-stone-200 bg-white p-3 shadow-xs';
const SECONDARY_BUTTON = 'min-h-11 rounded-xl bg-stone-100 px-4 font-medium text-stone-800 hover:bg-stone-200 disabled:opacity-50';

/** Ringkasan isi pesanan dalam satu baris, mis. "2x Ayam Goreng Krispi, 1x Es Teh Manis". */
export function describeItems(order: Order): string {
  return order.items.map((item) => `${item.qty}x ${item.name}`).join(', ');
}

export interface OrderCardProps {
  order: Order;
  onVoid: () => void;
  onShowReceipt: () => void;
}

export function OrderCard({ order, onVoid, onShowReceipt }: OrderCardProps) {
  const isVoided = order.status === 'voided';
  return (
    <li className={CARD}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <p className="font-semibold tabular-nums">{order.order_number}</p>
          {isVoided && (
            <span className="inline-block rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
              Dibatalkan
            </span>
          )}
          {order.extra_sauce === true && (
            <span className="inline-block rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
              Saus Lebih
            </span>
          )}
        </div>
        <p className={`shrink-0 font-bold tabular-nums ${isVoided ? 'text-stone-500 line-through' : ''}`}>
          {formatRupiah(order.total_revenue)}
        </p>
      </div>
      <p className="mt-0.5 text-xs text-stone-600">
        {formatTanggal(order.created_at)} • {CHANNEL_LABELS[order.channel]} • {PAYMENT_METHOD_LABELS[order.payment_method]} •{' '}
        {order.cashier_name}
      </p>
      <p className="mt-1 line-clamp-2 text-sm break-words text-stone-800">{describeItems(order)}</p>
      {isVoided && order.void_reason && <p className="mt-1 text-sm break-words text-red-700">Alasan: {order.void_reason}</p>}

      <div className={`mt-2 grid gap-2 ${isVoided ? 'grid-cols-1' : 'grid-cols-2'}`}>
        <button type="button" onClick={onShowReceipt} aria-label={`Lihat struk ${order.order_number}`} className={SECONDARY_BUTTON}>
          Lihat Struk
        </button>
        {!isVoided && (
          <button
            type="button"
            onClick={onVoid}
            aria-label={`Batalkan pesanan ${order.order_number}`}
            className="min-h-11 rounded-xl border border-red-200 bg-red-50 px-4 font-semibold text-red-700 hover:bg-red-100"
          >
            Batalkan
          </button>
        )}
      </div>
    </li>
  );
}
