import { describe, expect, it } from 'vitest';
import { dataUrlByteSize, QRIS_MAX_FILE_BYTES, sniffImageType, validateQrisFile } from './image';

describe('validateQrisFile', () => {
  it('menolak image/svg+xml', () => {
    expect(validateQrisFile({ type: 'image/svg+xml', size: 1000 })).toBe('TIPE_TIDAK_DIDUKUNG');
  });

  it('menolak tipe lain dan file tanpa tipe', () => {
    for (const type of ['image/gif', 'application/pdf', 'text/html', '']) {
      expect(validateQrisFile({ type, size: 1000 })).toBe('TIPE_TIDAK_DIDUKUNG');
    }
  });

  it('menolak file di atas 5MB dan menerima tepat 5MB', () => {
    expect(validateQrisFile({ type: 'image/png', size: QRIS_MAX_FILE_BYTES + 1 })).toBe('FILE_TERLALU_BESAR');
    expect(validateQrisFile({ type: 'image/png', size: QRIS_MAX_FILE_BYTES })).toBeNull();
  });

  it('menerima image/png, image/jpeg, dan image/webp', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp']) {
      expect(validateQrisFile({ type, size: 200_000 })).toBeNull();
    }
  });
});

describe('sniffImageType', () => {
  const bytes = (...values: number[]) => new Uint8Array(values);
  const text = (value: string) => new TextEncoder().encode(value);

  it('mengenali JPEG, PNG, dan WEBP dari byte awalnya', () => {
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10))).toBe('image/jpeg');
    expect(sniffImageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0))).toBe('image/png');
    expect(sniffImageType(text('RIFF\u0010\u0000\u0000\u0000WEBPVP8 '))).toBe('image/webp');
  });

  it('SVG atau HTML yang menyamar (nama .png) tidak dikenali sebagai gambar', () => {
    expect(sniffImageType(text('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull();
    expect(sniffImageType(text('<?xml version="1.0"?><svg>'))).toBeNull();
    expect(sniffImageType(text('<html><script>'))).toBeNull();
  });

  it('file kosong, terpotong, atau RIFF yang bukan WEBP ditolak', () => {
    expect(sniffImageType(bytes())).toBeNull();
    expect(sniffImageType(bytes(0xff, 0xd8))).toBeNull();
    expect(sniffImageType(text('RIFF\u0010\u0000\u0000\u0000WAVEfmt '))).toBeNull();
  });
});

describe('dataUrlByteSize', () => {
  it('menghitung ukuran data biner dari DataURL base64', () => {
    expect(dataUrlByteSize('data:image/jpeg;base64,AAAA')).toBe(3);
    expect(dataUrlByteSize('data:image/jpeg;base64,AAA=')).toBe(2);
    expect(dataUrlByteSize('data:image/jpeg;base64,AA==')).toBe(1);
  });
});
