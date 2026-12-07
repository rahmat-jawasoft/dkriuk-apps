import { Check, Delete, LockKeyhole, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  EMPTY_PIN_LOCK,
  getPinLockRemainingMs,
  isValidPinFormat,
  parsePinLockState,
  PIN_MAX_ATTEMPTS,
  registerPinFailure,
  verifyPin,
  type PinLockState,
} from '../lib/crypto';
import type { StaffPin } from '../types/models';

const PIN_LOCK_KEY = 'dkriuk_pin_lock';
const MIN_PIN_LENGTH = 4;
const MAX_PIN_LENGTH = 6;
const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

// Keadaan salah-PIN disimpan di localStorage agar muat ulang halaman tidak mereset hitungan mundur.
function readPinLock(): PinLockState {
  try {
    return parsePinLockState(window.localStorage.getItem(PIN_LOCK_KEY));
  } catch {
    return EMPTY_PIN_LOCK;
  }
}

function writePinLock(state: PinLockState): void {
  try {
    window.localStorage.setItem(PIN_LOCK_KEY, JSON.stringify(state));
  } catch {
    // localStorage bisa diblokir browser; pengaman tetap berlaku selama halaman terbuka.
  }
}

interface PinLockModalProps {
  title: string;
  description?: string;
  /** Staf yang PIN-nya diterima. PIN benar jika cocok dengan salah satunya. */
  candidates: StaffPin[];
  onSuccess: (staff: StaffPin) => void;
  onClose: () => void;
}

/** Bottom sheet keypad PIN 4-6 digit. Salah 5 kali berturut-turut mengunci keypad 30 detik. */
export function PinLockModal({ title, description, candidates, onSuccess, onClose }: PinLockModalProps) {
  const titleId = useId();
  const [pin, setPin] = useState('');
  const [lock, setLock] = useState<PinLockState>(readPinLock);
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState('');
  const [isChecking, setIsChecking] = useState(false);
  const isCheckingRef = useRef(false);

  const remainingMs = getPinLockRemainingMs(lock, now);
  const isLocked = remainingMs > 0;
  const hasCandidates = candidates.length > 0;
  const isKeypadDisabled = isLocked || isChecking || !hasCandidates;

  // Jam untuk hitungan mundur.
  useEffect(() => {
    if (!isLocked) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [isLocked]);

  const submit = useCallback(
    async (value: string) => {
      if (isCheckingRef.current || !isValidPinFormat(value) || candidates.length === 0) return;
      if (getPinLockRemainingMs(readPinLock(), Date.now()) > 0) return;

      isCheckingRef.current = true;
      setIsChecking(true);
      setError('');
      try {
        let matched: StaffPin | null = null;
        for (const staff of candidates) {
          if (await verifyPin(value, staff.pin_hash)) {
            matched = staff;
            break;
          }
        }

        if (matched) {
          writePinLock(EMPTY_PIN_LOCK);
          onSuccess(matched);
          return;
        }

        const current = Date.now();
        const next = registerPinFailure(readPinLock(), current);
        writePinLock(next);
        setLock(next);
        setNow(current);
        setPin('');
        // Saat terkunci, pesan hitungan mundur yang tampil; setelah kunci berakhir tidak ada pesan tersisa.
        setError(next.lockedUntil > 0 ? '' : `PIN salah. Sisa ${PIN_MAX_ATTEMPTS - next.failures} kali coba.`);
      } catch (cause) {
        console.error('Gagal memeriksa PIN', cause);
        setPin('');
        setError('PIN tidak bisa diperiksa. Coba lagi.');
      } finally {
        isCheckingRef.current = false;
        setIsChecking(false);
      }
    },
    [candidates, onSuccess],
  );

  const pressDigit = useCallback(
    (digit: string) => {
      if (isKeypadDisabled || pin.length >= MAX_PIN_LENGTH) return;
      const next = pin + digit;
      setPin(next);
      setError('');
      // PIN paling panjang 6 digit, jadi digit ke-6 langsung diperiksa tanpa menekan OK.
      if (next.length === MAX_PIN_LENGTH) void submit(next);
    },
    [isKeypadDisabled, pin, submit],
  );

  const pressBackspace = useCallback(() => {
    if (isKeypadDisabled) return;
    setPin((current) => current.slice(0, -1));
  }, [isKeypadDisabled]);

  // Keyboard fisik (laptop/tablet dengan keyboard).
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      // Biarkan Enter membuka/menutup petunjuk, bukan mencoba PIN yang sedang diketik.
      if (event.key === 'Enter' && event.target instanceof Element && event.target.closest('summary')) return;
      if (event.key === 'Escape') onClose();
      else if (/^\d$/.test(event.key)) pressDigit(event.key);
      else if (event.key === 'Backspace') pressBackspace();
      else if (event.key === 'Enter') void submit(pin);
      else return;
      event.preventDefault();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, pressDigit, pressBackspace, submit, pin]);

  let message = error;
  if (!hasCandidates) message = 'Belum ada PIN yang aktif untuk dibuka.';
  else if (isLocked) message = `Terlalu banyak salah. Coba lagi dalam ${Math.ceil(remainingMs / 1000)} detik.`;

  const keyStyle =
    'grid h-16 place-items-center rounded-2xl bg-stone-100 text-2xl font-bold tabular-nums text-stone-900 transition hover:bg-stone-200 active:scale-[0.96] disabled:opacity-50 disabled:active:scale-100';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-3">
            <LockKeyhole size={24} className="mt-0.5 shrink-0 text-orange-600" aria-hidden="true" />
            <div className="min-w-0">
              <h2 id={titleId} className="text-lg font-bold break-words">
                {title}
              </h2>
              {description && <p className="text-sm text-stone-600">{description}</p>}
            </div>
          </div>
          <button
            type="button"
            aria-label="Tutup"
            onClick={onClose}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-stone-600 hover:bg-stone-100"
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>

        <div
          role="img"
          aria-label={`${pin.length} dari ${MAX_PIN_LENGTH} digit PIN terisi`}
          className="mt-4 flex justify-center gap-3"
        >
          {Array.from({ length: MAX_PIN_LENGTH }, (_, index) => (
            <span
              key={index}
              className={`h-4 w-4 rounded-full border-2 ${
                index < pin.length ? 'border-orange-600 bg-orange-600' : 'border-stone-300 bg-white'
              }`}
            />
          ))}
        </div>

        <p
          role="alert"
          className={`mt-3 min-h-10 text-center text-sm font-semibold ${
            isLocked ? 'text-amber-800' : 'text-red-700'
          }`}
        >
          {message}
        </p>

        <div className="mx-auto mt-1 grid max-w-xs grid-cols-3 gap-3">
          {DIGITS.map((digit) => (
            <button key={digit} type="button" onClick={() => pressDigit(digit)} disabled={isKeypadDisabled} className={keyStyle}>
              {digit}
            </button>
          ))}
          <button
            type="button"
            aria-label="Hapus satu digit"
            onClick={pressBackspace}
            disabled={isKeypadDisabled || pin.length === 0}
            className={keyStyle}
          >
            <Delete size={26} aria-hidden="true" />
          </button>
          <button type="button" onClick={() => pressDigit('0')} disabled={isKeypadDisabled} className={keyStyle}>
            0
          </button>
          <button
            type="button"
            aria-label="OK, periksa PIN"
            onClick={() => void submit(pin)}
            disabled={isKeypadDisabled || pin.length < MIN_PIN_LENGTH}
            className="grid h-16 place-items-center rounded-2xl bg-orange-600 text-white transition hover:bg-orange-700 active:scale-[0.96] disabled:opacity-50 disabled:active:scale-100"
          >
            <Check size={28} aria-hidden="true" />
          </button>
        </div>
        <p className="mt-3 text-center text-xs text-stone-600">PIN 4 sampai 6 angka. Tekan tanda centang jika sudah.</p>
        <details className="mt-2 text-sm text-stone-700">
          <summary className="cursor-pointer py-3 font-semibold text-orange-700">Lupa PIN?</summary>
          <p>Jika PIN kasir terlupa, minta Pemilik membuka Pengaturan → Staf &amp; PIN → Ubah / Ganti PIN di samping nama kasir.</p>
          <p className="mt-2">Jika PIN Pemilik terlupa, Pemilik lain yang masih memiliki akses dapat menggantinya dari menu yang sama. Mengganti kata sandi akun cloud tidak mengubah PIN.</p>
        </details>
      </div>
    </div>
  );
}
