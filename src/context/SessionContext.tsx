import { useLiveQuery } from 'dexie-react-hooks';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { db } from '../db/dexie';
import { LOCAL_OWNER_USER_ID } from '../db/seed';
import type { StaffPin, Store } from '../types/models';

interface SessionContextValue {
  /** Toko aktif di perangkat ini. */
  store: Store;
  /** true selama toko belum terhubung ke akun cloud. */
  isLocalMode: boolean;
  isOnline: boolean;
  /** Jumlah record yang menunggu dikirim ke cloud. */
  pendingSyncCount: number;
  /** Staf yang masih aktif (is_active). */
  staffList: StaffPin[];
  activeStaff: StaffPin | null;
  setActiveStaffId: (staffId: string) => void;
  /**
   * Mode Pemilik. Dibuka lewat PIN Pemilik (PinLockModal), dan terkunci lagi saat tombol Kunci ditekan,
   * kasir diganti, halaman dimuat ulang, atau 5 menit tanpa aktivitas.
   */
  isOwnerUnlocked: boolean;
  unlockOwner: () => void;
  lockOwner: () => void;
}

const ACTIVE_STAFF_KEY = 'dkriuk_active_staff_id';
const NO_STAFF: StaffPin[] = [];

/** Mode Pemilik terkunci otomatis setelah 5 menit tanpa aktivitas. */
export const OWNER_AUTO_LOCK_MS = 5 * 60 * 1000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const;

const SessionContext = createContext<SessionContextValue | null>(null);

function readStoredStaffId(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_STAFF_KEY);
  } catch {
    return null;
  }
}

function writeStoredStaffId(staffId: string): void {
  try {
    window.localStorage.setItem(ACTIVE_STAFF_KEY, staffId);
  } catch {
    // localStorage bisa diblokir browser; pilihan kasir tetap berlaku selama aplikasi terbuka.
  }
}

function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}

export function SessionProvider({ store, children }: { store: Store; children: ReactNode }) {
  const isOnline = useOnlineStatus();
  const [storedStaffId, setStoredStaffId] = useState<string | null>(readStoredStaffId);
  const [isOwnerUnlocked, setIsOwnerUnlocked] = useState(false);

  const staffList = useLiveQuery(
    () =>
      db.staff_pins
        .where('store_id')
        .equals(store.id)
        .filter((staff) => staff.is_active)
        .toArray(),
    [store.id],
    NO_STAFF,
  );
  const pendingSyncCount = useLiveQuery(() => db.sync_queue.count(), [], 0);

  const activeStaff = useMemo(
    () =>
      staffList.find((staff) => staff.id === storedStaffId) ??
      staffList.find((staff) => staff.role === 'cashier') ??
      staffList[0] ??
      null,
    [staffList, storedStaffId],
  );

  // Kasir aktif hasil pilihan otomatis (belum pernah dipilih, atau pilihan lamanya sudah nonaktif)
  // langsung disimpan. Tanpa ini, menambah staf baru bisa diam-diam mengganti kasir aktif,
  // karena "kasir pertama di daftar" ikut berubah.
  useEffect(() => {
    if (activeStaff && activeStaff.id !== storedStaffId) {
      writeStoredStaffId(activeStaff.id);
      setStoredStaffId(activeStaff.id);
    }
  }, [activeStaff, storedStaffId]);

  const setActiveStaffId = useCallback((staffId: string) => {
    writeStoredStaffId(staffId);
    setStoredStaffId(staffId);
    setIsOwnerUnlocked(false);
  }, []);

  const unlockOwner = useCallback(() => setIsOwnerUnlocked(true), []);
  const lockOwner = useCallback(() => setIsOwnerUnlocked(false), []);

  // Auto-Lock Mode Pemilik: terkunci lagi setelah OWNER_AUTO_LOCK_MS tanpa sentuhan, klik, ketikan, atau gulir.
  useEffect(() => {
    if (!isOwnerUnlocked) return;

    let lastActivityAt = Date.now();
    const lock = () => setIsOwnerUnlocked(false);
    let timer = window.setTimeout(lock, OWNER_AUTO_LOCK_MS);

    function handleActivity() {
      lastActivityAt = Date.now();
      window.clearTimeout(timer);
      timer = window.setTimeout(lock, OWNER_AUTO_LOCK_MS);
    }
    // Timer bisa tertunda saat aplikasi di latar belakang, jadi waktunya dicek lagi saat layar kembali tampil.
    function handleVisibilityChange() {
      if (document.visibilityState === 'visible' && Date.now() - lastActivityAt >= OWNER_AUTO_LOCK_MS) lock();
    }

    for (const eventName of ACTIVITY_EVENTS) window.addEventListener(eventName, handleActivity, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearTimeout(timer);
      for (const eventName of ACTIVITY_EVENTS) window.removeEventListener(eventName, handleActivity);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isOwnerUnlocked]);

  const value = useMemo<SessionContextValue>(
    () => ({
      store,
      isLocalMode: store.owner_user_id === LOCAL_OWNER_USER_ID,
      isOnline,
      pendingSyncCount,
      staffList,
      activeStaff,
      setActiveStaffId,
      isOwnerUnlocked,
      unlockOwner,
      lockOwner,
    }),
    [
      store,
      isOnline,
      pendingSyncCount,
      staffList,
      activeStaff,
      setActiveStaffId,
      isOwnerUnlocked,
      unlockOwner,
      lockOwner,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession harus dipakai di dalam SessionProvider');
  return context;
}
