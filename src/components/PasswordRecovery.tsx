import { useEffect, useId, useState, type FormEvent } from 'react';
import {
  finishPasswordReset, getRecoveryAccount, INVALID_RECOVERY_LINK, MIN_CLOUD_PASSWORD_LENGTH,
  PASSWORD_RESET_PATH, recoveryRoute, requestPasswordReset, type CloudUser,
} from '../lib/supabase';
import { PasswordInput } from './PasswordInput';

const field =
  'min-h-12 w-full rounded-xl border border-stone-300 bg-white px-4 text-base text-stone-900 outline-none focus:border-orange-700 focus:ring-2 focus:ring-orange-200';
const primary =
  'mt-4 min-h-12 w-full rounded-xl bg-orange-700 px-4 font-semibold text-white transition hover:bg-orange-800 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100';
const secondary =
  'mt-2 min-h-11 w-full rounded-xl bg-stone-100 px-3 font-semibold text-stone-800 transition hover:bg-stone-200';

export function RequestResetForm({ initialEmail = '', onBack }: { initialEmail?: string; onBack: () => void }) {
  const id = useId();
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || sent) return;
    const value = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setError('Masukkan alamat email yang benar.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const failure = await requestPasswordReset(value);
      if (failure) setError(failure);
      else setSent(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form aria-label="Lupa kata sandi" onSubmit={submit} noValidate>
      <h2 className="text-lg font-bold">Lupa kata sandi?</h2>
      {sent ? (
        <p role="status" className="mt-2 text-sm">Jika email tersebut terdaftar, Anda akan menerima tautan untuk membuat kata sandi baru. Periksa juga folder spam. Jangan bagikan tautan itu.</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-stone-600">Masukkan email akun toko. Tautan ini hanya untuk kata sandi cloud, bukan PIN.</p>
          <label htmlFor={id} className="mt-3 block text-sm font-semibold">Email akun toko</label>
          <input id={id} type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} value={email} onChange={e => setEmail(e.target.value)} className={`mt-1 ${field}`} />
          {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
          <button type="submit" className={primary} disabled={busy}>{busy ? 'Memproses...' : 'Kirim tautan pemulihan'}</button>
        </>
      )}
      <button type="button" onClick={onBack} className={secondary}>Kembali</button>
    </form>
  );
}

/** Tidak memasang SessionProvider, membuat toko, atau menjalankan sinkronisasi dalam sesi pemulihan. */
export function PasswordRecoveryPage() {
  const [account, setAccount] = useState<CloudUser | null>(null);
  const [state, setState] = useState<'checking' | 'invalid' | 'request' | 'edit' | 'done'>(
    recoveryRoute === 'callback' ? 'checking' : recoveryRoute === 'invalid' ? 'invalid' : 'request',
  );
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pwId = useId();
  const confirmId = useId();

  useEffect(() => {
    let active = true;
    // SDK harus selesai membaca fragment sebelum URL dibersihkan. Refresh tidak boleh memakai sesi toko sebagai pengganti tautan.
    async function initialize() {
      const user = recoveryRoute === 'callback' ? await getRecoveryAccount() : null;
      if (!active) return;
      window.history.replaceState(null, '', PASSWORD_RESET_PATH);
      if (recoveryRoute === 'callback') {
        setAccount(user);
        setState(user ? 'edit' : 'invalid');
      }
    }
    void initialize();
    return () => { active = false; };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !account) return;
    if (password.length < MIN_CLOUD_PASSWORD_LENGTH || password !== confirm) {
      setError(password.length < MIN_CLOUD_PASSWORD_LENGTH ? `Kata sandi minimal ${MIN_CLOUD_PASSWORD_LENGTH} karakter.` : 'Kata sandi dan ulangannya tidak sama.');
      return;
    }
    setBusy(true);
    try {
      const failure = await finishPasswordReset(account.id, password);
      if (failure === INVALID_RECOVERY_LINK) setState('invalid');
      else if (failure) setError(failure);
      else setState('done');
      if (!failure || failure === INVALID_RECOVERY_LINK) {
        setPassword(''); setConfirm(''); setAccount(null); setError('');
      }
    } finally { setBusy(false); }
  }

  const goHome = () => window.location.replace('/');
  return (
    <main className="mx-auto min-h-dvh max-w-lg bg-cream p-4 text-stone-900 sm:border-x sm:border-stone-200">
      <h1 className="mt-6 text-xl font-bold">Pemulihan akun Kiosku</h1>
      <section className="mt-4 rounded-2xl border border-stone-200 bg-white p-4">
        {state === 'checking' && <p role="status">Memeriksa tautan...</p>}
        {state === 'invalid' && <p role="alert" className="mb-3 text-sm text-red-700">{INVALID_RECOVERY_LINK}</p>}
        {(state === 'invalid' || state === 'request') && <RequestResetForm onBack={goHome} />}
        {state === 'edit' && account && (
          <form aria-label="Buat kata sandi baru" onSubmit={submit} noValidate>
            <p className="text-sm">Buat kata sandi baru untuk <strong className="break-all">{account.email}</strong>. PIN staf tidak berubah.</p>
            <label className="mt-3 block font-semibold" htmlFor={pwId}>Kata Sandi Baru</label>
            <PasswordInput id={pwId} fieldName="kata sandi baru" value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" className={field} />
            <p className="mt-1 text-sm text-stone-600">Minimal {MIN_CLOUD_PASSWORD_LENGTH} karakter.</p>
            <label className="mt-3 block font-semibold" htmlFor={confirmId}>Ulangi Kata Sandi</label>
            <PasswordInput id={confirmId} fieldName="ulangan kata sandi" value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="new-password" className={field} />
            {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
            <button type="submit" disabled={busy} className={primary}>{busy ? 'Menyimpan...' : 'Simpan kata sandi baru'}</button>
            <button type="button" disabled={busy} className={secondary} onClick={goHome}>Batal</button>
          </form>
        )}
        {state === 'done' && <><p role="status">Kata sandi akun toko sudah diganti. Gunakan kata sandi baru saat masuk lagi.</p><button type="button" onClick={goHome} className={primary}>Kembali ke Kiosku</button></>}
      </section>
    </main>
  );
}
