import type { StockMovement } from '../types/models';

export type StockMovementReason = StockMovement['reason'];

/** Nama alasan mutasi stok yang tampil di riwayat. */
export const STOCK_MOVEMENT_LABELS: Record<StockMovementReason, string> = {
  sale: 'Terjual',
  void_restore: 'Stok dikembalikan',
  restock: 'Restock',
  adjustment: 'Penyesuaian Stok',
  production: 'Produksi',
};

/** Label baris riwayat; mutasi produksi dibedakan antara hasil dan bahan yang dipakai. */
export function stockMovementLabel(movement: Pick<StockMovement, 'reason' | 'delta_qty'>): string {
  if (movement.reason === 'production') {
    return movement.delta_qty > 0 ? 'Hasil produksi' : 'Dipakai produksi';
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
}

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Menyusun riwayat mutasi suatu bahan dari yang terbaru, lengkap dengan sisa stok setelah tiap mutasi.
 * Saldo awal dihitung dari `currentQty - jumlah semua delta`, jadi data lama yang belum punya
 * catatan stok awal tetap menampilkan sisa stok yang benar.
 */
export function buildStockHistory(movements: readonly StockMovement[], currentQty: number): StockHistoryEntry[] {
  const oldestFirst = [...movements].sort(compareOldestFirst);
  const totalDelta = oldestFirst.reduce((sum, movement) => sum + movement.delta_qty, 0);
  let balance = roundQty(currentQty - totalDelta);
  const entries = oldestFirst.map((movement) => {
    balance = roundQty(balance + movement.delta_qty);
    return { movement, balanceAfter: balance };
  });
  return entries.reverse();
}
