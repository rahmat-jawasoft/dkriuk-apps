import { describe, expect, it } from 'vitest';
import { describeAuthError, isCloudConfigured, signInWithEmail, signUpWithEmail, supabase } from './supabase';

describe('tanpa .env (VITE_SUPABASE_URL dan VITE_SUPABASE_PUBLISHABLE_KEY kosong)', () => {
  it('tes selalu berjalan tanpa alamat Supabase, walaupun file .env sudah diisi', () => {
    expect(import.meta.env.VITE_SUPABASE_URL ?? '').toBe('');
    expect(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').toBe('');
    expect(import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').toBe('');
  });

  it('client null dan cloud dianggap belum disetel, tanpa error saat modul dimuat', () => {
    expect(supabase).toBeNull();
    expect(isCloudConfigured).toBe(false);
  });

  it('daftar dan masuk mengembalikan pesan, bukan melempar error', async () => {
    expect(await signUpWithEmail('a@b.co', 'rahasia123')).toEqual({ status: 'error', message: 'Cloud belum disetel di aplikasi ini.' });
    expect(await signInWithEmail('a@b.co', 'rahasia123')).toEqual({ status: 'error', message: 'Cloud belum disetel di aplikasi ini.' });
  });
});

describe('describeAuthError', () => {
  it('memetakan kode error Supabase ke pesan sehari-hari', () => {
    expect(describeAuthError({ code: 'invalid_credentials' })).toBe('Email atau kata sandi salah.');
    expect(describeAuthError({ code: 'user_already_exists' })).toBe('Email ini sudah terdaftar. Pilih "Masuk".');
    expect(describeAuthError({ code: 'email_not_confirmed' })).toContain('Email belum dikonfirmasi');
    expect(describeAuthError({ code: 'weak_password' })).toContain('minimal 8 karakter');
    expect(describeAuthError({ code: 'signup_disabled' })).toContain('Pendaftaran akun baru dimatikan');
    expect(describeAuthError({ code: 'over_email_send_rate_limit' })).toContain('Terlalu sering mencoba');
  });

  it('tanpa kode, mencocokkan dari teks pesan bawaan Supabase', () => {
    expect(describeAuthError({ message: 'Invalid login credentials' })).toBe('Email atau kata sandi salah.');
    expect(describeAuthError({ message: 'User already registered' })).toBe('Email ini sudah terdaftar. Pilih "Masuk".');
    expect(describeAuthError({ message: 'Email not confirmed' })).toContain('Email belum dikonfirmasi');
    expect(describeAuthError({ message: 'Password should be at least 6 characters' })).toContain('Kata sandi terlalu lemah');
  });

  it('internet mati dan error yang tidak dikenal', () => {
    expect(describeAuthError({ message: 'Failed to fetch' })).toContain('Tidak bisa menghubungi server');
    expect(describeAuthError({ status: 0 })).toContain('Tidak bisa menghubungi server');
    expect(describeAuthError({ message: 'sesuatu yang aneh', status: 500 })).toBe('Gagal masuk ke akun. Coba lagi.');
    expect(describeAuthError({})).toBe('Gagal masuk ke akun. Coba lagi.');
  });
});
