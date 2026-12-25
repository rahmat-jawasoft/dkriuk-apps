import { useLiveQuery } from 'dexie-react-hooks';
import { LockKeyhole } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { EmptyState } from './components/EmptyState';
import { Layout, type TabKey } from './components/Layout';
import { PinLockModal } from './components/PinLockModal';
import { PasswordRecoveryPage } from './components/PasswordRecovery';
import { useBackLayer, usePreventAppExit } from './lib/backNavigation';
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

interface ScreenEntry {
  id: number;
  name: Screen;
}

/** Satu entri riwayat untuk layar/tab yang sedang terbuka, agar swipe-back kembali ke layar sebelumnya. */
function ScreenBackEntry({ onBack }: { onBack: () => void }) {
  useBackLayer(onBack);
  return null;
}

function MainApp() {
  const { isOwnerUnlocked } = useSession();
  const [screenStack, setScreenStack] = useState<ScreenEntry[]>([{ id: 0, name: 'pos' }]);
  const nextScreenId = useRef(1);
  const screen = screenStack[screenStack.length - 1].name;

  function navigate(next: Screen) {
    if (next === screen) return;
    const entry: ScreenEntry = { id: nextScreenId.current++, name: next };
    setScreenStack((current) => {
      if (current[current.length - 1].name === next) return current;
      return [...current, entry];
    });
  }

  function closeScreen(id: number) {
    setScreenStack((current) => {
      const index = current.findIndex((entry) => entry.id === id);
      return index > 0 ? current.slice(0, index) : current;
    });
  }

  const ownerOnlyTitle = OWNER_ONLY_SCREENS[screen];
  const isGated = ownerOnlyTitle !== undefined && !isOwnerUnlocked;

  return (
    <>
      {screenStack.slice(1).map((entry) => (
        <ScreenBackEntry key={entry.id} onBack={() => closeScreen(entry.id)} />
      ))}
      <TelegramOutboxRunner />
      <Layout
        activeTab={screen === 'settings' ? null : screen}
        isSettingsOpen={screen === 'settings'}
        onTabChange={navigate}
        onOpenSettings={() => navigate('settings')}
      >
        {/* Layar Kasir tetap terpasang (hanya disembunyikan) supaya keranjang tidak hilang saat pindah tab. */}
        <div hidden={screen !== 'pos'}>
          <PosPage onGoToShift={() => navigate('shift')} />
        </div>
        {screen === 'shift' && <ShiftPage />}
        {screen === 'expenses' && <ExpensesPage />}
        {isGated ? (
          <OwnerGate key={screen} pageTitle={ownerOnlyTitle} />
        ) : (
          <>
            {screen === 'inventory' && <InventoryPage />}
            {screen === 'reports' && <ReportsPage onGoToPos={() => navigate('pos')} />}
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
  usePreventAppExit();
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
