import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode, type TouchEvent as ReactTouchEvent } from 'react';
import { useBackLayer } from '../lib/backNavigation';

interface SheetProps {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  onClose: () => void;
  /** Matikan penutupan lewat latar saat sheet berisi form yang sedang diisi. */
  dismissible?: boolean;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Jarak geser ke bawah untuk menutup sheet di HP. */
const DRAG_CLOSE_PX = 110;

/**
 * Bottom sheet (di HP) / dialog tengah (di layar lebih lebar) yang dipakai semua popup.
 * Menangani Escape, fokus keyboard, kunci gulir latar, dan area aman iPhone.
 */
export function Sheet({ title, description, children, onClose, dismissible = true }: SheetProps) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const dismissibleRef = useRef(dismissible);
  dismissibleRef.current = dismissible;
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef<{ startY: number; delta: number; startTime: number } | null>(null);

  // Swipe-back / tombol kembali menutup sheet ini lebih dulu, bukan halaman di belakangnya.
  useBackLayer(() => closeRef.current(), { dismissible });

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const panel = panelRef.current;
    const initial = panel?.querySelector<HTMLElement>('[autofocus]') ?? panel?.querySelector<HTMLElement>(FOCUSABLE);
    initial?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && dismissibleRef.current) {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !panel) return;

      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (!panel.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, []);

  function handleTouchStart(event: ReactTouchEvent<HTMLDivElement>) {
    if (!dismissibleRef.current || event.touches.length !== 1) return;
    const panel = panelRef.current;
    // Hanya mulai geser-tutup jika isi sheet sedang di posisi paling atas.
    if (!panel || panel.scrollTop > 0) return;
    dragRef.current = { startY: event.touches[0].clientY, delta: 0, startTime: performance.now() };
  }

  function handleTouchMove(event: ReactTouchEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || event.touches.length !== 1) return;
    const delta = Math.max(0, event.touches[0].clientY - drag.startY);
    drag.delta = delta;
    if (delta > 0) {
      setIsDragging(true);
      setDragY(delta);
    }
  }

  function handleTouchEnd() {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    const elapsed = Math.max(1, performance.now() - drag.startTime);
    const isFastFlick = drag.delta > 36 && drag.delta / elapsed > 0.55;
    setIsDragging(false);
    setDragY(0);
    if (dismissibleRef.current && (drag.delta >= DRAG_CLOSE_PX || isFastFlick)) closeRef.current();
  }

  return (
    <div
      className="animate-fade-in fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center"
      onClick={(event) => {
        if (dismissible && event.target === event.currentTarget) closeRef.current();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        style={{
          paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))',
          transform: `translateY(${dragY}px)`,
          transition: isDragging ? 'none' : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className="animate-sheet-in max-h-[90dvh] w-full max-w-lg touch-pan-y overflow-y-auto overscroll-contain rounded-t-3xl bg-surface p-5 shadow-2xl sm:rounded-2xl"
      >
        {/* Pegangan sheet di HP: geser ke bawah untuk menutup. */}
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-line-strong sm:hidden" aria-hidden="true" />
        <div className="flex items-start justify-between gap-2">
          <h2 id={titleId} className="flex min-w-0 items-center gap-2 text-lg font-bold break-words text-ink">
            {title}
          </h2>
          <button
            type="button"
            aria-label="Tutup"
            onClick={onClose}
            disabled={!dismissible}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-muted transition-colors duration-150 hover:bg-surface-muted active:scale-95 disabled:pointer-events-none disabled:opacity-50"
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>
        {description && (
          <p id={descriptionId} className="mt-1 mb-3 text-sm text-muted">
            {description}
          </p>
        )}
        {children}
      </div>
    </div>
  );
}
