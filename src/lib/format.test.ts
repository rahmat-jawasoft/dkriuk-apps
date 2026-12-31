import { describe, expect, it } from 'vitest';
import {
  endOfLocalDay,
  formatQty,
  formatRupiah,
  formatTanggal,
  formatTanggalSaja,
  getCustomRange,
  getReportRange,
  parseDateInput,
  toDateInput,
  localDateKey,
  normalizeWaPhone,
  parseQty,
  parseSignedQty,
  qtyToInput,
  startOfLocalDay,
} from './format';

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

describe('jumlah stok', () => {
  it('formatQty memakai koma desimal dan titik ribuan', () => {
    expect(formatQty(2.5)).toBe('2,5');
    expect(formatQty(50)).toBe('50');
    expect(formatQty(1000)).toBe('1.000');
    expect(formatQty(0.125)).toBe('0,125');
  });

  it('qtyToInput tidak memakai pemisah ribuan, supaya bisa dibaca lagi oleh parseQty', () => {
    expect(qtyToInput(2.5)).toBe('2,5');
    expect(qtyToInput(1000)).toBe('1000');
    expect(parseQty(qtyToInput(1000))).toBe(1000);
    expect(parseQty(qtyToInput(0.125))).toBe(0.125);
  });

  it('parseQty menerima koma atau titik sebagai desimal', () => {
    expect(parseQty('2,5')).toBe(2.5);
    expect(parseQty('2.5')).toBe(2.5);
    expect(parseQty(' 50 ')).toBe(50);
    expect(parseQty('0')).toBe(0);
  });

  it('parseQty menolak teks kosong, negatif, huruf, dua pemisah, atau lebih dari 3 desimal', () => {
    for (const text of ['', '  ', '-5', 'abc', '1.000,5', '1,2,3', '2,', ',5', '0,1234', '1e3']) {
      expect(parseQty(text)).toBeNull();
    }
  });

  it('parseSignedQty menerima angka positif atau negatif untuk penyesuaian stok', () => {
    expect(parseSignedQty('5')).toBe(5);
    expect(parseSignedQty('+5')).toBe(5);
    expect(parseSignedQty('-5')).toBe(-5);
    expect(parseSignedQty(' -2,5 ')).toBe(-2.5);
    expect(parseSignedQty('0')).toBe(0);
    for (const text of ['', '-', '+', '--5', 'abc', '1,2,3']) {
      expect(parseSignedQty(text)).toBeNull();
    }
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

describe('rentang laporan (batas hari lokal, TZ=Asia/Jakarta)', () => {
  // 22.30 UTC tanggal 3 = 05.30 WIB tanggal 4 Desember 2026.
  const subuh = new Date('2026-12-03T22:30:00.000Z');
  const iso = (range: { start: Date; end: Date }) => [range.start.toISOString(), range.end.toISOString()];

  it('Hari Ini: 00.00 sampai 23.59 hari lokal, jadi belanja jam 05.00 pagi masuk hari ini', () => {
    const range = getReportRange('today', subuh);
    expect(iso(range)).toEqual(['2026-12-03T17:00:00.000Z', '2026-12-04T16:59:59.999Z']);

    const belanjaSubuh = '2026-12-03T22:00:00.000Z';
    expect(belanjaSubuh >= range.start.toISOString() && belanjaSubuh <= range.end.toISOString()).toBe(true);
    const kemarin = getReportRange('yesterday', subuh);
    expect(belanjaSubuh >= kemarin.start.toISOString() && belanjaSubuh <= kemarin.end.toISOString()).toBe(false);
  });

  it('Kemarin: satu hari penuh sebelum hari ini', () => {
    expect(iso(getReportRange('yesterday', subuh))).toEqual(['2026-12-02T17:00:00.000Z', '2026-12-03T16:59:59.999Z']);
  });

  it('7 Hari: hari ini dan 6 hari sebelumnya, melewati pergantian bulan', () => {
    expect(iso(getReportRange('last7', subuh))).toEqual(['2026-11-27T17:00:00.000Z', '2026-12-04T16:59:59.999Z']);
  });

  it('Bulan Ini: tanggal 1 sampai hari ini', () => {
    expect(iso(getReportRange('month', subuh))).toEqual(['2026-11-30T17:00:00.000Z', '2026-12-04T16:59:59.999Z']);
  });

  it('Kemarin pada tanggal 1 Januari mundur ke 31 Desember tahun sebelumnya', () => {
    const tahunBaru = new Date(2027, 0, 1, 9, 0);
    expect(toDateInput(getReportRange('yesterday', tahunBaru).start)).toBe('2026-12-31');
  });

  it('getCustomRange menerima urutan terbalik', () => {
    const a = new Date(2026, 10, 20);
    const b = new Date(2026, 11, 2);
    expect(iso(getCustomRange(b, a))).toEqual(iso(getCustomRange(a, b)));
    expect(iso(getCustomRange(a, b))).toEqual(['2026-11-19T17:00:00.000Z', '2026-12-02T16:59:59.999Z']);
  });

  it('toDateInput dan parseDateInput memakai tanggal lokal dan saling berbalikan', () => {
    expect(toDateInput(subuh)).toBe('2026-12-04');
    const parsed = parseDateInput('2026-12-04');
    expect(parsed?.toISOString()).toBe('2026-12-03T17:00:00.000Z');
    expect(toDateInput(parsed!)).toBe('2026-12-04');
  });

  it('parseDateInput menolak teks kosong, format lain, dan tanggal yang tidak ada', () => {
    for (const text of ['', '04-12-2026', '2026-12-4', '2026-02-31', '2026-13-01', 'abc']) {
      expect(parseDateInput(text)).toBeNull();
    }
  });

  it('formatTanggalSaja menampilkan tanggal lokal tanpa jam', () => {
    expect(formatTanggalSaja(subuh)).toBe('4 Des 2026');
    expect(formatTanggalSaja('2026-12-03T22:30:00.000Z')).toBe('4 Des 2026');
  });

  it('formatTanggal menampilkan jam 24 jam dua digit dengan titik dua', () => {
    expect(formatTanggal('2026-12-04T02:35:00.000Z')).toBe('4 Des 2026, 09:35');
    expect(formatTanggal(subuh)).toBe('4 Des 2026, 05:30');
  });
});
