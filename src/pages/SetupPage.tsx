import { Check } from 'lucide-react';
import { useState } from 'react';
import { CloudAuthForm } from '../components/CloudAuthForm';
import { useToast } from '../components/Toast';
import { createLocalStore } from '../db/seed';
import { supabase, type CloudUser } from '../lib/supabase';
import { CLOUD_SETUP_ERROR_MESSAGES, CloudSetupError, openCloudStoreOnEmptyDevice, createSupabaseRemote } from '../lib/sync';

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
export function SetupPage({ initialMode }: { initialMode: 'signup' | 'signin' }) {
  const { showToast } = useToast();
  const [isBusy, setIsBusy] = useState(false);
  const [isOpeningCloud, setIsOpeningCloud] = useState(false);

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

  /** Akun lama mengambil data dari cloud; hanya akun tanpa toko yang mendapat data contoh. */
  async function handleCloudAuthenticated(user: CloudUser): Promise<string | null> {
    if (!supabase) return 'Cloud belum disetel di aplikasi ini.';
    setIsOpeningCloud(true);
    try {
      await openCloudStoreOnEmptyDevice(createSupabaseRemote(supabase), user.id);
      showToast('Toko siap dipakai dan terhubung ke cloud!');
      return null;
    } catch (error) {
      if (error instanceof CloudSetupError) return CLOUD_SETUP_ERROR_MESSAGES[error.code];
      console.error('Gagal menyiapkan toko cloud', error);
      return 'Gagal membuka toko. Periksa koneksi internet lalu coba masuk lagi.';
    } finally {
      setIsOpeningCloud(false);
    }
  }

  return (
    <div className="relative mx-auto flex min-h-dvh max-w-lg flex-col justify-center bg-cream px-4 py-8 text-stone-900 sm:border-x sm:border-stone-200">
      <div className="mb-6 text-center">
        <img src="/dkriuk-192.png" width={80} height={80} alt="" className="mx-auto mb-4 rounded-3xl" />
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
            Sudah punya toko? Pilih Masuk dengan email yang sama untuk mengambil data terakhir yang sudah terkirim ke cloud.
            Untuk pindah kasir ke HP ini, selesaikan penjualan dan sinkronkan HP lama dulu jika masih bisa diakses.
          </p>
          <fieldset disabled={isBusy}>
            <CloudAuthForm
              initialMode={initialMode}
              onAuthenticated={handleCloudAuthenticated}
              submitLabel={{ signup: 'Daftar & Buat Toko', signin: 'Masuk' }}
            />
          </fieldset>
          {isOpeningCloud && <p role="status" className="mt-2 text-sm text-stone-600">Menyiapkan data toko di HP ini...</p>}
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
          disabled={isBusy || isOpeningCloud || !canHashPin}
          className={`mt-4 min-h-12 w-full rounded-xl px-4 font-semibold transition active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100 ${
            supabase ? 'bg-stone-100 text-stone-800 hover:bg-stone-200' : 'bg-orange-700 text-white hover:bg-orange-800'
          }`}
        >
          {isBusy ? 'Menyiapkan toko...' : 'Gunakan Mode Lokal Saja'}
        </button>
      </section>
    </div>
  );
}
