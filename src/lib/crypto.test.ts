import { describe, expect, it } from 'vitest';
import {
  EMPTY_PIN_LOCK,
  getPinLockRemainingMs,
  hashPin,
  isValidPinFormat,
  parsePinLockState,
  PIN_LOCK_MS,
  PIN_MAX_ATTEMPTS,
  registerPinFailure,
  verifyPin,
  type PinLockState,
} from './crypto';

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

describe('pengaman tebak-tebakan PIN', () => {
  const NOW = 1_800_000_000_000;

  function salah(kali: number, start: PinLockState = EMPTY_PIN_LOCK, now = NOW): PinLockState {
    let state = start;
    for (let i = 0; i < kali; i += 1) state = registerPinFailure(state, now);
    return state;
  }

  it('batasnya 5 kali salah dan kunci 30 detik', () => {
    expect(PIN_MAX_ATTEMPTS).toBe(5);
    expect(PIN_LOCK_MS).toBe(30_000);
  });

  it('4 kali salah belum mengunci', () => {
    const state = salah(4);
    expect(state).toEqual({ failures: 4, lockedUntil: 0 });
    expect(getPinLockRemainingMs(state, NOW)).toBe(0);
  });

  it('salah ke-5 berturut-turut mengunci 30 detik dan hitungan salah kembali 0', () => {
    const state = salah(5);
    expect(state).toEqual({ failures: 0, lockedUntil: NOW + 30_000 });
    expect(getPinLockRemainingMs(state, NOW)).toBe(30_000);
    expect(getPinLockRemainingMs(state, NOW + 12_000)).toBe(18_000);
  });

  it('kunci berakhir tepat setelah 30 detik, lalu butuh 5 kali salah lagi untuk terkunci', () => {
    const locked = salah(5);
    expect(getPinLockRemainingMs(locked, NOW + 29_999)).toBe(1);
    expect(getPinLockRemainingMs(locked, NOW + 30_000)).toBe(0);

    const later = NOW + 31_000;
    const afterFour = salah(4, locked, later);
    expect(getPinLockRemainingMs(afterFour, later)).toBe(0);
    expect(getPinLockRemainingMs(salah(1, afterFour, later), later)).toBe(30_000);
  });

  it('jam perangkat yang dimundurkan tidak memperpanjang kunci melebihi 30 detik', () => {
    const locked = salah(5);
    expect(getPinLockRemainingMs(locked, NOW - 3_600_000)).toBe(30_000);
  });

  it('keadaan bertahan lewat simpan-baca (muat ulang halaman tidak mereset)', () => {
    const afterThree = salah(3);
    expect(parsePinLockState(JSON.stringify(afterThree))).toEqual(afterThree);

    const locked = salah(5);
    const restored = parsePinLockState(JSON.stringify(locked));
    expect(getPinLockRemainingMs(restored, NOW + 10_000)).toBe(20_000);
  });

  it('isi simpanan yang kosong atau rusak dianggap belum pernah salah', () => {
    for (const raw of [null, '', 'bukan json', 'null', '[]', '{"failures":"3","lockedUntil":0}', '{"failures":-1,"lockedUntil":0}', '{"failures":99,"lockedUntil":0}', '{"failures":1}']) {
      expect(parsePinLockState(raw)).toEqual(EMPTY_PIN_LOCK);
    }
  });
});
