import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Layout, type TabKey } from './components/Layout';
import { ToastProvider } from './components/Toast';
import { SessionProvider } from './context/SessionContext';
import { db } from './db/dexie';
import { ExpensesPage } from './pages/ExpensesPage';
import { InventoryPage } from './pages/InventoryPage';
import { PosPage } from './pages/PosPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SetupPage } from './pages/SetupPage';
import { ShiftPage } from './pages/ShiftPage';

type Screen = TabKey | 'settings';

function MainApp() {
  const [screen, setScreen] = useState<Screen>('pos');

  return (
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
      {screen === 'inventory' && <InventoryPage />}
      {screen === 'reports' && <ReportsPage />}
      {screen === 'settings' && <SettingsPage />}
    </Layout>
  );
}

function StoreGuard() {
  // undefined = masih membaca Dexie, null = belum ada toko di perangkat ini.
  // Guard ini hanya membaca Dexie, jadi tetap jalan saat internet mati.
  const store = useLiveQuery(async () => (await db.stores.toCollection().first()) ?? null, []);

  if (store === undefined) {
    return (
      <div className="mx-auto grid min-h-dvh max-w-lg place-items-center bg-[#FFFBF7] text-stone-600">
        Memuat...
      </div>
    );
  }

  if (store === null) return <SetupPage />;

  return (
    <SessionProvider store={store}>
      <MainApp />
    </SessionProvider>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <StoreGuard />
    </ToastProvider>
  );
}
