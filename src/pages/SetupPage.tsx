import { Check, Store as StoreIcon } from 'lucide-react';
import { useState } from 'react';
import { useToast } from '../components/Toast';
import { createLocalStore } from '../db/seed';

const KEUNTUNGAN = [
  'Tetap bisa dipakai saat internet mati',
  'Data tersimpan di HP ini',
  'Sudah berisi contoh menu ayam goreng, bisa diubah nanti',
];

/**
 * Phase 1: hanya tombol "Gunakan Mode Lokal Saja".
 * Form Login / Daftar akun toko Supabase ditambahkan di Phase 8.
 */
export function SetupPage() {
  const { showToast } = useToast();
  const [isBusy, setIsBusy] = useState(false);

  // crypto.subtle (untuk hash PIN) hanya tersedia di HTTPS atau localhost.
  const canHashPin = window.isSecureContext && typeof globalThis.crypto?.subtle !== 'undefined';

  async function handleUseLocalMode() {
    if (isBusy) return;
    setIsBusy(true);
    try {
      await createLocalStore();
      showToast('Toko siap dipakai!');
    } catch (error) {
      console.error('Gagal menyiapkan toko', error);
      showToast('Gagal menyiapkan toko. Coba lagi.', 'error');
      setIsBusy(false);
    }
  }

  return (
    <div className="relative mx-auto flex min-h-dvh max-w-lg flex-col justify-center bg-[#FFFBF7] px-4 py-8 text-stone-900">
      <div className="mb-6 text-center">
        <div className="mx-auto mb-4 grid h-20 w-20 place-items-center rounded-3xl bg-orange-600 text-white">
          <StoreIcon size={40} aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-bold">Dkriuk</h1>
        <p className="mt-1 text-stone-600">Kasir &amp; keuangan gerobak ayam goreng</p>
      </div>

      <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
        <h2 className="font-bold">Mulai pakai di HP ini</h2>
        <ul className="mt-3 space-y-2">
          {KEUNTUNGAN.map((text) => (
            <li key={text} className="flex items-start gap-2 text-sm text-stone-700">
              <Check size={18} className="mt-0.5 shrink-0 text-emerald-700" aria-hidden="true" />
              {text}
            </li>
          ))}
        </ul>

        {!canHashPin && (
          <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            Aplikasi harus dibuka lewat alamat <strong>https://</strong> atau <strong>localhost</strong>.
            Di alamat ini PIN tidak bisa diamankan, jadi toko belum bisa dibuat.
          </p>
        )}

        <button
          type="button"
          onClick={handleUseLocalMode}
          disabled={isBusy || !canHashPin}
          className="mt-4 min-h-12 w-full rounded-xl bg-orange-600 px-4 font-semibold text-white transition hover:bg-orange-700 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
        >
          {isBusy ? 'Menyiapkan toko...' : 'Gunakan Mode Lokal Saja'}
        </button>
      </div>
    </div>
  );
}
