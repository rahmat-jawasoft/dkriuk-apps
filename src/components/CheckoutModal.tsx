import { Banknote, Minus, Motorbike, Plus, QrCode, X, type LucideIcon } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { isOjolChannel } from '../lib/calculations';
import { CHANNEL_LABELS, formatRupiah, PAYMENT_METHOD_LABELS } from '../lib/format';
import type { OrderChannel, PaymentMethod } from '../types/models';
import { CurrencyInput } from './CurrencyInput';

export interface PackagingOption {
  stockItemId: string;
  name: string;
  unit: string;
  availableQty: number;
}

export interface PackagingSelection {
  stockItemId: string;
  qty: number;
}

/** Kemasan yang dikirim saat konfirmasi: hanya yang dipilih, dibatasi stok masing-masing. */
export function packagingSelection(
  options: readonly PackagingOption[],
  qty: Readonly<Record<string, number>>,
): PackagingSelection[] {
  return options.flatMap((option) => {
    const chosen = qty[option.stockItemId] ?? 0;
    const used = Math.min(chosen, Math.max(0, Math.floor(option.availableQty)));
    return used > 0 ? [{ stockItemId: option.stockItemId, qty: used }] : [];
  });
}

interface CheckoutModalProps {
  total: number;
  itemCount: number;
  channel: OrderChannel;
  qrisImageData: string | null;
  /** Stok kemasan aktif yang bisa dipilih kasir. Kosong = toko belum mencatat kemasan. */
  packagingOptions: readonly PackagingOption[];
  /** Rencana otomatis dari isi keranjang. */
  defaultPackaging: readonly PackagingSelection[];
  /** Mengembalikan true jika transaksi tersimpan. cashReceived hanya berarti untuk metode Tunai. */
  onConfirm: (paymentMethod: PaymentMethod, cashReceived: number, packaging: PackagingSelection[]) => Promise<boolean>;
  onClose: () => void;
}

const METHODS: { key: PaymentMethod; icon: LucideIcon }[] = [
  { key: 'cash', icon: Banknote },
  { key: 'qris', icon: QrCode },
  { key: 'ojol', icon: Motorbike },
];

const QUICK_CASH = [20000, 50000, 100000];

/** Bottom sheet pembayaran: Tunai (dengan kembalian), QRIS statis, atau Ojol. */
export function CheckoutModal({
  total,
  itemCount,
  channel,
  qrisImageData,
  packagingOptions,
  defaultPackaging,
  onConfirm,
  onClose,
}: CheckoutModalProps) {
  const titleId = useId();
  const cashFieldId = useId();
  const [method, setMethod] = useState<PaymentMethod>(isOjolChannel(channel) ? 'ojol' : 'cash');
  const [cashReceived, setCashReceived] = useState(0);
  const [isBusy, setIsBusy] = useState(false);
  const [isPackagingOpen, setIsPackagingOpen] = useState(false);
  const [packagingQty, setPackagingQty] = useState<Record<string, number>>(() =>
    Object.fromEntries(packagingOptions.map((option) => [
      option.stockItemId,
      Math.min(
        Math.max(0, Math.floor(defaultPackaging.find((item) => item.stockItemId === option.stockItemId)?.qty ?? 0)),
        Math.max(0, Math.floor(option.availableQty)),
      ),
    ])),
  );

  const cashShortfall = total - cashReceived;
  const canConfirm = method !== 'cash' || cashShortfall <= 0;
  const selectedPackaging = packagingSelection(packagingOptions, packagingQty);
  const packagingSummary = packagingOptions
    .filter((option) => (packagingQty[option.stockItemId] ?? 0) > 0)
    .map((option) => `${option.name} ×${packagingQty[option.stockItemId]}`)
    .join(', ');

  function changePackagingQty(stockItemId: string, delta: number) {
    setPackagingQty((current) => {
      const option = packagingOptions.find((item) => item.stockItemId === stockItemId);
      const maxQty = option ? Math.max(0, Math.floor(option.availableQty)) : 0;
      const next = Math.min(maxQty, Math.max(0, (current[stockItemId] ?? 0) + delta));
      return { ...current, [stockItemId]: next };
    });
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isBusy || !canConfirm) return;
    setIsBusy(true);
    const isSaved = await onConfirm(method, method === 'cash' ? cashReceived : 0, selectedPackaging);
    if (!isSaved) setIsBusy(false);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center"
      onClick={isBusy ? undefined : onClose}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={handleSubmit}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-lg font-bold">
            Pembayaran
          </h2>
          <button
            type="button"
            aria-label="Tutup"
            onClick={onClose}
            disabled={isBusy}
            className="grid h-11 w-11 place-items-center rounded-xl text-stone-600 hover:bg-stone-100 disabled:opacity-50"
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>

        <div className="mt-2 rounded-xl border border-stone-200 bg-stone-100 p-3">
          <p className="text-sm text-stone-600">
            Total • {itemCount} Item • {CHANNEL_LABELS[channel]}
          </p>
          <p className="text-3xl font-bold tabular-nums">{formatRupiah(total)}</p>
        </div>

        {packagingOptions.length > 0 && (
          <section className="mt-4 rounded-xl border border-stone-200 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold">Kemasan</p>
                <p className="text-sm text-stone-600">{packagingSummary || 'Tanpa kemasan'}</p>
              </div>
              <button
                type="button"
                onClick={() => setIsPackagingOpen((open) => !open)}
                disabled={isBusy}
                className="min-h-11 shrink-0 rounded-xl bg-stone-100 px-4 font-semibold text-stone-800 hover:bg-stone-200 disabled:opacity-50"
              >
                {isPackagingOpen ? 'Selesai' : 'Ubah'}
              </button>
            </div>
            {isPackagingOpen && (
              <ul className="mt-3 space-y-2">
                {packagingOptions.map((option) => {
                  const qty = packagingQty[option.stockItemId] ?? 0;
                  const maxQty = Math.max(0, Math.floor(option.availableQty));
                  return (
                    <li key={option.stockItemId} className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{option.name}</p>
                        <p className="text-xs text-stone-500">
                          Tersisa {option.availableQty} {option.unit}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          aria-label={`Kurangi ${option.name}`}
                          onClick={() => changePackagingQty(option.stockItemId, -1)}
                          disabled={isBusy || qty <= 0}
                          className="grid h-11 w-11 place-items-center rounded-xl bg-stone-100 text-stone-800 hover:bg-stone-200 disabled:opacity-50"
                        >
                          <Minus size={18} aria-hidden="true" />
                        </button>
                        <span className="w-8 text-center font-bold tabular-nums">{qty}</span>
                        <button
                          type="button"
                          aria-label={`Tambah ${option.name}`}
                          onClick={() => changePackagingQty(option.stockItemId, 1)}
                          disabled={isBusy || qty >= maxQty}
                          className="grid h-11 w-11 place-items-center rounded-xl bg-stone-100 text-stone-800 hover:bg-stone-200 disabled:opacity-50"
                        >
                          <Plus size={18} aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        <fieldset className="mt-4">
          <legend className="text-sm font-semibold">Cara Bayar</legend>
          <div className="mt-1 grid grid-cols-3 gap-2">
            {METHODS.map(({ key, icon: Icon }) => {
              const isSelected = key === method;
              return (
                <label
                  key={key}
                  className={`flex min-h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border text-sm font-semibold ${
                    isSelected ? 'border-orange-600 bg-orange-50 text-stone-900' : 'border-stone-200 bg-white text-stone-800'
                  }`}
                >
                  <input
                    type="radio"
                    name="payment-method"
                    className="sr-only"
                    checked={isSelected}
                    onChange={() => setMethod(key)}
                  />
                  <Icon size={22} aria-hidden="true" />
                  {PAYMENT_METHOD_LABELS[key]}
                </label>
              );
            })}
          </div>
        </fieldset>

        {method === 'cash' && (
          <div className="mt-4">
            <label htmlFor={cashFieldId} className="block text-sm font-semibold">
              Uang Diterima
            </label>
            <div className="mt-1 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setCashReceived(total)}
                className="min-h-11 rounded-xl bg-stone-100 px-2 font-medium whitespace-nowrap text-stone-800 hover:bg-stone-200"
              >
                Uang Pas
              </button>
              {QUICK_CASH.map((amount) => (
                <button
                  key={amount}
                  type="button"
                  onClick={() => setCashReceived(amount)}
                  disabled={amount < total}
                  className="min-h-11 rounded-xl bg-stone-100 px-2 font-medium whitespace-nowrap tabular-nums text-stone-800 hover:bg-stone-200 disabled:opacity-50"
                >
                  {formatRupiah(amount)}
                </button>
              ))}
            </div>
            <div className="mt-2">
              <CurrencyInput id={cashFieldId} value={cashReceived} onChange={setCashReceived} />
            </div>
            {cashReceived > 0 && (
              <p
                role="status"
                className={`mt-2 flex items-center justify-between gap-3 rounded-xl border px-3 py-2 font-bold tabular-nums ${
                  cashShortfall > 0
                    ? 'border-red-200 bg-red-50 text-red-700'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                }`}
              >
                <span>{cashShortfall > 0 ? 'Uang Kurang' : 'Kembalian'}</span>
                <span>{formatRupiah(Math.abs(cashShortfall))}</span>
              </p>
            )}
          </div>
        )}

        {method === 'qris' && (
          <div className="mt-4 text-center">
            {qrisImageData ? (
              <img
                src={qrisImageData}
                alt="Kode QRIS toko"
                className="mx-auto w-full max-w-72 rounded-xl border border-stone-200"
              />
            ) : (
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-left text-sm text-amber-800">
                Gambar QRIS belum dipasang. Tunjukkan QRIS cetak Anda ke pembeli. Gambar bisa dipasang nanti di Pengaturan.
              </p>
            )}
            <p className="mt-2 text-sm text-stone-600">Pastikan uang sudah masuk sebelum menyelesaikan transaksi.</p>
          </div>
        )}

        {method === 'ojol' && (
          <p className="mt-4 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-700">
            Dibayar lewat aplikasi ojol. Tidak ada uang yang masuk ke laci kasir.
          </p>
        )}

        <button
          type="submit"
          disabled={isBusy || !canConfirm}
          className="mt-5 min-h-12 w-full rounded-xl bg-orange-600 px-4 font-semibold text-white transition hover:bg-orange-700 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
        >
          {isBusy ? 'Menyimpan...' : 'Selesaikan Transaksi'}
        </button>
      </form>
    </div>
  );
}
