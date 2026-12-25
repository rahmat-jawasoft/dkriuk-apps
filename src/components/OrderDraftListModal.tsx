import { FileText, Play, Trash } from 'lucide-react';
import { useState } from 'react';
import { CHANNEL_LABELS, formatRupiah, formatTanggal } from '../lib/format';
import type { OrderChannel } from '../types/models';
import { Sheet } from './Sheet';

export interface OrderDraftView {
  id: string;
  label: string;
  channel: OrderChannel;
  updatedAt: string;
  itemCount: number;
  total: number;
  items: string[];
}

interface OrderDraftListModalProps {
  drafts: readonly OrderDraftView[];
  onResume: (draftId: string) => void;
  onDelete: (draftId: string) => void;
  onClose: () => void;
}

/** Bottom sheet daftar pesanan yang belum dibayar dan disimpan sebagai draft. */
export function OrderDraftListModal({ drafts, onResume, onDelete, onClose }: OrderDraftListModalProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  return (
    <Sheet
      title={
        <>
          <FileText size={24} className="shrink-0 text-orange-700" aria-hidden="true" />
          Draft Pesanan
        </>
      }
      description="Pesanan yang belum selesai bisa dilanjutkan atau dihapus."
      onClose={onClose}
    >
      {drafts.length === 0 ? (
        <p className="mt-3 rounded-xl border border-stone-200 bg-stone-100 p-4 text-center text-sm text-stone-600">
          Belum ada draft. Simpan pesanan dari keranjang supaya bisa dilanjutkan nanti.
        </p>
      ) : (
        <ul className="mt-2 space-y-3">
          {drafts.map((draft) => {
            const isConfirming = confirmDeleteId === draft.id;
            return (
              <li key={draft.id} className="rounded-2xl border border-stone-200 p-3">
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 font-semibold break-words">{draft.label || 'Draft tanpa nama'}</p>
                  <p className="shrink-0 font-bold tabular-nums">{formatRupiah(draft.total)}</p>
                </div>
                <p className="mt-0.5 text-xs text-stone-600">
                  {formatTanggal(draft.updatedAt)} • {CHANNEL_LABELS[draft.channel]} • {draft.itemCount} Item
                </p>
                <ul className="mt-1.5 space-y-0.5 text-sm break-words text-stone-800">
                  {draft.items.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>

                {isConfirming ? (
                  <div className="mt-2 rounded-xl border border-red-200 bg-red-50 p-2">
                    <p className="text-sm font-medium text-red-700">Hapus draft ini?</p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-11 rounded-xl bg-white px-3 font-medium text-stone-800 hover:bg-stone-100"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onDelete(draft.id);
                        }}
                        className="min-h-11 rounded-xl bg-red-700 px-3 font-semibold text-white hover:bg-red-800"
                      >
                        Ya, Hapus
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onResume(draft.id)}
                      className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-orange-700 px-3 font-semibold text-white hover:bg-orange-800"
                    >
                      <Play size={16} aria-hidden="true" />
                      Lanjutkan
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(draft.id)}
                      aria-label={`Hapus draft ${draft.label || 'tanpa nama'}`}
                      className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 font-semibold text-red-700 hover:bg-red-100"
                    >
                      <Trash size={16} aria-hidden="true" />
                      Hapus
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}
