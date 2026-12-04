import {
  ChartColumn,
  Check,
  ChevronDown,
  Cloud,
  HardDrive,
  Package,
  ReceiptText,
  Settings,
  ShoppingCart,
  Wallet,
  WifiOff,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useSession } from '../context/SessionContext';
import type { StaffRole } from '../types/models';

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

function SyncBadge() {
  const { isOnline, isLocalMode, pendingSyncCount } = useSession();

  let Icon: LucideIcon = Cloud;
  let label = 'Tersinkron';
  let style = 'bg-emerald-50 text-emerald-700 border-emerald-200';

  if (!isOnline) {
    Icon = WifiOff;
    label = 'Offline';
    style = 'bg-amber-50 text-amber-800 border-amber-200';
  } else if (isLocalMode) {
    Icon = HardDrive;
    label = 'Mode Lokal';
    style = 'bg-stone-100 text-stone-700 border-stone-200';
  } else if (pendingSyncCount > 0) {
    label = `${pendingSyncCount} antre`;
    style = 'bg-amber-50 text-amber-800 border-amber-200';
  }

  // Di layar sempit (< 400px) teksnya disembunyikan agar nama toko tetap terbaca; ikon dan warna tetap tampil.
  return (
    <span
      role="status"
      aria-label={`Status data: ${label}`}
      title={label}
      className={`inline-flex min-h-7 items-center gap-1 rounded-full border px-2 text-[11px] font-semibold whitespace-nowrap ${style}`}
    >
      <Icon size={14} aria-hidden="true" />
      <span className="hidden min-[400px]:inline">{label}</span>
    </span>
  );
}

function StaffSwitcherSheet({ onClose }: { onClose: () => void }) {
  const { staffList, activeStaff, setActiveStaffId } = useSession();

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="staff-switcher-title"
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-1 flex items-center justify-between gap-2">
          <h2 id="staff-switcher-title" className="text-lg font-bold">
            Ganti Kasir
          </h2>
          <button
            type="button"
            aria-label="Tutup"
            onClick={onClose}
            className="grid h-11 w-11 place-items-center rounded-xl text-stone-600 hover:bg-stone-100"
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>
        <p className="mb-4 text-sm text-stone-600">Pilih siapa yang sedang menjaga kasir.</p>

        {staffList.length === 0 ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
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
                    onClick={() => {
                      setActiveStaffId(staff.id);
                      onClose();
                    }}
                    className={`flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border px-4 text-left transition ${
                      isActive
                        ? 'border-orange-600 bg-orange-50 text-stone-900'
                        : 'border-stone-200 bg-white text-stone-900 hover:bg-stone-100'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{staff.name}</span>
                      <span className="block text-xs text-stone-600">{ROLE_LABELS[staff.role]}</span>
                    </span>
                    {isActive && <Check size={20} className="shrink-0 text-orange-600" aria-hidden="true" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

export function Layout({ activeTab, onTabChange, onOpenSettings, isSettingsOpen, children }: LayoutProps) {
  const { store, activeStaff } = useSession();
  const [isStaffSheetOpen, setIsStaffSheetOpen] = useState(false);

  return (
    <div className="relative mx-auto min-h-dvh max-w-lg bg-[#FFFBF7] text-stone-900">
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-stone-200 bg-white px-3">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-sm font-bold">{store.name}</h1>
          <button
            type="button"
            onClick={() => setIsStaffSheetOpen(true)}
            aria-label={`Kasir aktif: ${activeStaff?.name ?? 'belum dipilih'}. Ketuk untuk ganti kasir`}
            className="inline-flex min-h-9 max-w-[9rem] shrink-0 items-center gap-1 rounded-full bg-stone-100 px-3 text-xs font-medium text-stone-800 hover:bg-stone-200"
          >
            <span className="truncate">Kasir: {activeStaff?.name ?? '-'}</span>
            <ChevronDown size={14} className="shrink-0" aria-hidden="true" />
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <SyncBadge />
          <button
            type="button"
            aria-label="Pengaturan"
            aria-current={isSettingsOpen ? 'page' : undefined}
            onClick={onOpenSettings}
            className={`grid h-11 w-11 place-items-center rounded-xl hover:bg-stone-100 ${
              isSettingsOpen ? 'text-orange-600' : 'text-stone-600'
            }`}
          >
            <Settings size={22} aria-hidden="true" />
          </button>
        </div>
      </header>

      <main className="px-4 pt-4">{children}</main>

      <nav
        aria-label="Menu utama"
        className="fixed right-0 bottom-0 left-0 z-30 mx-auto grid h-16 max-w-lg grid-cols-5 border-t border-stone-200 bg-white"
      >
        {TABS.map(({ key, label, icon: Icon }) => {
          const isActive = key === activeTab;
          return (
            <button
              key={key}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onTabChange(key)}
              className={`flex flex-col items-center justify-center gap-1 text-[11px] ${
                isActive ? 'font-semibold text-orange-600' : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              <Icon size={20} aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </nav>

      {isStaffSheetOpen && <StaffSwitcherSheet onClose={() => setIsStaffSheetOpen(false)} />}
    </div>
  );
}
