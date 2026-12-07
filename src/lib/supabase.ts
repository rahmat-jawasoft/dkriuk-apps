import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

const url = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
// Nama resmi Supabase sekarang "publishable key". Nama lama (anon key) tetap dibaca supaya .env lama tidak rusak.
const publicKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

/** Kunci service_role / secret memberi akses penuh tanpa RLS; tidak boleh ada di aplikasi yang dikirim ke browser. */
function isSecretKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true;
  const payload = key.split('.')[1];
  if (!payload) return false;
  try {
    const claims: unknown = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof claims === 'object' && claims !== null && (claims as { role?: unknown }).role === 'service_role';
  } catch {
    return false;
  }
}

export const PASSWORD_RESET_PATH = '/reset-password';

// Tangkap jenis tautan sebelum SDK memproses dan menghapus fragment. Jangan simpan token sendiri.
export function classifyRecoveryLink({ pathname, search, hash }: Pick<Location, 'pathname' | 'search' | 'hash'>): 'none' | 'request' | 'callback' | 'invalid' {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));
  const recovery = fragment.get('type') === 'recovery';
  if (!recovery && pathname !== PASSWORD_RESET_PATH && pathname !== `${PASSWORD_RESET_PATH}/`) return 'none';
  if (fragment.has('error') || fragment.has('error_code') || query.has('error') || query.has('error_code')) return 'invalid';
  if (recovery && fragment.get('access_token') && fragment.get('refresh_token')) return 'callback';
  return !hash && !query.has('code') ? 'request' : 'invalid';
}

export const recoveryRoute = typeof window === 'undefined' ? 'none' : classifyRecoveryLink(window.location);

function buildClient(): SupabaseClient | null {
  if (url === '' || publicKey === '') return null;
  if (isSecretKey(publicKey)) {
    console.error('VITE_SUPABASE_PUBLISHABLE_KEY berisi secret/service_role key. Cloud dimatikan. Pakai publishable key.');
    return null;
  }
  try {
    // Jangan gunakan sesi toko yang tersimpan (atau menimpanya) ketika tautan email dibuka di HP kasir.
    return createClient(url, publicKey, { auth: recoveryRoute === 'none'
      ? { persistSession: true, autoRefreshToken: true }
      : { storageKey: 'dkriuk-password-recovery', persistSession: false, autoRefreshToken: false,
          flowType: 'implicit', detectSessionInUrl: recoveryRoute === 'callback' } });
  } catch (error) {
    console.error('VITE_SUPABASE_URL tidak benar. Cloud dimatikan.', error);
    return null;
  }
}

/** Client Supabase, atau null jika .env belum diisi. Selama null, aplikasi berjalan penuh dalam Mode Lokal. */
export const supabase: SupabaseClient | null = buildClient();
export const isCloudConfigured = supabase !== null;

export interface CloudUser {
  id: string;
  email: string;
}

export type CloudAuthResult =
  | { status: 'signed_in'; user: CloudUser }
  /** Akun dibuat, tetapi Supabase meminta email dikonfirmasi dulu sebelum bisa masuk. */
  | { status: 'confirm_email' }
  | { status: 'error'; message: string };

function toCloudUser(user: User): CloudUser {
  return { id: user.id, email: user.email ?? '' };
}

/** Pesan error login/daftar dalam bahasa sehari-hari. Dicocokkan dari kode error Supabase, lalu dari teksnya. */
export function describeAuthError(error: { code?: string; message?: string; status?: number }): string {
  const code = error.code ?? '';
  const message = (error.message ?? '').toLowerCase();

  if (code === 'invalid_credentials' || message.includes('invalid login credentials')) {
    return 'Email atau kata sandi salah.';
  }
  if (code === 'user_already_exists' || code === 'email_exists' || message.includes('already registered')) {
    return 'Email ini sudah terdaftar. Pilih "Masuk".';
  }
  if (code === 'email_not_confirmed' || message.includes('email not confirmed')) {
    return 'Email belum dikonfirmasi. Buka email dari Supabase, ketuk tautannya, lalu coba Masuk lagi.';
  }
  if (code === 'weak_password' || message.includes('password should be')) {
    return 'Kata sandi terlalu lemah. Pakai minimal 8 karakter.';
  }
  if (code === 'signup_disabled' || message.includes('signups not allowed')) {
    return 'Pendaftaran akun baru dimatikan di server. Pilih "Masuk" dengan akun yang sudah ada.';
  }
  if (code === 'email_address_invalid' || code === 'validation_failed' || message.includes('invalid email')) {
    return 'Alamat email tidak benar.';
  }
  if (code.includes('rate_limit') || error.status === 429) {
    return 'Terlalu sering mencoba. Tunggu beberapa menit lalu coba lagi.';
  }
  if (error.status === 0 || message.includes('failed to fetch') || message.includes('network')) {
    return 'Tidak bisa menghubungi server. Periksa internet lalu coba lagi.';
  }
  return 'Gagal masuk ke akun. Coba lagi.';
}

export async function signUpWithEmail(email: string, password: string): Promise<CloudAuthResult> {
  if (!supabase) return { status: 'error', message: 'Cloud belum disetel di aplikasi ini.' };
  try {
    const { data, error } = await supabase.auth.signUp({ email, password });
    if (error) return { status: 'error', message: describeAuthError(error) };
    if (data.session && data.user) return { status: 'signed_in', user: toCloudUser(data.user) };
    // Supabase menyamarkan "email sudah terdaftar" sebagai pengguna tanpa identitas (tanpa error).
    if (data.user && data.user.identities && data.user.identities.length === 0) {
      return { status: 'error', message: describeAuthError({ code: 'user_already_exists' }) };
    }
    return { status: 'confirm_email' };
  } catch (error) {
    console.error('Gagal mendaftar akun', error);
    return { status: 'error', message: describeAuthError({ status: 0 }) };
  }
}

export async function signInWithEmail(email: string, password: string): Promise<CloudAuthResult> {
  if (!supabase) return { status: 'error', message: 'Cloud belum disetel di aplikasi ini.' };
  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return { status: 'error', message: describeAuthError(error) };
    if (!data.user) return { status: 'error', message: describeAuthError({}) };
    return { status: 'signed_in', user: toCloudUser(data.user) };
  } catch (error) {
    console.error('Gagal masuk ke akun', error);
    return { status: 'error', message: describeAuthError({ status: 0 }) };
  }
}

/** Keluar dari akun di perangkat ini saja. Data lokal tidak disentuh. */
export async function signOutCloud(): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.auth.signOut({ scope: 'local' });
  } catch (error) {
    console.error('Gagal keluar dari akun', error);
  }
}

/**
 * Memantau akun yang sedang masuk. Callback langsung dipanggil sekali dengan sesi yang tersimpan
 * (null jika tidak ada), lalu tiap kali sesi berubah. Mengembalikan fungsi untuk berhenti memantau.
 */
export function onCloudUserChange(callback: (user: CloudUser | null) => void): () => void {
  if (!supabase) {
    callback(null);
    return () => undefined;
  }
  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    callback(session?.user ? toCloudUser(session.user) : null);
  });
  return () => data.subscription.unsubscribe();
}

/** Membaca ulang sesi yang tersimpan (mis. setelah internet kembali). null jika tidak ada sesi yang berlaku. */
export async function getCloudUser(): Promise<CloudUser | null> {
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user ? toCloudUser(data.session.user) : null;
  } catch {
    return null;
  }
}

export const MIN_CLOUD_PASSWORD_LENGTH = 8;
export const INVALID_RECOVERY_LINK = 'Tautan tidak berlaku atau sudah kedaluwarsa. Minta tautan baru.';

/** Tidak membedakan email yang terdaftar dan yang tidak terdaftar. */
export async function requestPasswordReset(email: string): Promise<string | null> {
  if (!supabase) return 'Pemulihan kata sandi memerlukan koneksi ke Supabase.';
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: new URL(PASSWORD_RESET_PATH, window.location.origin).href,
    });
    if (!error || ['user_not_found', 'email_not_found'].includes(error.code ?? '')) return null;
    if (error.status === 429 || error.code?.includes('rate_limit')) return 'Tunggu beberapa menit sebelum meminta tautan lagi.';
  } catch { /* Jangan tampilkan respons server atau data akun. */ }
  return 'Permintaan belum berhasil. Periksa internet lalu coba lagi.';
}

/** Pada route callback, SDK memvalidasi token dari email dan hanya menyimpan sesi ini di memori. */
export async function getRecoveryAccount(): Promise<CloudUser | null> {
  if (!supabase || recoveryRoute !== 'callback') return null;
  try {
    const { data, error } = await supabase.auth.getUser();
    return !error && data.user ? toCloudUser(data.user) : null;
  } catch {
    return null;
  }
}

export async function finishPasswordReset(accountId: string, password: string): Promise<string | null> {
  if (!supabase || recoveryRoute !== 'callback') return INVALID_RECOVERY_LINK;
  if (password.length < MIN_CLOUD_PASSWORD_LENGTH) return `Kata sandi minimal ${MIN_CLOUD_PASSWORD_LENGTH} karakter.`;
  const account = await getRecoveryAccount();
  if (!account || account.id !== accountId) return INVALID_RECOVERY_LINK;
  try {
    const { error } = await supabase.auth.updateUser({ password });
    if (!error) {
      await signOutCloud(); // Hanya sesi tautan; bukan sesi toko yang tersimpan di browser.
      return null;
    }
    if (error.code === 'same_password') return 'Gunakan kata sandi yang berbeda dari sebelumnya.';
    if (error.code === 'weak_password') return 'Kata sandi belum memenuhi syarat keamanan. Coba kata sandi yang lebih kuat.';
    if (error.status === 401 || error.status === 403) return INVALID_RECOVERY_LINK;
  } catch { /* Jangan catat isi permintaan atau token tautan. */ }
  return 'Kata sandi belum berhasil diubah. Coba lagi.';
}
