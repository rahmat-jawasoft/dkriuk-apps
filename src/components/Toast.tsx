import { CircleAlert, CircleCheck } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

type ToastType = 'success' | 'error';

interface ToastState {
  id: number;
  message: string;
  type: ToastType;
}

interface ToastContextValue {
  showToast: (message: string, type?: ToastType) => void;
}

const TOAST_DURATION_MS = 2500;

const TOAST_STYLES: Record<ToastType, string> = {
  success: 'alert-success',
  error: 'alert-danger',
};

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timerRef = useRef<number | undefined>(undefined);

  const showToast = useCallback((message: string, type: ToastType = 'success') => {
    window.clearTimeout(timerRef.current);
    setToast({ id: Date.now(), message, type });
    timerRef.current = window.setTimeout(() => setToast(null), TOAST_DURATION_MS);
  }, []);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-16 z-[60] flex justify-center px-4 sm:top-4">
        <div
          className="w-full max-w-lg"
          role={toast?.type === 'error' ? 'alert' : 'status'}
          aria-live={toast?.type === 'error' ? 'assertive' : 'polite'}
        >
          {toast && (
            <div
              key={toast.id}
              className={`animate-toast-in flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold shadow-lg ${TOAST_STYLES[toast.type]}`}
            >
              {toast.type === 'success' ? (
                <CircleCheck size={18} className="animate-pop shrink-0" aria-hidden="true" />
              ) : (
                <CircleAlert size={18} className="animate-pop shrink-0" aria-hidden="true" />
              )}
              <span className="min-w-0">{toast.message}</span>
            </div>
          )}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast harus dipakai di dalam ToastProvider');
  return context;
}
