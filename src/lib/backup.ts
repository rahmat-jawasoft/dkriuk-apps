import { db } from '../db/dexie';
import type { StockItem, SyncQueueItem } from '../types/models';
import { roundQty } from './calculations';
import { localDateKey } from './format';
import { normalizeStockCategory, usesRawReadyStock } from './stockCategories';

/** Cadangan lama tidak punya is_packaging/is_deleted/raw_qty; normalisasi saat dipulihkan. */
function migrasiStokLama(row: BackupRecord): BackupRecord {
  const penandaKemasan = row.is_packaging !== undefined
    ? row.is_packaging
    : normalizeStockCategory(typeof row.category_name === 'string' ? row.category_name : null)?.toLocaleLowerCase('id') === 'kemasan';
  const splitStock = usesRawReadyStock({
    name: typeof row.name === 'string' ? row.name : '',
    category_name: typeof row.category_name === 'string' ? row.category_name : null,
    is_packaging: penandaKemasan === true,
  });
  let currentQty = typeof row.current_qty === 'number' ? row.current_qty : 0;
  let rawQty = typeof row.raw_qty === 'number' ? row.raw_qty : null;
  if (rawQty === null) {
    // Data lama: hanya ayam yang masuk stok mentah; bahan lain dan kemasan langsung siap jual.
    rawQty = splitStock ? currentQty : 0;
    if (splitStock) currentQty = 0;
  } else if (!splitStock && rawQty > 0) {
    // Cadangan dari masa semua bahan punya stok mentah: gabungkan kembali ke stok siap jual.
    currentQty = roundQty(currentQty + rawQty);
    rawQty = 0;
  }
  return {
    ...row,
    current_qty: currentQty,
    raw_qty: rawQty,
    is_packaging: penandaKemasan,
    is_deleted: row.is_deleted ?? false,
    stock_type: row.stock_type ?? 'raw',
    production_inputs: row.production_inputs ?? [],
  };
}

/** Mutasi lama belum punya stock_field; bahan non-ayam selalu memakai kolom siap jual. */
function migrasiMutasiLama(row: BackupRecord, stockById: ReadonlyMap<string, BackupRecord>): BackupRecord {
  const stock = stockById.get(String(row.stock_item_id));
  if (stock && !usesRawReadyStock(stock as unknown as Pick<StockItem, 'name' | 'category_name' | 'is_packaging'>)) {
    return { ...row, stock_field: 'ready' };
  }
  if (row.stock_field === 'raw' || row.stock_field === 'ready') return row;
  const legacyReady = stock?.is_packaging === true || stock?.stock_type === 'finished';
  return { ...row, stock_field: legacyReady ? 'ready' : 'raw' };
}

/** Cadangan lama tidak punya penanda hapus menu; menu lama dianggap belum dihapus. */
function migrasiMenuLama(row: BackupRecord): BackupRecord {
  return { ...row, is_deleted: row.is_deleted ?? false };
}

export const BACKUP_VERSION = 1;

/** Ke-9 tabel bisnis yang ikut dicadangkan. sync_queue tidak ikut; antreannya dibuat ulang saat dipulihkan. */
export const BACKUP_TABLES = [
  'stores',
  'staff_pins',
  'categories',
  'menu_items',
  'stock_items',
  'stock_movements',
  'shifts',
  'orders',
  'expenses',
] as const;

export type BackupTableName = (typeof BACKUP_TABLES)[number];
type BackupRecord = { id: string } & Record<string, unknown>;

export interface BackupFile {
  version: typeof BACKUP_VERSION;
  exported_at: string;
  tables: Record<BackupTableName, BackupRecord[]>;
}

export type BackupErrorCode = 'FILE_TIDAK_DIKENALI' | 'VERSI_TIDAK_DIDUKUNG' | 'ISI_TIDAK_LENGKAP' | 'BUKAN_MODE_LOKAL';

export class BackupError extends Error {
  readonly code: BackupErrorCode;

  constructor(code: BackupErrorCode) {
    super(code);
    this.name = 'BackupError';
    this.code = code;
  }
}

export const BACKUP_ERROR_MESSAGES: Record<BackupErrorCode, string> = {
  FILE_TIDAK_DIKENALI: 'File ini bukan file cadangan Kiosku.',
  VERSI_TIDAK_DIDUKUNG: 'File cadangan ini dibuat oleh versi aplikasi yang lebih baru.',
  ISI_TIDAK_LENGKAP: 'Isi file cadangan tidak lengkap atau rusak.',
  BUKAN_MODE_LOKAL: 'Toko ini sudah terhubung ke cloud, jadi datanya dipulihkan dari cloud, bukan dari file.',
};

/** Nama file cadangan memakai tanggal LOKAL, mis. cadangan-kiosku-261204.json. */
export function backupFileName(now: Date): string {
  return `cadangan-kiosku-${localDateKey(now)}.json`;
}

/** Mengambil seluruh isi ke-9 tabel bisnis sebagai satu objek cadangan (belum diunduh). */
export async function exportBackup(): Promise<BackupFile> {
  const tables = {} as Record<BackupTableName, BackupRecord[]>;
  await db.transaction('r', BACKUP_TABLES.map((name) => db.table(name)), async () => {
    for (const name of BACKUP_TABLES) {
      tables[name] = await db.table<BackupRecord, string>(name).toArray();
    }
  });
  return { version: BACKUP_VERSION, exported_at: new Date().toISOString(), tables };
}

/** Mengunduh objek cadangan sebagai file JSON lewat browser. */
export function downloadBackup(backup: BackupFile, now = new Date()): void {
  const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = backupFileName(now);
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function isRecordWithId(value: unknown): value is BackupRecord {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { id?: unknown }).id === 'string' &&
    (value as { id: string }).id !== ''
  );
}

/** Memeriksa isi teks file cadangan. Melempar BackupError jika bukan cadangan versi 1 yang lengkap. */
export function parseBackup(text: string): BackupFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new BackupError('FILE_TIDAK_DIKENALI');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new BackupError('FILE_TIDAK_DIKENALI');

  const { version, exported_at: exportedAt, tables } = parsed as Record<string, unknown>;
  if (typeof version !== 'number') throw new BackupError('FILE_TIDAK_DIKENALI');
  if (version !== BACKUP_VERSION) throw new BackupError('VERSI_TIDAK_DIDUKUNG');
  if (typeof tables !== 'object' || tables === null || Array.isArray(tables)) throw new BackupError('ISI_TIDAK_LENGKAP');

  const source = tables as Record<string, unknown>;
  const checked = {} as Record<BackupTableName, BackupRecord[]>;
  for (const name of BACKUP_TABLES) {
    const rows = source[name];
    if (!Array.isArray(rows) || !rows.every(isRecordWithId)) throw new BackupError('ISI_TIDAK_LENGKAP');
    if (new Set(rows.map((row) => row.id)).size !== rows.length) throw new BackupError('ISI_TIDAK_LENGKAP');
    checked[name] = rows;
  }

  // Satu file cadangan = satu toko, dan semua record harus milik toko itu.
  if (checked.stores.length !== 1) throw new BackupError('ISI_TIDAK_LENGKAP');
  const storeId = checked.stores[0].id;
  for (const name of BACKUP_TABLES) {
    if (name === 'stores') continue;
    if (checked[name].some((row) => row.store_id !== storeId)) throw new BackupError('ISI_TIDAK_LENGKAP');
  }

  return {
    version: BACKUP_VERSION,
    exported_at: typeof exportedAt === 'string' ? exportedAt : '',
    tables: checked,
  };
}

/**
 * Mengganti SELURUH data di perangkat ini dengan isi cadangan, dalam satu transaksi:
 * kosongkan 9 tabel + sync_queue, isi dari cadangan, lalu antrekan semua record (1 baris per record).
 * Hanya boleh di Mode Lokal; toko yang sudah terhubung ke cloud dipulihkan dari cloud.
 */
export async function restoreBackup(backup: BackupFile): Promise<void> {
  const tables = [...BACKUP_TABLES.map((name) => db.table(name)), db.sync_queue, db.pull_cursors, db.telegram_outbox, db.order_drafts];
  await db.transaction('rw', tables, async () => {
    const currentStores = await db.stores.toArray();
    if (currentStores.some((store) => store.owner_user_id !== 'local')) throw new BackupError('BUKAN_MODE_LOKAL');

    for (const table of tables) await table.clear();

    const now = new Date().toISOString();
    const queue: SyncQueueItem[] = [];
    const normalizedStockItems = backup.tables.stock_items.map(migrasiStokLama);
    const stockById = new Map(normalizedStockItems.map((row) => [row.id, row]));
    for (const name of BACKUP_TABLES) {
      const rows = name === 'stock_items'
        ? normalizedStockItems
        : name === 'menu_items'
          ? backup.tables[name].map(migrasiMenuLama)
          : name === 'stock_movements'
            ? backup.tables[name].map((row) => migrasiMutasiLama(row, stockById))
            : backup.tables[name];
      await db.table<BackupRecord, string>(name).bulkPut(rows);
      for (const row of rows) {
        queue.push({ table_name: name, record_id: row.id, payload: { ...row }, created_at: now, retry_count: 0, last_error: null });
      }
    }
    await db.sync_queue.bulkAdd(queue);
  });
}

/** Membaca file cadangan pilihan pengguna, memeriksanya, lalu memulihkannya. Konfirmasi ke pengguna dilakukan pemanggil. */
export async function importBackup(file: Blob): Promise<BackupFile> {
  const backup = parseBackup(await file.text());
  await restoreBackup(backup);
  return backup;
}
