import { ArrowRight, ClipboardCheck, Pencil } from 'lucide-react';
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
  return (
    <Sheet
      title={
        <>
          <ClipboardCheck size={24} className="shrink-0 text-orange-700" aria-hidden="true" />
          Crosscheck Pesanan
        </>
      }
      description="Cocokkan sekali lagi pesanan pembeli sebelum lanjut bayar."
      onClose={onClose}
    >
      <div className="rounded-xl border border-stone-200 bg-stone-100 p-3">
        <p className="text-sm text-stone-600">
          {itemCount} Item • {CHANNEL_LABELS[channel]}
        </p>
        <p className="text-3xl font-bold tabular-nums">{formatRupiah(total)}</p>
      </div>

      <ul className="mt-3 divide-y divide-stone-200 border-y border-stone-200">
        {lines.map((line) => {
          const options = [line.variantName, line.sambalOption].filter(Boolean).join(' • ');
          return (
            <li key={line.id} className="py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2">
                  <span className="mt-0.5 shrink-0 rounded-lg bg-orange-700 px-2 py-0.5 text-sm font-bold tabular-nums text-white">
                    {line.qty}×
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-orange-800">
                      <span className="sr-only">Kategori: </span>{line.categoryName}
                    </p>
                    <p className="font-semibold break-words">{line.menuName}</p>
                    {options !== '' && <p className="text-sm text-stone-600">{options}</p>}
                    {line.note.trim() !== '' && (
                      <p className="mt-1 rounded-lg bg-amber-50 px-2 py-1 text-sm break-words text-amber-800">
                        Catatan: {line.note}
                      </p>
                    )}
                    <p className="mt-1 text-sm tabular-nums text-stone-600">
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

      <button
        type="button"
        onClick={onProceed}
        className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-orange-700 px-4 font-semibold text-white transition hover:bg-orange-800 active:scale-[0.98]"
      >
        Sesuai, Lanjut Bayar
        <ArrowRight size={18} aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onEdit}
        className="mt-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-stone-100 px-4 font-medium text-stone-800 hover:bg-stone-200"
      >
        <Pencil size={18} aria-hidden="true" />
        Ubah Pesanan
      </button>
    </Sheet>
  );
}
