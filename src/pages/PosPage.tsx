import { Construction } from 'lucide-react';

/** Halaman kosong sementara. Layar Kasir dikerjakan di Phase 3. */
export function PosPage() {
  return (
    <div className="pb-36">
      <h2 className="text-xl font-bold">Kasir</h2>
      <div className="mt-4 rounded-2xl border border-stone-200 bg-white p-6 text-center shadow-xs">
        <Construction size={40} className="mx-auto text-stone-400" aria-hidden="true" />
        <p className="mt-3 font-semibold">Segera hadir</p>
        <p className="mt-1 text-sm text-stone-600">Di sini nanti Anda mencatat pesanan pembeli.</p>
      </div>
    </div>
  );
}
