import { describe, expect, it } from 'vitest';
import { endOfLocalDay, formatRupiah, localDateKey, normalizeWaPhone, startOfLocalDay } from './format';

describe('formatRupiah', () => {
  it('memformat tanpa desimal dengan titik ribuan', () => {
    expect(formatRupiah(15000)).toBe('Rp 15.000');
    expect(formatRupiah(0)).toBe('Rp 0');
    expect(formatRupiah(1250000)).toBe('Rp 1.250.000');
  });

  it('menaruh tanda minus di depan untuk angka negatif', () => {
    expect(formatRupiah(-5000)).toBe('-Rp 5.000');
  });
});

describe('normalizeWaPhone', () => {
  it('mengubah awalan 08 menjadi 628', () => {
    expect(normalizeWaPhone('08123456789')).toBe('628123456789');
  });

  it('membuang spasi, strip, dan tanda plus', () => {
    expect(normalizeWaPhone('+62 812-3456-789')).toBe('628123456789');
    expect(normalizeWaPhone('8123456789')).toBe('628123456789');
  });
});

describe('tanggal lokal (tes dijalankan dengan TZ=Asia/Jakarta)', () => {
  // 22.00 UTC tanggal 3 = 05.00 WIB tanggal 4.
  const subuh = new Date('2026-12-03T22:00:00.000Z');

  it('localDateKey memakai tanggal lokal, bukan tanggal UTC', () => {
    expect(localDateKey(subuh)).toBe('261204');
  });

  it('startOfLocalDay dan endOfLocalDay mengapit hari lokal yang sama', () => {
    expect(startOfLocalDay(subuh).toISOString()).toBe('2026-12-03T17:00:00.000Z');
    expect(endOfLocalDay(subuh).toISOString()).toBe('2026-12-04T16:59:59.999Z');
  });
});
