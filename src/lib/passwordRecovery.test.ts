import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { auth, createClient } = vi.hoisted(() => {
  const auth = { resetPasswordForEmail: vi.fn(), getUser: vi.fn(), updateUser: vi.fn(), signOut: vi.fn() };
  return { auth, createClient: vi.fn(() => ({ auth })) };
});
vi.mock('@supabase/supabase-js', () => ({ createClient }));

async function openLink(suffix = '') {
  vi.resetModules();
  vi.stubGlobal('window', { location: new URL(`https://store.example.invalid/${suffix}`) });
  return import('./supabase');
}
const callback = 'reset-password#type=recovery&access_token=test&refresh_token=test';
const email = 'owner@example.invalid';

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('VITE_SUPABASE_URL', 'https://api.example.invalid');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_fixture');
  auth.getUser.mockResolvedValue({ data: { user: { id: 'owner', email } }, error: null });
  auth.updateUser.mockResolvedValue({ error: null });
  auth.signOut.mockResolvedValue({ error: null });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('pemulihan kata sandi akun toko', () => {
  it('meminta tautan untuk origin aplikasi, dengan pesan yang sama untuk email tidak dikenal', async () => {
    const { requestPasswordReset } = await openLink();
    for (const error of [null, { code: 'user_not_found' }]) {
      auth.resetPasswordForEmail.mockResolvedValue({ error });
      expect(await requestPasswordReset(email)).toBeNull();
    }
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith(email, { redirectTo: 'https://store.example.invalid/reset-password' });
  });

  it('memberi pesan jika terlalu sering meminta atau jaringan terputus', async () => {
    const { requestPasswordReset } = await openLink();
    auth.resetPasswordForEmail.mockResolvedValueOnce({ error: { status: 429 } }).mockRejectedValueOnce(new TypeError());
    expect(await requestPasswordReset(email)).toMatch(/Tunggu/);
    expect(await requestPasswordReset(email)).toMatch(/Periksa internet/);
  });

  it.each([
    ['', 'none'], ['#type=signup&access_token=test&refresh_token=test', 'none'],
    ['reset-password', 'request'], ['reset-password/', 'request'], ['reset-password-extra', 'none'],
    ['reset-password#error_code=otp_expired', 'invalid'],
    ['#type=recovery&access_token=test', 'invalid'], ['reset-password#type=signup&access_token=test&refresh_token=test', 'invalid'],
  ])('tidak mengganti sandi dari URL %s', async (url, expected) => {
    const m = await openLink(url);
    expect(m.recoveryRoute).toBe(expected);
    expect(await m.finishPasswordReset('owner', 'contoh-baru')).toBe(m.INVALID_RECOVERY_LINK);
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it('hanya mengubah kata sandi di sesi recovery yang terpisah, lalu menutup sesi tersebut', async () => {
    const m = await openLink(callback);
    expect(m.recoveryRoute).toBe('callback');
    expect(createClient).toHaveBeenCalledWith(expect.any(String), expect.any(String), { auth: expect.objectContaining({
      storageKey: 'dkriuk-password-recovery', persistSession: false, autoRefreshToken: false,
    }) });
    expect(await m.getRecoveryAccount()).toEqual({ id: 'owner', email });
    expect(await m.finishPasswordReset('owner', 'contoh-baru')).toBeNull();
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'contoh-baru' });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('menolak sandi pendek, akun berbeda, dan tautan yang sesi servernya sudah tidak valid', async () => {
    const m = await openLink(callback);
    expect(await m.finishPasswordReset('owner', 'abc')).toMatch(/8 karakter/);
    expect(await m.finishPasswordReset('different', 'contoh-baru')).toBe(m.INVALID_RECOVERY_LINK);
    auth.getUser.mockResolvedValue({ data: { user: null }, error: { status: 401 } });
    expect(await m.finishPasswordReset('owner', 'contoh-baru')).toBe(m.INVALID_RECOVERY_LINK);
    expect(auth.updateUser).not.toHaveBeenCalled();
  });
});
