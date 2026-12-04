import { describe, expect, it } from 'vitest';
import { hashPin, isValidPinFormat, verifyPin } from './crypto';

describe('hashPin & verifyPin', () => {
  it('menghasilkan format pbkdf2$<saltHex>$<hashHex>', async () => {
    const hash = await hashPin('1234');
    expect(hash).toMatch(/^pbkdf2\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  });

  it('verifyPin benar untuk PIN yang sama dan salah untuk PIN lain', async () => {
    const hash = await hashPin('1234');
    expect(await verifyPin('1234', hash)).toBe(true);
    expect(await verifyPin('4321', hash)).toBe(false);
  });

  it('dua kali hashPin untuk PIN yang sama menghasilkan string berbeda (salt acak)', async () => {
    const first = await hashPin('1234');
    const second = await hashPin('1234');
    expect(first).not.toBe(second);
  });

  it('verifyPin menolak hash yang formatnya rusak', async () => {
    expect(await verifyPin('1234', '')).toBe(false);
    expect(await verifyPin('1234', 'sha256$abcd$abcd')).toBe(false);
    expect(await verifyPin('1234', 'pbkdf2$zz$zz')).toBe(false);
  });
});

describe('isValidPinFormat', () => {
  it('hanya menerima 4 sampai 6 digit angka', () => {
    expect(isValidPinFormat('1234')).toBe(true);
    expect(isValidPinFormat('123456')).toBe(true);
    expect(isValidPinFormat('123')).toBe(false);
    expect(isValidPinFormat('1234567')).toBe(false);
    expect(isValidPinFormat('12a4')).toBe(false);
  });
});
