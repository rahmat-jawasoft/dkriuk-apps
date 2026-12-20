import { Banknote, Minus, Motorbike, Plus, QrCode, type LucideIcon } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { isOjolChannel } from '../lib/calculations';
import { CHANNEL_LABELS, formatQty, formatRupiah, PAYMENT_METHOD_LABELS } from '../lib/format';
import type { OrderChannel, PaymentMethod } from '../types/models';
import { CurrencyInput } from './CurrencyInput';
import { Sheet } from './Sheet';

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

export interface ExtraSauceStockInfo {
  name: string;
  unit: string;
  /** Porsi saus lebih yang masih bisa dipesan dari sisa stok. */
  availableQty: number;
  /** Jumlah stok yang berkurang tiap satu permintaan saus lebih. */
  qtyPerRequest: number;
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
  /** Bahan stok untuk saus lebih dari Pengaturan. null = belum diatur (saus lebih gratis tanpa potong stok). */
  extraSauceStock?: ExtraSauceStockInfo | null;
  /** Mengembalikan true jika transaksi tersimpan. cashReceived hanya berarti untuk metode Tunai. */
  onConfirm: (
    paymentMethod: PaymentMethod,
    cashReceived: number,
    packaging: PackagingSelection[],
    extraSauce: boolean,
  ) => Promise<boolean>;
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
  extraSauceStock = null,
  onConfirm,
  onClose,
}: CheckoutModalProps) {
  const cashFieldId = useId();
  const [method, setMethod] = useState<PaymentMethod>(isOjolChannel(channel) ? 'ojol' : 'cash');
  const [cashReceived, setCashReceived] = useState(0);
  const [isBusy, setIsBusy] = useState(false);
  const [extraSauce, setExtraSauce] = useState(false);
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
  const isExtraSauceOut = extraSauceStock !== null && extraSauceStock.availableQty <= 0;
  const extraSauceNote = isExtraSauceOut
    ? `Stok ${extraSauceStock.name} habis. Saus lebih tidak bisa dipilih.`
    : extraSauceStock !== null
      ? `Mengurangi stok ${extraSauceStock.name} ${formatQty(extraSauceStock.qtyPerRequest)} ${extraSauceStock.unit} tiap permintaan.`
      : 'Pembeli minta saus/sambal ditambah. Gratis.';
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
    const isSaved = await onConfirm(
      method,
      method === 'cash' ? cashReceived : 0,
      selectedPackaging,
      extraSauce && !isExtraSauceOut,
    );
    if (!isSaved) setIsBusy(false);
  }

  return (
    <Sheet title="Pembayaran" onClose={onClose} dismissible={!isBusy}>
      <form onSubmit={handleSubmit}>
        <div className="mt-2 rounded-xl border border-stone-200 bg-stone-100 p-3">
          <p className="text-sm text-stone-600">
            Total • {itemCount} Item • {CHANNEL_LABELS[channel]}
          </p>
          <p className="text-3xl font-bold tabular-nums">{formatRupiah(total)}</p>
        </div>

        <button
          type="button"
          aria-pressed={extraSauce && !isExtraSauceOut}
          onClick={() => setExtraSauce((value) => !value)}
          disabled={isBusy || isExtraSauceOut}
          className={`mt-4 flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition disabled:opacity-50 ${
            extraSauce && !isExtraSauceOut ? 'border-orange-700 bg-orange-50' : 'border-stone-200 bg-white hover:bg-stone-50'
          }`}
        >
          <span className="min-w-0">
            <span className="block font-semibold">Saus Lebih</span>
            <span className="block text-xs text-stone-600">{extraSauceNote}</span>
          </span>
          <span
            aria-hidden="true"
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition ${
              extraSauce && !isExtraSauceOut ? 'bg-orange-700' : 'bg-stone-300'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition ${
                extraSauce && !isExtraSauceOut ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </span>
        </button>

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
                  className={`flex min-h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border text-sm font-semibold focus-within:ring-2 focus-within:ring-orange-700 focus-within:ring-offset-2 ${
                    isSelected ? 'border-orange-700 bg-orange-50 text-stone-900' : 'border-stone-200 bg-white text-stone-800'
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
          className="mt-5 min-h-12 w-full rounded-xl bg-orange-700 px-4 font-semibold text-white transition hover:bg-orange-800 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
        >
          {isBusy ? 'Menyimpan...' : 'Selesaikan Transaksi'}
        </button>
      </form>
    </Sheet>
  );
}
