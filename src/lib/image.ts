/** Hanya foto biasa yang diizinkan. SVG ditolak karena bisa membawa skrip (XSS). */
export const QRIS_ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const QRIS_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const QRIS_MAX_WIDTH = 400;
export const QRIS_MAX_OUTPUT_BYTES = 100 * 1024;

const JPEG_QUALITIES = [0.7, 0.6, 0.5, 0.4];

export type QrisImageErrorCode = 'TIPE_TIDAK_DIDUKUNG' | 'FILE_TERLALU_BESAR' | 'GAMBAR_RUSAK' | 'HASIL_TERLALU_BESAR';

export class QrisImageError extends Error {
  readonly code: QrisImageErrorCode;

  constructor(code: QrisImageErrorCode) {
    super(code);
    this.name = 'QrisImageError';
    this.code = code;
  }
}

export const QRIS_ERROR_MESSAGES: Record<QrisImageErrorCode, string> = {
  TIPE_TIDAK_DIDUKUNG: 'File ditolak. Pakai foto JPG, PNG, atau WEBP.',
  FILE_TERLALU_BESAR: 'File terlalu besar. Maksimal 5 MB.',
  GAMBAR_RUSAK: 'Gambar tidak bisa dibaca. Coba foto lain.',
  HASIL_TERLALU_BESAR: 'Gambar terlalu rumit untuk dikecilkan. Coba potong fotonya hanya bagian kode QR.',
};

/** Cek tipe (hanya JPEG/PNG/WEBP) dan ukuran (maks 5 MB) sebelum file dibaca. null = boleh dipakai. */
export function validateQrisFile(file: { type: string; size: number }): QrisImageErrorCode | null {
  if (!(QRIS_ALLOWED_TYPES as readonly string[]).includes(file.type)) return 'TIPE_TIDAK_DIDUKUNG';
  if (file.size > QRIS_MAX_FILE_BYTES) return 'FILE_TERLALU_BESAR';
  return null;
}

/**
 * Mengenali jenis gambar dari byte awalnya, bukan dari nama atau tipe yang diklaim file.
 * File SVG yang diganti namanya menjadi .png tetap terdeteksi bukan PNG.
 */
export function sniffImageType(bytes: Uint8Array): (typeof QRIS_ALLOWED_TYPES)[number] | null {
  const startsWith = (signature: number[], offset = 0) =>
    bytes.length >= offset + signature.length && signature.every((byte, index) => bytes[offset + index] === byte);

  if (startsWith([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  // "RIFF" .... "WEBP"
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  return null;
}

/** Ukuran data biner di balik sebuah DataURL base64. */
export function dataUrlByteSize(dataUrl: string): number {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

/**
 * Mengecilkan gambar QRIS menjadi DataURL JPEG (lebar maks 400px, kualitas 0,7, di bawah 100KB)
 * supaya bisa disimpan di database lokal dan tampil saat offline.
 * Gambar selalu digambar ulang di canvas, jadi hasilnya pasti JPEG biasa apa pun isi file aslinya.
 */
export async function compressQrisImage(file: File): Promise<string> {
  const invalid = validateQrisFile(file);
  if (invalid) throw new QrisImageError(invalid);

  const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (sniffImageType(header) === null) throw new QrisImageError('TIPE_TIDAK_DIDUKUNG');

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new QrisImageError('GAMBAR_RUSAK');
  }

  try {
    const scale = Math.min(1, QRIS_MAX_WIDTH / bitmap.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new QrisImageError('GAMBAR_RUSAK');

    // Latar putih: bagian transparan PNG akan menjadi hitam di JPEG kalau tidak diisi dulu.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    for (const quality of JPEG_QUALITIES) {
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      if (dataUrlByteSize(dataUrl) < QRIS_MAX_OUTPUT_BYTES) return dataUrl;
    }
    throw new QrisImageError('HASIL_TERLALU_BESAR');
  } finally {
    bitmap.close();
  }
}
