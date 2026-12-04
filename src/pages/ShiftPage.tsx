import { Construction } from 'lucide-react';

/** Halaman kosong sementara. Buka/Tutup Kasir dikerjakan di Phase 2. */
export function ShiftPage() {
  return (
    <div className="pb-24">
      <h2 className="text-xl font-bold">Shift</h2>
      <div className="mt-4 rounded-2xl border border-stone-200 bg-white p-6 text-center shadow-xs">
        <Construction size={40} className="mx-auto text-stone-400" aria-hidden="true" />
        <p className="mt-3 font-semibold">Segera hadir</p>
        <p className="mt-1 text-sm text-stone-600">Di sini nanti Anda membuka dan menutup kasir serta menghitung uang laci.</p>
      </div>
    </div>
  );
}
