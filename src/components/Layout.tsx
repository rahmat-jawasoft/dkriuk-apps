import {
  ChartColumn,
  Check,
  ChevronDown,
  Cloud,
  CloudOff,
  HardDrive,
  Lock,
  LockOpen,
  Package,
  ReceiptText,
  Settings,
  ShoppingCart,
  Wallet,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useSession, type SyncStatus } from '../context/SessionContext';
import type { StaffPin, StaffRole } from '../types/models';
import { PinLockModal } from './PinLockModal';
import { Sheet } from './Sheet';
import { useToast } from './Toast';

export type TabKey = 'pos' | 'shift' | 'expenses' | 'inventory' | 'reports';

const TABS: { key: TabKey; label: string; icon: LucideIcon }[] = [
  { key: 'pos', label: 'Kasir', icon: ShoppingCart },
  { key: 'shift', label: 'Shift', icon: Wallet },
  { key: 'expenses', label: 'Belanja', icon: ReceiptText },
  { key: 'inventory', label: 'Stok', icon: Package },
  { key: 'reports', label: 'Laporan', icon: ChartColumn },
];

const ROLE_LABELS: Record<StaffRole, string> = {
  owner: 'Pemilik',
  cashier: 'Kasir',
};

interface LayoutProps {
  /** null saat halaman Pengaturan terbuka (tidak ada tab yang aktif). */
  activeTab: TabKey | null;
  onTabChange: (tab: TabKey) => void;
  onOpenSettings: () => void;
  isSettingsOpen: boolean;
  children: ReactNode;
}

/** Teks badge, ikon, warna, dan penjelasan untuk tiap keadaan sinkronisasi. */
function describeSync(
  status: SyncStatus,
  pending: number,
  isOnline: boolean,
): { label: string; detail: string; icon: LucideIcon; style: string } {
  const green = 'bg-success-soft text-success border-success-border';
  const amber = 'bg-warning-soft text-warning border-warning-border';
  const grey = 'bg-surface-muted text-muted border-line';
  const queued = `${pending} data antre`;

  switch (status) {
    case 'local':
      // Mode Lokal tidak butuh internet, tetapi tanda Offline tetap ditampilkan (mis. WhatsApp tidak bisa dibuka).
      if (!isOnline) {
        return { label: 'Offline', detail: 'Internet mati. Jualan tetap bisa; data tersimpan di HP ini.', icon: WifiOff, style: amber };
      }
      return { label: 'Mode Lokal', detail: 'Data hanya tersimpan di HP ini. Pemilik bisa menghubungkannya ke akun cloud lewat Pengaturan.', icon: HardDrive, style: grey };
    case 'unconfigured':
      return { label: 'Cloud mati', detail: 'Toko ini terhubung ke akun cloud, tetapi aplikasi ini belum disetel alamat servernya. Data tetap aman di HP ini.', icon: CloudOff, style: amber };
    case 'offline':
      return {
        label: pending > 0 ? `Offline • ${queued}` : 'Offline',
        detail: 'Internet mati. Jualan tetap bisa; data dikirim otomatis saat internet kembali.',
        icon: WifiOff,
        style: amber,
      };
    case 'checking':
      return { label: 'Memeriksa...', detail: 'Sedang memeriksa akun cloud di HP ini.', icon: Cloud, style: grey };
    case 'needs_login':
      return { label: 'Perlu masuk lagi', detail: 'Akun cloud belum masuk di HP ini, jadi data belum terkirim. Pemilik perlu masuk lagi lewat Pengaturan.', icon: CloudOff, style: amber };
    case 'wrong_account':
      return { label: 'Akun salah', detail: 'Akun yang masuk bukan pemilik toko ini. Pemilik perlu masuk lagi lewat Pengaturan.', icon: CloudOff, style: amber };
    case 'syncing':
      return { label: 'Sinkronisasi...', detail: 'Mengirim perubahan HP ini dan mengambil data terbaru dari cloud.', icon: Cloud, style: grey };
    case 'error':
      return { label: pending ? queued : 'Belum tersinkron', detail: 'Sinkronisasi dengan cloud belum selesai.', icon: Cloud, style: amber };
    case 'pending':
      return { label: queued, detail: 'Data menunggu giliran dikirim. Dikirim otomatis paling lama 30 detik lagi.', icon: Cloud, style: amber };
    case 'synced':
      return { label: 'Tersinkron', detail: 'Perubahan sudah dikirim dan data dari cloud sudah diperiksa.', icon: Cloud, style: green };
  }
}

function SyncStatusSheet({ onClose }: { onClose: () => void }) {
  const { syncStatus, syncError, pendingSyncCount, cloudUser, syncNow, isOnline } = useSession();
  const { label, detail, icon: Icon, style } = describeSync(syncStatus, pendingSyncCount, isOnline);
  const canSyncNow = syncStatus === 'pending' || syncStatus === 'error' || syncStatus === 'synced';

  return (
    <Sheet title="Status Data" onClose={onClose}>
      <div className={`mt-2 flex items-start gap-3 rounded-xl border p-3 ${style}`}>
          <Icon size={24} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-bold">{label}</p>
            <p className="text-sm">{detail}</p>
          </div>
        </div>

        {syncStatus === 'error' && syncError && (
          <p role="alert" className="mt-3 rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm font-semibold text-danger">
            {syncError}
          </p>
        )}
        {cloudUser?.email && syncStatus !== 'local' && (
          <p className="mt-3 text-sm break-all text-muted">Akun cloud: {cloudUser.email}</p>
        )}

        {syncStatus !== 'local' && (
          <button
            type="button"
            onClick={() => void syncNow()}
            disabled={!canSyncNow}
            className="btn btn-primary mt-4 w-full min-h-12"
          >
            {syncStatus === 'syncing' ? 'Menyinkronkan...' : 'Sinkronkan Sekarang'}
          </button>
        )}
    </Sheet>
  );
}

function SyncBadge({ onOpen }: { onOpen: () => void }) {
  const { syncStatus, pendingSyncCount, isOnline } = useSession();
  const { label, icon: Icon, style } = describeSync(syncStatus, pendingSyncCount, isOnline);

  // Di layar sempit (< 400px) teksnya disembunyikan agar nama toko tetap terbaca; ikon dan warna tetap tampil.
  // Tombolnya setinggi 44px supaya mudah diketuk; pil berwarnanya tetap kecil di dalamnya.
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Status data: ${label}. Ketuk untuk rincian`}
      title={label}
      className="inline-flex min-h-11 items-center transition-transform duration-150 active:scale-95"
    >
      <span className={`badge ${style}`}>
        <Icon size={14} aria-hidden="true" />
        <span className="hidden max-w-[9rem] truncate min-[400px]:inline">{label}</span>
      </span>
    </button>
  );
}

interface StaffSwitcherSheetProps {
  /** Dipanggil saat staf lain dipilih; PIN-nya diminta oleh Layout. */
  onSelect: (staff: StaffPin) => void;
  onClose: () => void;
}

function StaffSwitcherSheet({ onSelect, onClose }: StaffSwitcherSheetProps) {
  const { staffList, activeStaff } = useSession();

  return (
    <Sheet
      title="Ganti Kasir"
      description="Pilih siapa yang sedang menjaga kasir, lalu masukkan PIN-nya."
      onClose={onClose}
    >
      {staffList.length === 0 ? (
          <p className="alert alert-warning p-4">
            Belum ada nama kasir yang aktif.
          </p>
        ) : (
          <ul className="space-y-2">
            {staffList.map((staff) => {
              const isActive = staff.id === activeStaff?.id;
              return (
                <li key={staff.id}>
                  <button
                    type="button"
                    onClick={() => (isActive ? onClose() : onSelect(staff))}
                    className={`flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border px-4 text-left transition duration-150 active:scale-[0.98] ${
                      isActive
                        ? 'border-brand bg-brand-soft text-ink'
                        : 'border-line bg-surface text-ink hover:bg-surface-muted'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{staff.name}</span>
                      <span className="block text-xs text-muted">{ROLE_LABELS[staff.role]}</span>
                    </span>
                    {isActive && <Check size={20} className="shrink-0 text-brand" aria-hidden="true" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
    </Sheet>
  );
}

export function Layout({ activeTab, onTabChange, onOpenSettings, isSettingsOpen, children }: LayoutProps) {
  const { store, staffList, activeStaff, setActiveStaffId, isOwnerUnlocked, unlockOwner, lockOwner } = useSession();
  const { showToast } = useToast();
  const [isStaffSheetOpen, setIsStaffSheetOpen] = useState(false);
  const [isSyncSheetOpen, setIsSyncSheetOpen] = useState(false);
  // Staf yang dipilih di "Ganti Kasir" dan sedang menunggu PIN-nya dimasukkan.
  const [pinStaff, setPinStaff] = useState<StaffPin | null>(null);

  const ownerUsesDefaultPin = staffList.some((staff) => staff.role === 'owner' && staff.must_change_pin);

  function handleStaffVerified(staff: StaffPin) {
    setActiveStaffId(staff.id);
    // Masuk sebagai Pemilik (dengan PIN Pemilik) sekaligus membuka Mode Pemilik.
    if (staff.role === 'owner') unlockOwner();
    setPinStaff(null);
    showToast(`Kasir sekarang: ${staff.name}`);
  }

  return (
    <div className="relative mx-auto min-h-dvh max-w-lg bg-cream text-ink sm:border-x sm:border-line">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur-sm">
        {/* Baris utama header (h-14). Baris Mode Pemilik di bawahnya hanya muncul saat terbuka. */}
        <div className="flex h-14 items-center justify-between gap-2 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-base font-bold text-ink">{store.name}</h1>
          <button
            type="button"
            onClick={() => setIsStaffSheetOpen(true)}
            aria-label={`Kasir aktif: ${activeStaff?.name ?? 'belum dipilih'}. Ketuk untuk ganti kasir`}
            className="inline-flex min-h-11 max-w-[9rem] shrink-0 items-center gap-1 rounded-full bg-surface-muted px-3 text-xs font-medium text-ink transition-[background-color,transform] duration-150 hover:bg-line active:scale-95"
          >
            <span className="truncate">Kasir: {activeStaff?.name ?? '-'}</span>
            <ChevronDown size={14} className="shrink-0" aria-hidden="true" />
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <SyncBadge onOpen={() => setIsSyncSheetOpen(true)} />
          <button
            type="button"
            aria-label="Pengaturan"
            aria-current={isSettingsOpen ? 'page' : undefined}
            onClick={onOpenSettings}
            className={`grid h-11 w-11 place-items-center rounded-xl transition-[background-color,color,transform] duration-150 hover:bg-surface-muted active:scale-95 ${
              isSettingsOpen ? 'bg-brand-soft text-brand' : 'text-muted'
            }`}
          >
            <Settings size={22} aria-hidden="true" />
          </button>
        </div>
        </div>

        {isOwnerUnlocked && (
          <div className="flex items-center justify-between gap-2 border-t border-success-border bg-success-soft py-1 pr-2 pl-4 text-success">
            <p className="flex min-w-0 items-center gap-2 text-sm font-semibold">
              <LockOpen size={16} className="shrink-0" aria-hidden="true" />
              <span className="truncate">Mode Pemilik terbuka</span>
            </p>
            <button
              type="button"
              onClick={() => {
                lockOwner();
                showToast('Mode Pemilik dikunci');
              }}
              className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg bg-surface px-3 text-sm font-semibold text-success transition-transform duration-150 hover:bg-success-soft active:scale-95"
            >
              <Lock size={14} aria-hidden="true" />
              Kunci
            </button>
          </div>
        )}
        {isOwnerUnlocked && ownerUsesDefaultPin && (
          <p role="alert" className="border-t border-warning-border bg-warning-soft px-4 py-2 text-sm text-warning">
            <strong>PIN Pemilik masih PIN bawaan.</strong> Segera ganti di Pengaturan supaya kasir tidak bisa membuka
            halaman Pemilik.
          </p>
        )}
      </header>

      <main className="px-4 pt-4">{children}</main>

      <nav
        aria-label="Menu utama"
        className="fixed right-0 bottom-0 left-0 z-30 mx-auto grid h-[calc(4rem+env(safe-area-inset-bottom))] max-w-lg grid-cols-5 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-sm"
      >
        {TABS.map(({ key, label, icon: Icon }) => {
          const isActive = key === activeTab;
          return (
            <button
              key={key}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onTabChange(key)}
              className="flex min-h-11 flex-col items-center justify-center gap-0.5 transition-transform duration-150 active:scale-95"
            >
              <span
                className={`grid h-8 w-12 place-items-center rounded-full transition-colors duration-200 ${
                  isActive ? 'bg-brand-soft text-brand' : 'text-muted hover:bg-surface-muted hover:text-ink'
                }`}
              >
                <Icon size={20} aria-hidden="true" />
              </span>
              <span className={`text-xs leading-4 ${isActive ? 'font-semibold text-brand' : 'text-muted'}`}>
                {label}
              </span>
            </button>
          );
        })}
      </nav>

      {isStaffSheetOpen && (
        <StaffSwitcherSheet
          onSelect={(staff) => {
            setIsStaffSheetOpen(false);
            setPinStaff(staff);
          }}
          onClose={() => setIsStaffSheetOpen(false)}
        />
      )}

      {isSyncSheetOpen && <SyncStatusSheet onClose={() => setIsSyncSheetOpen(false)} />}

      {pinStaff && (
        <PinLockModal
          title={`Masukkan PIN ${pinStaff.name}`}
          description="PIN diperlukan untuk mengganti kasir."
          candidates={[pinStaff]}
          onSuccess={handleStaffVerified}
          onClose={() => setPinStaff(null)}
        />
      )}
    </div>
  );
}
