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
import { getCloudUser, isCloudConfigured, onCloudUserChange, supabase, type CloudUser } from '../lib/supabase';
import { createSupabaseRemote, syncStore } from '../lib/sync';
import type { StaffPin, Store } from '../types/models';

/** Push otomatis ke cloud tiap 30 detik selama online. */
export const SYNC_INTERVAL_MS = 30_000;
/** Jeda sebelum data yang baru dicatat dikirim. */
export const SYNC_DEBOUNCE_MS = 3_000;

export type SyncStatus =
  /** Toko belum terhubung ke akun cloud; data hanya di perangkat ini. */
  | 'local'
  /** Toko sudah terhubung, tetapi aplikasi ini dibangun tanpa alamat Supabase (.env kosong). */
  | 'unconfigured'
  | 'offline'
  /** Sesi tersimpan sedang dibaca. */
  | 'checking'
  /** Tidak ada sesi akun cloud di perangkat ini; pemilik perlu masuk lagi agar data terkirim. */
  | 'needs_login'
  /** Akun yang sedang masuk bukan pemilik toko ini. */
  | 'wrong_account'
  | 'syncing'
  /** Ada data menunggu dan push terakhir bermasalah. */
  | 'error'
  /** Ada data menunggu giliran dikirim. */
  | 'pending'
  | 'synced';

interface SessionContextValue {
  /** Toko aktif di perangkat ini. */
  store: Store;
  /** true selama toko belum terhubung ke akun cloud. */
  isLocalMode: boolean;
  isOnline: boolean;
  /** Jumlah record yang menunggu dikirim ke cloud. */
  pendingSyncCount: number;
  /** Akun cloud yang sedang masuk di perangkat ini. undefined = masih dibaca, null = tidak ada. */
  cloudUser: CloudUser | null | undefined;
  syncStatus: SyncStatus;
  /** Pesan masalah dari push terakhir, atau null. */
  syncError: string | null;
  /** "Sinkronkan Sekarang": kirim antrean sekarang juga. Tidak melakukan apa-apa jika belum boleh push. */
  syncNow: () => Promise<void>;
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

  // ---- Akun cloud & push otomatis ----
  const isLocalMode = store.owner_user_id === LOCAL_OWNER_USER_ID;
  const [cloudUser, setCloudUser] = useState<CloudUser | null | undefined>(isCloudConfigured ? undefined : null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => onCloudUserChange(setCloudUser), []);
  // Saat offline, sesi yang perlu diperbarui bisa terbaca kosong; baca ulang begitu internet kembali.
  useEffect(() => {
    if (!isOnline || !isCloudConfigured) return;
    let isCurrent = true;
    void getCloudUser().then((user) => {
      if (isCurrent) setCloudUser(user);
    });
    return () => {
      isCurrent = false;
    };
  }, [isOnline]);

  // Syarat push: ada client, toko bukan Mode Lokal, dan akun yang masuk adalah pemilik toko ini.
  const canPush = supabase !== null && !isLocalMode && cloudUser != null && cloudUser.id === store.owner_user_id;

  const syncNow = useCallback(async () => {
    if (!supabase || !canPush || !navigator.onLine) return;
    setIsSyncing(true);
    try {
      const result = await syncStore(createSupabaseRemote(supabase), store.id, store.owner_user_id);
      if (result.abortedBy) setSyncError('Server belum bisa dihubungi. Akan dicoba lagi otomatis.');
      else if (result.failed > 0) setSyncError(`${result.failed} data ditolak server. Akan dicoba lagi otomatis.`);
      else setSyncError(null);
    } catch (error) {
      console.error('Sinkronisasi toko belum selesai', error);
      setSyncError('Gagal memperbarui data dari cloud. Periksa koneksi atau coba lagi.');
    } finally {
      setIsSyncing(false);
    }
  }, [canPush, store.id, store.owner_user_id]);

  // Jalankan saat refresh, kembali online, kembali ke layar aplikasi, dan tiap 30 detik.
  useEffect(() => {
    if (!canPush || !isOnline) return;
    const onVisible = () => { if (document.visibilityState === 'visible') void syncNow(); };
    void syncNow();
    const timer = window.setInterval(onVisible, SYNC_INTERVAL_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [canPush, isOnline, syncNow]);

  // Data baru dikirim beberapa detik setelah dicatat, supaya tidak menunggu sampai 30 detik.
  // Jeda singkatnya menggabungkan beberapa perubahan beruntun menjadi satu kiriman. Efek ini hanya berjalan
  // saat jumlah antrean berubah, jadi baris yang terus ditolak server tidak memicu kiriman tanpa henti.
  useEffect(() => {
    if (!canPush || !isOnline || pendingSyncCount === 0) return;
    const timer = window.setTimeout(() => void syncNow(), SYNC_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [canPush, isOnline, pendingSyncCount, syncNow]);

  let syncStatus: SyncStatus;
  if (isLocalMode) syncStatus = 'local';
  else if (!isCloudConfigured) syncStatus = 'unconfigured';
  else if (!isOnline) syncStatus = 'offline';
  else if (cloudUser === undefined) syncStatus = 'checking';
  else if (cloudUser === null) syncStatus = 'needs_login';
  else if (cloudUser.id !== store.owner_user_id) syncStatus = 'wrong_account';
  else if (isSyncing) syncStatus = 'syncing';
  else if (syncError) syncStatus = 'error';
  else if (pendingSyncCount > 0) syncStatus = 'pending';
  else syncStatus = 'synced';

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
      isLocalMode,
      isOnline,
      pendingSyncCount,
      cloudUser,
      syncStatus,
      syncError,
      syncNow,
      staffList,
      activeStaff,
      setActiveStaffId,
      isOwnerUnlocked,
      unlockOwner,
      lockOwner,
    }),
    [
      store,
      isLocalMode,
      isOnline,
      pendingSyncCount,
      cloudUser,
      syncStatus,
      syncError,
      syncNow,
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
