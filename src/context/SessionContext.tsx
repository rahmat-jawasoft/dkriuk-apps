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
  /** Mode Owner. Verifikasi PIN dan kunci otomatis 5 menit dipasang di Phase 5. */
  isOwnerUnlocked: boolean;
  unlockOwner: () => void;
  lockOwner: () => void;
}

const ACTIVE_STAFF_KEY = 'dkriuk_active_staff_id';
const NO_STAFF: StaffPin[] = [];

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

  const setActiveStaffId = useCallback((staffId: string) => {
    writeStoredStaffId(staffId);
    setStoredStaffId(staffId);
    setIsOwnerUnlocked(false);
  }, []);

  const unlockOwner = useCallback(() => setIsOwnerUnlocked(true), []);
  const lockOwner = useCallback(() => setIsOwnerUnlocked(false), []);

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
