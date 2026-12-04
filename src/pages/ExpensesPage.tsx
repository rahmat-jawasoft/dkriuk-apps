import { Construction } from 'lucide-react';

/** Halaman kosong sementara. Pengeluaran harian dikerjakan di Phase 2. */
export function ExpensesPage() {
  return (
    <div className="pb-24">
      <h2 className="text-xl font-bold">Belanja</h2>
      <div className="mt-4 rounded-2xl border border-stone-200 bg-white p-6 text-center shadow-xs">
        <Construction size={40} className="mx-auto text-stone-400" aria-hidden="true" />
        <p className="mt-3 font-semibold">Segera hadir</p>
        <p className="mt-1 text-sm text-stone-600">Di sini nanti Anda mencatat belanja bahan dan pengeluaran harian.</p>
      </div>
    </div>
  );
}
