import { CircleCheck, Copy, Send, X } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { CHANNEL_LABELS, formatRupiah, formatTanggal, PAYMENT_METHOD_LABELS } from '../lib/format';
import { buildWhatsAppUrl, formatReceiptText, isValidWaPhone } from '../lib/whatsapp';
import type { Order, Store } from '../types/models';
import { useToast } from './Toast';

interface ReceiptModalProps {
  store: Store;
  order: Order;
  onClose: () => void;
  /** Teks tombol tutup di bawah. Bawaan "Pesanan Berikutnya" (dipakai layar Kasir). */
  closeLabel?: string;
}

const WA_BUTTON =
  'flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 font-semibold text-white transition hover:bg-orange-700 active:scale-[0.98]';

/** Bottom sheet struk digital: muncul setelah transaksi selesai, bisa dikirim ke WhatsApp atau disalin. */
export function ReceiptModal({ store, order, onClose, closeLabel = 'Pesanan Berikutnya' }: ReceiptModalProps) {
  const { showToast } = useToast();
  const titleId = useId();
  const phoneFieldId = useId();
  const phoneHintId = useId();
  const [phone, setPhone] = useState('');

  const receiptText = useMemo(() => formatReceiptText(store, order), [store, order]);
  const hasPhone = phone.trim() !== '';
  const isPhoneValid = !hasPhone || isValidWaPhone(phone);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(receiptText);
      showToast('Teks struk disalin');
    } catch (error) {
      console.error('Gagal menyalin teks struk', error);
      showToast('Gagal menyalin. Coba kirim lewat WhatsApp.', 'error');
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id={titleId} className="flex items-center gap-2 text-lg font-bold">
            <CircleCheck size={24} className="shrink-0 text-emerald-700" aria-hidden="true" />
            Struk Pesanan
          </h2>
          <button
            type="button"
            aria-label="Tutup"
            onClick={onClose}
            className="grid h-11 w-11 place-items-center rounded-xl text-stone-600 hover:bg-stone-100"
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>

        <div className="mt-2 rounded-2xl border border-stone-200 bg-[#FFFBF7] p-4">
          <p className="text-center font-bold">{store.name}</p>
          {order.status === 'voided' && (
            <p className="mt-2 rounded-xl border border-red-200 bg-red-50 px-3 py-1 text-center text-sm font-bold text-red-700">
              Pesanan Dibatalkan
            </p>
          )}
          <dl className="mt-2 space-y-0.5 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-stone-600">No. Pesanan</dt>
              <dd className="font-semibold tabular-nums">{order.order_number}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-stone-600">Tanggal</dt>
              <dd className="tabular-nums">{formatTanggal(order.created_at)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-stone-600">Saluran</dt>
              <dd>{CHANNEL_LABELS[order.channel]}</dd>
            </div>
          </dl>

          <ul className="mt-3 space-y-2 border-t border-dashed border-stone-300 pt-3">
            {order.items.map((item) => {
              const options = [item.variant_name, item.sambal_option].filter(Boolean).join(' • ');
              return (
                <li key={item.cart_key} className="flex items-start justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold break-words">
                      {item.qty}x {item.name}
                    </p>
                    {options !== '' && <p className="text-stone-600">{options}</p>}
                    {item.note !== '' && <p className="text-stone-600 break-words">Catatan: {item.note}</p>}
                  </div>
                  <p className="shrink-0 font-bold tabular-nums">{formatRupiah(item.subtotal_revenue)}</p>
                </li>
              );
            })}
          </ul>

          <dl className="mt-3 space-y-0.5 border-t border-dashed border-stone-300 pt-3 text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="font-bold">Total</dt>
              <dd className="text-xl font-bold tabular-nums">{formatRupiah(order.total_revenue)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-stone-600">Cara Bayar</dt>
              <dd className="font-semibold">{PAYMENT_METHOD_LABELS[order.payment_method]}</dd>
            </div>
            {order.payment_method === 'cash' && (
              <>
                <div className="flex justify-between gap-3">
                  <dt className="text-stone-600">Tunai</dt>
                  <dd className="font-bold tabular-nums">{formatRupiah(order.cash_received)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-stone-600">Kembalian</dt>
                  <dd className="font-bold tabular-nums">{formatRupiah(order.change_amount)}</dd>
                </div>
              </>
            )}
          </dl>
        </div>

        <label htmlFor={phoneFieldId} className="mt-4 block text-sm font-semibold">
          Nomor WhatsApp Pembeli <span className="font-normal text-stone-600">(boleh kosong)</span>
        </label>
        <input
          id={phoneFieldId}
          type="tel"
          inputMode="tel"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          maxLength={20}
          autoComplete="off"
          placeholder="Contoh: 08123456789"
          aria-invalid={!isPhoneValid}
          aria-describedby={phoneHintId}
          className={`mt-1 min-h-12 w-full rounded-xl border bg-white px-4 text-base tabular-nums text-stone-900 outline-none focus:ring-2 ${
            isPhoneValid
              ? 'border-stone-300 focus:border-orange-600 focus:ring-orange-200'
              : 'border-red-600 focus:ring-red-200'
          }`}
        />
        <p id={phoneHintId} className={`mt-1 text-sm ${isPhoneValid ? 'text-stone-600' : 'text-red-700'}`}>
          {isPhoneValid
            ? 'Kalau dikosongkan, Anda memilih kontaknya sendiri di WhatsApp.'
            : 'Nomor belum lengkap. Contoh: 08123456789'}
        </p>

        {isPhoneValid ? (
          <a
            href={buildWhatsAppUrl(phone, receiptText)}
            target="_blank"
            rel="noopener noreferrer"
            className={`mt-3 ${WA_BUTTON}`}
          >
            <Send size={20} aria-hidden="true" />
            Kirim via WhatsApp
          </a>
        ) : (
          <button type="button" disabled className={`mt-3 opacity-50 ${WA_BUTTON}`}>
            <Send size={20} aria-hidden="true" />
            Kirim via WhatsApp
          </button>
        )}

        {/* Ditumpuk ke bawah: kalau berdampingan, teksnya terpotong dua baris di layar 360px. */}
        <div className="mt-3 space-y-3">
          <button
            type="button"
            onClick={handleCopy}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-stone-100 px-4 font-medium text-stone-800 hover:bg-stone-200"
          >
            <Copy size={18} aria-hidden="true" />
            Salin Teks Struk
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 w-full rounded-xl bg-stone-100 px-4 font-medium text-stone-800 hover:bg-stone-200"
          >
            {closeLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
