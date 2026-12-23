import { CircleCheck, Copy, Download, Share2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  canShareReceiptFile,
  downloadReceiptFile,
  renderReceiptBlob,
  shareReceiptFile,
} from '../lib/receiptImage';
import { formatReceiptText } from '../lib/whatsapp';
import type { Order, Store } from '../types/models';
import { Sheet } from './Sheet';
import { useToast } from './Toast';

interface ReceiptModalProps {
  store: Store;
  order: Order;
  onClose: () => void;
  /** Teks tombol tutup di bawah. Bawaan "Pesanan Berikutnya" (dipakai layar Kasir). */
  closeLabel?: string;
}

const PRIMARY_BUTTON =
  'flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-orange-700 px-4 font-semibold text-white transition hover:bg-orange-800 active:scale-[0.98] disabled:opacity-50';
const SECONDARY_BUTTON =
  'flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-stone-100 px-4 font-medium text-stone-800 hover:bg-stone-200';

/** Bottom sheet struk digital: gambar seperti struk asli yang bisa dibagikan ke WhatsApp atau disalin teksnya. */
export function ReceiptModal({ store, order, onClose, closeLabel = 'Pesanan Berikutnya' }: ReceiptModalProps) {
  const { showToast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isPreparing, setIsPreparing] = useState(true);

  const receiptText = useMemo(() => formatReceiptText(store, order), [store, order]);
  const canShare = file !== null && canShareReceiptFile(file);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setIsPreparing(true);
    renderReceiptBlob(store, order)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setPreviewUrl(objectUrl);
        setFile(new File([blob], `struk-${order.order_number}.png`, { type: 'image/png' }));
        setIsPreparing(false);
      })
      .catch((error) => {
        console.error('Gagal membuat gambar struk', error);
        if (!active) return;
        setFile(null);
        setIsPreparing(false);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [store, order]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(receiptText);
      showToast('Teks struk disalin');
    } catch (error) {
      console.error('Gagal menyalin teks struk', error);
      showToast('Gagal menyalin. Coba bagikan gambar struk.', 'error');
    }
  }

  async function handleShareOrDownload() {
    if (!file) return;
    try {
      const result = await shareReceiptFile(file, order.order_number);
      if (result === 'downloaded') showToast('Gambar struk diunduh. Kirim file ini lewat WhatsApp.');
    } catch (error) {
      console.error('Gagal membagikan gambar struk', error);
      try {
        downloadReceiptFile(file);
        showToast('Gagal membagikan. Gambar struk diunduh.', 'error');
      } catch {
        showToast('Gagal membagikan gambar struk.', 'error');
      }
    }
  }

  return (
    <Sheet
      title={
        <>
          <CircleCheck size={24} className="shrink-0 text-emerald-700" aria-hidden="true" />
          Struk Pesanan
        </>
      }
      onClose={onClose}
    >
      <div className="mt-2 rounded-2xl border border-stone-200 bg-cream p-4">
        {previewUrl ? (
          <img
            src={previewUrl}
            alt={`Struk pesanan ${order.order_number}`}
            className="mx-auto w-full max-w-80 rounded-lg border border-stone-200 bg-white shadow-xs"
          />
        ) : (
          <p className="py-8 text-center text-sm text-stone-600">
            {isPreparing ? 'Menyiapkan gambar struk...' : 'Gambar struk tidak bisa dibuat pada perangkat ini.'}
          </p>
        )}
      </div>

      {file ? (
        <>
          <button type="button" onClick={() => void handleShareOrDownload()} className={`mt-4 ${PRIMARY_BUTTON}`}>
            {canShare ? <Share2 size={20} aria-hidden="true" /> : <Download size={20} aria-hidden="true" />}
            {canShare ? 'Bagikan Gambar Struk' : 'Unduh Gambar Struk'}
          </button>
          <p className="mt-1 text-center text-sm text-stone-600">
            {canShare
              ? 'Pilih WhatsApp pada menu bagikan untuk mengirim struk seperti kertas asli.'
              : 'Browser ini tidak mendukung bagikan gambar langsung. Unduh lalu kirim ke WhatsApp.'}
          </p>
        </>
      ) : (
        <button type="button" disabled className={`mt-4 ${PRIMARY_BUTTON}`}>
          <Share2 size={20} aria-hidden="true" />
          Menyiapkan Struk...
        </button>
      )}

      {/* Ditumpuk ke bawah: kalau berdampingan, teksnya terpotong dua baris di layar 360px. */}
      <div className="mt-3 space-y-3">
        <button type="button" onClick={handleCopy} className={SECONDARY_BUTTON}>
          <Copy size={18} aria-hidden="true" />
          Salin Teks Struk
        </button>
        <button type="button" onClick={onClose} className={SECONDARY_BUTTON}>
          {closeLabel}
        </button>
      </div>
    </Sheet>
  );
}
