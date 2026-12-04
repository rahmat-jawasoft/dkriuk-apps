import { useLiveQuery } from 'dexie-react-hooks';
import { Circle, CircleCheck } from 'lucide-react';
import { useState } from 'react';
import { useSession } from '../context/SessionContext';
import { db } from '../db/dexie';

const HIDDEN_KEY = 'dkriuk_welcome_hidden';

function readHidden(): boolean {
  try {
    return window.localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Kartu "Mulai Cepat (3 Langkah)" untuk pengguna baru. Centangnya terisi otomatis dari data,
 * dan kartu hilang sendiri setelah ketiga langkah selesai atau tombol "Sembunyikan" ditekan.
 */
export function WelcomeChecklist() {
  const { store, staffList } = useSession();
  const [isHidden, setIsHidden] = useState(readHidden);

  // undefined = masih membaca Dexie; kartu belum ditampilkan agar tidak berkedip.
  const progress = useLiveQuery(
    async () => ({
      hasShift: (await db.shifts.where('store_id').equals(store.id).count()) > 0,
      hasOrder: (await db.orders.where('store_id').equals(store.id).count()) > 0,
    }),
    [store.id],
  );

  if (isHidden || !progress) return null;

  const isSetupDone =
    staffList.length > 0 && staffList.every((staff) => !staff.must_change_pin) && store.qris_image_data !== null;
  const steps = [
    { label: 'Buka Kasir hari ini', hint: 'Lewat tab Shift di bawah', done: progress.hasShift },
    { label: 'Coba 1 transaksi kasir', hint: 'Ketuk menu, lalu tekan Bayar', done: progress.hasOrder },
    { label: 'Ganti PIN bawaan & pasang QRIS', hint: 'Lewat Pengaturan (ikon gerigi di atas)', done: isSetupDone },
  ];
  if (steps.every((step) => step.done)) return null;

  function handleHide() {
    try {
      window.localStorage.setItem(HIDDEN_KEY, '1');
    } catch {
      // localStorage bisa diblokir browser; kartu tetap disembunyikan selama aplikasi terbuka.
    }
    setIsHidden(true);
  }

  return (
    <section className="mb-4 rounded-2xl border border-stone-200 bg-white p-4 shadow-xs" aria-label="Mulai Cepat">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-bold">Mulai Cepat (3 Langkah)</h3>
        <button
          type="button"
          onClick={handleHide}
          className="min-h-9 rounded-lg px-2 text-sm font-medium text-stone-600 hover:bg-stone-100"
        >
          Sembunyikan
        </button>
      </div>
      <ol className="mt-2 space-y-2">
        {steps.map((step) => (
          <li key={step.label} className="flex items-start gap-2">
            {step.done ? (
              <CircleCheck size={20} className="mt-0.5 shrink-0 text-emerald-700" aria-hidden="true" />
            ) : (
              <Circle size={20} className="mt-0.5 shrink-0 text-stone-400" aria-hidden="true" />
            )}
            <span className="min-w-0">
              <span className={`block text-sm font-semibold ${step.done ? 'text-stone-500 line-through' : ''}`}>
                {step.label}
                <span className="sr-only">{step.done ? ' (selesai)' : ' (belum)'}</span>
              </span>
              {!step.done && <span className="block text-xs text-stone-600">{step.hint}</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
