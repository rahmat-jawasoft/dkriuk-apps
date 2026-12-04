import { Check, Store as StoreIcon } from 'lucide-react';
import { useState } from 'react';
import { CloudAuthForm } from '../components/CloudAuthForm';
import { useToast } from '../components/Toast';
import { createLocalStore } from '../db/seed';
import { supabase, type CloudUser } from '../lib/supabase';
import { CLOUD_SETUP_ERROR_MESSAGES, CloudSetupError, createCloudStoreOnEmptyDevice, createSupabaseRemote } from '../lib/sync';

const KEUNTUNGAN_LOKAL = [
  'Tetap bisa dipakai saat internet mati',
  'Data tersimpan di HP ini',
  'Sudah berisi contoh menu ayam goreng, bisa diubah nanti',
];

/**
 * Tampil saat perangkat belum punya toko. Dua jalan masuk:
 * - Akun Toko (hanya jika .env Supabase terisi): Daftar/Masuk, data dicadangkan ke cloud.
 * - "Gunakan Mode Lokal Saja": data hanya di perangkat ini; bisa dihubungkan ke cloud nanti dari Pengaturan.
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

  /** Setelah Daftar/Masuk berhasil: buat toko milik akun itu. Mengembalikan pesan error, atau null jika berhasil. */
  async function handleCloudAuthenticated(user: CloudUser): Promise<string | null> {
    if (!supabase) return 'Cloud belum disetel di aplikasi ini.';
    try {
      await createCloudStoreOnEmptyDevice(createSupabaseRemote(supabase), user.id);
      showToast('Toko siap dipakai dan terhubung ke cloud!');
      return null;
    } catch (error) {
      if (error instanceof CloudSetupError) return CLOUD_SETUP_ERROR_MESSAGES[error.code];
      console.error('Gagal menyiapkan toko cloud', error);
      return 'Gagal menyiapkan toko. Coba lagi.';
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

      {!canHashPin && (
        <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          Aplikasi harus dibuka lewat alamat <strong>https://</strong> atau <strong>localhost</strong>. Di alamat ini PIN
          tidak bisa diamankan, jadi toko belum bisa dibuat.
        </p>
      )}

      {supabase && canHashPin && (
        <section className="mb-4 rounded-2xl border border-stone-200 bg-white p-4 shadow-xs" aria-label="Akun Toko">
          <h2 className="font-bold">Pakai Akun Toko</h2>
          <p className="mt-1 mb-3 text-sm text-stone-600">
            Data toko ikut tersimpan di cloud, jadi tidak hilang kalau HP rusak. Jualan tetap bisa saat internet mati.
          </p>
          <CloudAuthForm
            initialMode="signup"
            onAuthenticated={handleCloudAuthenticated}
            submitLabel={{ signup: 'Daftar & Buat Toko', signin: 'Masuk' }}
          />
        </section>
      )}

      <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs" aria-label="Mode Lokal">
        <h2 className="font-bold">{supabase ? 'Atau pakai tanpa akun' : 'Mulai pakai di HP ini'}</h2>
        <ul className="mt-3 space-y-2">
          {KEUNTUNGAN_LOKAL.map((text) => (
            <li key={text} className="flex items-start gap-2 text-sm text-stone-700">
              <Check size={18} className="mt-0.5 shrink-0 text-emerald-700" aria-hidden="true" />
              {text}
            </li>
          ))}
        </ul>
        {supabase && <p className="mt-3 text-sm text-stone-600">Bisa dihubungkan ke akun cloud nanti lewat Pengaturan.</p>}

        <button
          type="button"
          onClick={handleUseLocalMode}
          disabled={isBusy || !canHashPin}
          className={`mt-4 min-h-12 w-full rounded-xl px-4 font-semibold transition active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100 ${
            supabase ? 'bg-stone-100 text-stone-800 hover:bg-stone-200' : 'bg-orange-600 text-white hover:bg-orange-700'
          }`}
        >
          {isBusy ? 'Menyiapkan toko...' : 'Gunakan Mode Lokal Saja'}
        </button>
      </section>
    </div>
  );
}
