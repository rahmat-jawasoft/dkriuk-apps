import { getEffectivePaymentMethod } from '../lib/calculations';
import { CHANNEL_LABELS, formatRupiah, formatTanggal, PAYMENT_METHOD_LABELS } from '../lib/format';
import type { Order } from '../types/models';

const CARD = 'card min-w-0 p-3';
const SECONDARY_BUTTON = 'btn btn-secondary';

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
            <span className="inline-block rounded-full border border-danger-border bg-danger-soft px-2 py-0.5 text-xs font-semibold text-danger">
              Dibatalkan
            </span>
          )}
          {order.extra_sauce === true && (
            <span className="inline-block rounded-full border border-warning-border bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning">
              Saus Lebih
            </span>
          )}
        </div>
        <p className={`shrink-0 font-bold tabular-nums ${isVoided ? 'text-subtle line-through' : ''}`}>
          {formatRupiah(order.total_revenue)}
        </p>
      </div>
      <p className="mt-0.5 text-xs text-muted">
        {formatTanggal(order.created_at)} • {CHANNEL_LABELS[order.channel]} •{' '}
        {PAYMENT_METHOD_LABELS[getEffectivePaymentMethod(order)]} • {order.cashier_name}
      </p>
      <p className="mt-1 line-clamp-2 text-sm break-words text-ink-soft">{describeItems(order)}</p>
      {isVoided && order.void_reason && <p className="mt-1 text-sm break-words text-danger">Alasan: {order.void_reason}</p>}

      <div className={`mt-2 grid gap-2 ${isVoided ? 'grid-cols-1' : 'grid-cols-2'}`}>
        <button type="button" onClick={onShowReceipt} aria-label={`Lihat struk ${order.order_number}`} className={SECONDARY_BUTTON}>
          Lihat Struk
        </button>
        {!isVoided && (
          <button
            type="button"
            onClick={onVoid}
            aria-label={`Batalkan pesanan ${order.order_number}`}
            className="btn btn-soft-danger"
          >
            Batalkan
          </button>
        )}
      </div>
    </li>
  );
}
