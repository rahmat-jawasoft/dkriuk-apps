import { useLiveQuery } from 'dexie-react-hooks';
import { LockKeyhole } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { EmptyState } from './components/EmptyState';
import { Layout, type TabKey } from './components/Layout';
import { PinLockModal } from './components/PinLockModal';
import { PasswordRecoveryPage } from './components/PasswordRecovery';
import { classifyRecoveryLink, recoveryRoute } from './lib/supabase';
import { TelegramOutboxRunner } from './components/TelegramOutboxRunner';
import { ToastProvider, useToast } from './components/Toast';
import { SessionProvider, useSession } from './context/SessionContext';
import { db } from './db/dexie';
import { ExpensesPage } from './pages/ExpensesPage';
import { InventoryPage } from './pages/InventoryPage';
import { PosPage } from './pages/PosPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SetupPage } from './pages/SetupPage';
import { ShiftPage } from './pages/ShiftPage';

type Screen = TabKey | 'settings';

/** Halaman yang hanya boleh dibuka setelah PIN Pemilik benar, beserta judulnya. */
const OWNER_ONLY_SCREENS: Partial<Record<Screen, string>> = {
  inventory: 'Stok',
  reports: 'Laporan',
  settings: 'Pengaturan',
};

/** Pengganti isi halaman selama Mode Pemilik terkunci. Isi halaman aslinya tidak dirender sama sekali. */
function OwnerGate({ pageTitle }: { pageTitle: string }) {
  const { staffList, unlockOwner } = useSession();
  const { showToast } = useToast();
  // Keypad PIN langsung terbuka saat halaman dibuka; kalau ditutup, tombol di kartu membukanya lagi.
  const [isPinOpen, setIsPinOpen] = useState(true);
  const owners = staffList.filter((staff) => staff.role === 'owner');

  return (
    <div className="pb-[calc(6rem+env(safe-area-inset-bottom))]">
      <h2 className="text-2xl font-bold tracking-tight">{pageTitle}</h2>
      <div className="mt-4">
        <EmptyState
          icon={LockKeyhole}
          title="Khusus Pemilik"
          description="Halaman ini berisi modal, stok, dan keuangan toko. Masukkan PIN Pemilik untuk membukanya."
          action={
            <button
              type="button"
              onClick={() => setIsPinOpen(true)}
              className="min-h-12 w-full rounded-xl bg-orange-700 px-4 font-semibold text-white transition hover:bg-orange-800 active:scale-[0.98]"
            >
              Masukkan PIN Pemilik
            </button>
          }
        />
      </div>

      {isPinOpen && (
        <PinLockModal
          title="Masukkan PIN Pemilik"
          description={`Untuk membuka halaman ${pageTitle}.`}
          candidates={owners}
          onSuccess={() => {
            unlockOwner();
            showToast('Mode Pemilik terbuka');
          }}
          onClose={() => setIsPinOpen(false)}
        />
      )}
    </div>
  );
}

function MainApp() {
  const { isOwnerUnlocked } = useSession();
  const [screen, setScreen] = useState<Screen>('pos');

  const ownerOnlyTitle = OWNER_ONLY_SCREENS[screen];
  const isGated = ownerOnlyTitle !== undefined && !isOwnerUnlocked;

  return (
    <>
      <TelegramOutboxRunner />
      <Layout
        activeTab={screen === 'settings' ? null : screen}
        isSettingsOpen={screen === 'settings'}
        onTabChange={setScreen}
        onOpenSettings={() => setScreen('settings')}
      >
        {/* Layar Kasir tetap terpasang (hanya disembunyikan) supaya keranjang tidak hilang saat pindah tab. */}
        <div hidden={screen !== 'pos'}>
          <PosPage onGoToShift={() => setScreen('shift')} />
        </div>
        {screen === 'shift' && <ShiftPage />}
        {screen === 'expenses' && <ExpensesPage />}
        {isGated ? (
          <OwnerGate key={screen} pageTitle={ownerOnlyTitle} />
        ) : (
          <>
            {screen === 'inventory' && <InventoryPage />}
            {screen === 'reports' && <ReportsPage onGoToPos={() => setScreen('pos')} />}
            {screen === 'settings' && <SettingsPage />}
          </>
        )}
      </Layout>
    </>
  );
}

function StoreGuard() {
  // undefined = masih membaca Dexie, null = belum ada toko di perangkat ini.
  // Guard ini hanya membaca Dexie, jadi tetap jalan saat internet mati.
  const store = useLiveQuery(async () => (await db.stores.toCollection().first()) ?? null, []);
  const hadStore = useRef(false);
  useEffect(() => {
    if (store) hadStore.current = true;
  }, [store]);

  if (store === undefined) {
    return (
      <div className="mx-auto grid min-h-dvh max-w-lg place-items-center bg-cream text-stone-600 sm:border-x sm:border-stone-200">
        Memuat...
      </div>
    );
  }

  if (store === null) return <SetupPage initialMode={hadStore.current ? 'signin' : 'signup'} />;

  return (
    <SessionProvider key={store.id} store={store}>
      <MainApp />
    </SessionProvider>
  );
}

export default function App() {
  useEffect(() => {
    // Tautan email kedua kadang hanya mengubah fragment di tab yang sudah terbuka.
    // Mulai sesi terisolasi yang baru; abaikan fragment kosong saat SDK membersihkan URL.
    const onHashChange = () => {
      if (window.location.hash && classifyRecoveryLink(window.location) !== 'none') window.location.reload();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  if (recoveryRoute !== 'none') return <PasswordRecoveryPage />;
  return (
    <ToastProvider>
      <StoreGuard />
    </ToastProvider>
  );
}
