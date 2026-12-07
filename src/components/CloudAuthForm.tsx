import { useId, useState, type FormEvent } from 'react';
import { MIN_CLOUD_PASSWORD_LENGTH, signInWithEmail, signOutCloud, signUpWithEmail, type CloudUser } from '../lib/supabase';
import { PasswordInput } from './PasswordInput';
import { RequestResetForm } from './PasswordRecovery';

type Mode = 'signup' | 'signin';

interface CloudAuthFormProps {
  /** Tab yang terbuka lebih dulu. */
  initialMode: Mode;
  /** false = hanya "Masuk" (dipakai saat pemilik masuk lagi ke toko yang sudah terhubung). */
  allowSignup?: boolean;
  /**
   * Dipanggil setelah email dan kata sandi diterima server. Kembalikan null jika langkah berikutnya berhasil,
   * atau pesan error untuk ditampilkan. Jika mengembalikan pesan, akun langsung dikeluarkan lagi dari perangkat ini.
   */
  onAuthenticated: (user: CloudUser) => Promise<string | null>;
  submitLabel: Record<Mode, string>;
}

const FIELD =
  'min-h-12 w-full rounded-xl border border-stone-300 bg-white px-4 text-base text-stone-900 outline-none focus:border-orange-600 focus:ring-2 focus:ring-orange-200';

/** Formulir Daftar / Masuk akun toko (email + kata sandi Supabase). */
export function CloudAuthForm({ initialMode, allowSignup = true, onAuthenticated, submitLabel }: CloudAuthFormProps) {
  const emailFieldId = useId();
  const passwordFieldId = useId();
  const [mode, setMode] = useState<Mode>(allowSignup ? initialMode : 'signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [resetRequested, setResetRequested] = useState(false);

  if (resetRequested) return <RequestResetForm initialEmail={email} onBack={() => setResetRequested(false)} />;

  function switchMode(next: Mode) {
    setMode(next);
    setError('');
    setInfo('');
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isBusy) return;
    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Alamat email tidak benar. Contoh: nama@gmail.com');
      return;
    }
    if (mode === 'signup' && password.length < MIN_CLOUD_PASSWORD_LENGTH) {
      setError(`Kata sandi minimal ${MIN_CLOUD_PASSWORD_LENGTH} karakter.`);
      return;
    }
    if (password === '') {
      setError('Isi dulu kata sandinya.');
      return;
    }

    setIsBusy(true);
    setError('');
    setInfo('');
    try {
      const result = mode === 'signup' ? await signUpWithEmail(cleanEmail, password) : await signInWithEmail(cleanEmail, password);
      if (result.status === 'error') {
        setError(result.message);
        return;
      }
      if (result.status === 'confirm_email') {
        setMode('signin');
        setPassword('');
        setInfo(`Akun dibuat. Buka email ${cleanEmail}, ketuk tautan konfirmasinya, lalu kembali ke sini dan pilih Masuk.`);
        return;
      }
      const failure = await onAuthenticated(result.user);
      if (failure !== null) {
        await signOutCloud();
        setError(failure);
      }
    } catch (cause) {
      console.error('Gagal menyelesaikan masuk akun', cause);
      await signOutCloud();
      setError('Terjadi kesalahan. Coba lagi.');
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate aria-label="Akun toko">
      {allowSignup && (
        <div role="tablist" aria-label="Daftar atau masuk" className="grid grid-cols-2 gap-2 rounded-2xl bg-stone-100 p-1">
          {(['signup', 'signin'] as const).map((key) => (
            <button
              key={key}
              type="button"
              disabled={isBusy}
              role="tab"
              aria-selected={mode === key}
              onClick={() => switchMode(key)}
              className={`min-h-11 rounded-xl font-semibold ${
                mode === key ? 'bg-white text-orange-600 shadow-xs' : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              {key === 'signup' ? 'Daftar' : 'Masuk'}
            </button>
          ))}
        </div>
      )}

      <label htmlFor={emailFieldId} className="mt-3 block text-sm font-semibold">
        Email
      </label>
      <input
        id={emailFieldId}
        type="email"
        inputMode="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="nama@gmail.com"
        className={`mt-1 ${FIELD}`}
      />

      <label htmlFor={passwordFieldId} className="mt-3 block text-sm font-semibold">
        Kata Sandi
      </label>
      <PasswordInput
        key={mode}
        id={passwordFieldId}
        fieldName="kata sandi"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
        placeholder={mode === 'signup' ? `Minimal ${MIN_CLOUD_PASSWORD_LENGTH} karakter` : 'Kata sandi akun toko'}
        className={FIELD}
      />
      {mode === 'signup' && (
        <p className="mt-1 text-sm text-stone-600">Ini kata sandi akun toko, bukan PIN kasir. Catat di tempat aman.</p>
      )}
      <button
        type="button"
        disabled={isBusy}
        className="min-h-11 text-sm font-semibold text-orange-700 underline underline-offset-2"
        onClick={() => {
          setPassword('');
          setError('');
          setInfo('');
          setResetRequested(true);
        }}
      >
        Lupa kata sandi?
      </button>

      {info !== '' && (
        <p role="status" className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">
          {info}
        </p>
      )}
      {error !== '' && (
        <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={isBusy}
        className="mt-4 min-h-12 w-full rounded-xl bg-orange-600 px-4 font-semibold text-white transition hover:bg-orange-700 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100"
      >
        {isBusy ? 'Memproses...' : submitLabel[mode]}
      </button>
    </form>
  );
}
