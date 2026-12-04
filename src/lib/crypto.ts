/** PIN bawaan data contoh. Diketahui semua orang, jadi tidak boleh dipakai sebagai PIN baru. */
export const DEFAULT_OWNER_PIN = '1234';
export const DEFAULT_CASHIER_PIN = '0000';

const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const HASH_BITS = 256;
const HASH_PREFIX = 'pbkdf2';

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function derive(pin: string, salt: BufferSource): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS },
    keyMaterial,
    HASH_BITS,
  );
  return new Uint8Array(bits);
}

/** PIN harus 4 sampai 6 digit angka. */
export function isValidPinFormat(pin: string): boolean {
  return /^\d{4,6}$/.test(pin);
}

/** Hasil: "pbkdf2$<saltHex>$<hashHex>" (PBKDF2-SHA256, 100.000 iterasi, salt acak). */
export async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(pin, salt);
  return `${HASH_PREFIX}$${toHex(salt)}$${toHex(hash)}`;
}

export async function verifyPin(pin: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== HASH_PREFIX) return false;
  const [, saltHex, hashHex] = parts;
  if (!/^[0-9a-f]+$/.test(saltHex) || !/^[0-9a-f]+$/.test(hashHex)) return false;
  if (saltHex.length % 2 !== 0 || hashHex.length % 2 !== 0) return false;

  const expected = fromHex(hashHex);
  const actual = await derive(pin, fromHex(saltHex));
  if (actual.length !== expected.length) return false;

  // Bandingkan semua byte agar lama proses tidak membocorkan posisi byte yang salah.
  let diff = 0;
  for (let i = 0; i < actual.length; i += 1) {
    diff |= actual[i] ^ expected[i];
  }
  return diff === 0;
}

// ---- Pengaman tebak-tebakan PIN ----

/** Salah PIN sebanyak ini berturut-turut mengunci keypad. */
export const PIN_MAX_ATTEMPTS = 5;
/** Lama keypad terkunci. */
export const PIN_LOCK_MS = 30_000;

export interface PinLockState {
  /** Jumlah salah berturut-turut sejak terakhir benar atau terakhir terkunci. */
  failures: number;
  /** Waktu (epoch ms) keypad boleh dipakai lagi. 0 = tidak terkunci. */
  lockedUntil: number;
}

export const EMPTY_PIN_LOCK: PinLockState = { failures: 0, lockedUntil: 0 };

/**
 * Sisa waktu terkunci dalam milidetik (0 = tidak terkunci). Dibatasi maksimal PIN_LOCK_MS,
 * supaya jam perangkat yang dimundurkan tidak membuat keypad terkunci berjam-jam.
 */
export function getPinLockRemainingMs(state: PinLockState, now: number): number {
  return Math.min(PIN_LOCK_MS, Math.max(0, state.lockedUntil - now));
}

/** Keadaan baru setelah satu kali salah PIN. Salah ke-5 berturut-turut mengunci selama PIN_LOCK_MS. */
export function registerPinFailure(state: PinLockState, now: number): PinLockState {
  const failures = state.failures + 1;
  if (failures >= PIN_MAX_ATTEMPTS) return { failures: 0, lockedUntil: now + PIN_LOCK_MS };
  return { failures, lockedUntil: 0 };
}

/** Membaca keadaan yang disimpan di localStorage. Isi yang rusak dianggap belum pernah salah. */
export function parsePinLockState(raw: string | null): PinLockState {
  if (!raw) return EMPTY_PIN_LOCK;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return EMPTY_PIN_LOCK;
    const { failures, lockedUntil } = parsed as Record<string, unknown>;
    if (
      typeof failures !== 'number' ||
      typeof lockedUntil !== 'number' ||
      !Number.isInteger(failures) ||
      failures < 0 ||
      failures >= PIN_MAX_ATTEMPTS ||
      !Number.isFinite(lockedUntil) ||
      lockedUntil < 0
    ) {
      return EMPTY_PIN_LOCK;
    }
    return { failures, lockedUntil };
  } catch {
    return EMPTY_PIN_LOCK;
  }
}
