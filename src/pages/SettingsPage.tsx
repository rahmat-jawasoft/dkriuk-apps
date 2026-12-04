import { Construction } from 'lucide-react';

/** Halaman kosong sementara. Pengaturan toko dan cadangan data dikerjakan di Phase 6. */
export function SettingsPage() {
  return (
    <div className="pb-24">
      <h2 className="text-xl font-bold">Pengaturan</h2>
      <div className="mt-4 rounded-2xl border border-stone-200 bg-white p-6 text-center shadow-xs">
        <Construction size={40} className="mx-auto text-stone-400" aria-hidden="true" />
        <p className="mt-3 font-semibold">Segera hadir</p>
        <p className="mt-1 text-sm text-stone-600">Di sini nanti Anda mengatur profil toko, QRIS, PIN, dan cadangan data.</p>
      </div>
    </div>
  );
}
