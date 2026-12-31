import { ArrowRight, ClipboardCheck, Pencil } from 'lucide-react';
import { useState } from 'react';
import { CHANNEL_LABELS, formatRupiah } from '../lib/format';
import type { OrderChannel } from '../types/models';
import { Sheet } from './Sheet';

export interface CrosscheckLine {
  id: string;
  categoryName: string;
  menuName: string;
  variantName: string | null;
  sambalOption: string | null;
  note: string;
  qty: number;
  unitPrice: number;
  subtotal: number;
}

interface OrderCrosscheckModalProps {
  lines: readonly CrosscheckLine[];
  total: number;
  itemCount: number;
  channel: OrderChannel;
  /** Lanjut ke pembayaran setelah pesanan dikonfirmasi. */
  onProceed: () => void;
  /** Tutup crosscheck dan buka keranjang untuk mengubah pesanan. */
  onEdit: () => void;
  onClose: () => void;
}

/** Bottom sheet sebelum pembayaran: kasir mengecek ulang seluruh pesanan pembeli. */
export function OrderCrosscheckModal({
  lines,
  total,
  itemCount,
  channel,
  onProceed,
  onEdit,
  onClose,
}: OrderCrosscheckModalProps) {
  const [isConfirmed, setIsConfirmed] = useState(false);

  return (
    <Sheet
      title={
        <>
          <ClipboardCheck size={24} className="shrink-0 text-brand" aria-hidden="true" />
          Crosscheck Pesanan
        </>
      }
      description="Cocokkan sekali lagi pesanan pembeli sebelum lanjut bayar."
      onClose={onClose}
    >
      <div className="rounded-xl border border-line bg-surface-muted p-3">
        <p className="meta-text">
          {itemCount} Item • {CHANNEL_LABELS[channel]}
        </p>
        <p className="text-3xl font-bold tabular-nums">{formatRupiah(total)}</p>
      </div>

      <ul className="mt-3 divide-y divide-line border-y border-line">
        {lines.map((line) => {
          const options = [line.variantName, line.sambalOption].filter(Boolean).join(' • ');
          return (
            <li key={line.id} className="py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2">
                  <span className="mt-0.5 shrink-0 rounded-lg bg-brand px-2 py-0.5 text-sm font-bold tabular-nums text-white">
                    {line.qty}×
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-brand-ink">
                      <span className="sr-only">Kategori: </span>{line.categoryName}
                    </p>
                    <p className="font-semibold break-words">{line.menuName}</p>
                    {options !== '' && <p className="text-sm text-muted">{options}</p>}
                    {line.note.trim() !== '' && (
                      <p className="mt-1 rounded-lg bg-warning-soft px-2 py-1 text-sm break-words text-warning">
                        Catatan: {line.note}
                      </p>
                    )}
                    <p className="mt-1 text-sm tabular-nums text-muted">
                      {formatRupiah(line.unitPrice)} × {line.qty}
                    </p>
                  </div>
                </div>
                <p className="shrink-0 font-bold tabular-nums">{formatRupiah(line.subtotal)}</p>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="mt-3 flex items-center justify-between gap-3">
        <span className="font-semibold">Total</span>
        <span className="text-xl font-bold tabular-nums">{formatRupiah(total)}</span>
      </div>

      <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-surface p-3 transition-colors duration-150 hover:bg-surface-muted">
        <input
          type="checkbox"
          checked={isConfirmed}
          onChange={(event) => setIsConfirmed(event.target.checked)}
          className="mt-0.5 h-6 w-6 shrink-0 accent-brand"
        />
        <span className="min-w-0">
          <span className="block font-semibold">Pesanan sudah sesuai semua</span>
          <span className="block text-sm text-muted">
            Centang dulu sebelum lanjut ke pembayaran.
          </span>
        </span>
      </label>

      <button
        type="button"
        onClick={onProceed}
        disabled={!isConfirmed}
        className="btn btn-primary mt-3 w-full min-h-12"
      >
        Sesuai, Lanjut Bayar
        <ArrowRight size={18} aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onEdit}
        className="btn btn-secondary mt-2 w-full"
      >
        <Pencil size={18} aria-hidden="true" />
        Ubah Pesanan
      </button>
    </Sheet>
  );
}
