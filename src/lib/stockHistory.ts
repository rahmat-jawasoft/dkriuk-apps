import type { StockMovement, StockQtyField } from '../types/models';
import type { DateRange } from './format';

export type StockMovementReason = StockMovement['reason'];

/** Rentang tanggal riwayat stok; 'all' menampilkan seluruh riwayat. */
export type StockHistoryRange = DateRange | 'all';

/** Nama alasan mutasi stok yang tampil di riwayat. */
export const STOCK_MOVEMENT_LABELS: Record<StockMovementReason, string> = {
  sale: 'Terjual',
  void_restore: 'Stok dikembalikan',
  restock: 'Restock',
  adjustment: 'Penyesuaian Stok',
  production: 'Siap Jual',
};

/** Label baris riwayat; mutasi 'production' adalah perpindahan stok mentah menjadi siap jual. */
export function stockMovementLabel(movement: Pick<StockMovement, 'reason' | 'delta_qty'>): string {
  if (movement.reason === 'production') {
    return movement.delta_qty > 0 ? 'Ditandai siap jual' : 'Dipakai untuk siap jual';
  }
  return STOCK_MOVEMENT_LABELS[movement.reason];
}

/** Keterangan tambahan mutasi: nomor pesanan untuk penjualan/void, atau catatan manual. */
export function stockMovementNoteText(movement: Pick<StockMovement, 'reason' | 'note'>): string {
  const note = movement.note.trim();
  if (note === '') return '';
  if (movement.reason === 'sale' || movement.reason === 'void_restore') return `Pesanan ${note}`;
  return note;
}

function compareOldestFirst(a: StockMovement, b: StockMovement): number {
  return a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
}

export interface StockHistoryEntry {
  movement: StockMovement;
  /** Perkiraan sisa stok setelah mutasi ini, dihitung mundur dari stok sekarang. */
  balanceAfter: number;
  /** Jumlah yang berubah: stok mentah atau stok siap jual. */
  field: StockQtyField;
}

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function movementField(movement: Pick<StockMovement, 'stock_field'>): StockQtyField {
  return movement.stock_field === 'ready' ? 'ready' : 'raw';
}

/**
 * Menyusun riwayat mutasi suatu bahan dari yang terbaru, lengkap dengan sisa stok setelah tiap mutasi.
 * Stok mentah (`rawQty`) dan stok siap jual (`currentQty`) dihitung terpisah. Saldo awal dihitung dari
 * stok sekarang dikurangi jumlah delta pada kolomnya, jadi data lama tanpa catatan stok awal tetap benar.
 * Sisa stok selalu dihitung dari seluruh mutasi, lalu daftar disaring sesuai rentang tanggal yang diminta.
 */
export function buildStockHistory(
  movements: readonly StockMovement[],
  currentQty: number,
  rawQty = 0,
  range: StockHistoryRange = 'all',
): StockHistoryEntry[] {
  const oldestFirst = [...movements].sort(compareOldestFirst);
  const totalReadyDelta = oldestFirst
    .filter((movement) => movementField(movement) === 'ready')
    .reduce((sum, movement) => sum + movement.delta_qty, 0);
  const totalRawDelta = oldestFirst
    .filter((movement) => movementField(movement) === 'raw')
    .reduce((sum, movement) => sum + movement.delta_qty, 0);
  let readyBalance = roundQty(currentQty - totalReadyDelta);
  let rawBalance = roundQty(rawQty - totalRawDelta);
  const entries = oldestFirst.map((movement) => {
    const field = movementField(movement);
    if (field === 'ready') readyBalance = roundQty(readyBalance + movement.delta_qty);
    else rawBalance = roundQty(rawBalance + movement.delta_qty);
    return { movement, balanceAfter: field === 'ready' ? readyBalance : rawBalance, field };
  });
  const newestFirst = entries.reverse();
  if (range === 'all') return newestFirst;
  const start = range.start.getTime();
  const end = range.end.getTime();
  return newestFirst.filter(({ movement }) => {
    const time = new Date(movement.created_at).getTime();
    return time >= start && time <= end;
  });
}
