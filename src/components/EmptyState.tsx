import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  /** `plain` dipakai di dalam kartu lain (tanpa bingkai kedua). */
  variant?: 'card' | 'plain';
}

/** Tampilan saat daftar kosong: ikon, judul, penjelasan, dan satu tombol tindakan. */
export function EmptyState({ icon: Icon, title, description, action, variant = 'card' }: EmptyStateProps) {
  return (
    <div
      className={
        variant === 'card'
          ? 'card p-6 text-center'
          : 'p-6 text-center'
      }
    >
      <Icon size={40} className="mx-auto text-faint" aria-hidden="true" />
      <p className="section-title mt-3">{title}</p>
      <p className="mt-1 text-sm text-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
