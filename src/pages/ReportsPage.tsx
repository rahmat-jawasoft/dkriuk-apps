import { Construction } from 'lucide-react';

/** Halaman kosong sementara. Laporan, Void, dan CSV dikerjakan di Phase 7. */
export function ReportsPage() {
  return (
    <div className="pb-24">
      <h2 className="text-xl font-bold">Laporan</h2>
      <div className="mt-4 rounded-2xl border border-stone-200 bg-white p-6 text-center shadow-xs">
        <Construction size={40} className="mx-auto text-stone-400" aria-hidden="true" />
        <p className="mt-3 font-semibold">Segera hadir</p>
        <p className="mt-1 text-sm text-stone-600">Di sini nanti Anda melihat omzet, untung, dan riwayat pesanan.</p>
      </div>
    </div>
  );
}
