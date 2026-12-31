import Dexie, { type Table, type Transaction } from 'dexie';
import { roundQty } from '../lib/calculations';
import { normalizeStockCategory, usesRawReadyStock } from '../lib/stockCategories';
import type {
  Category,
  Expense,
  MenuItem,
  Order,
  OrderDraft,
  Shift,
  StaffPin,
  StockItem,
  StockMovement,
  Store,
  SyncQueueItem,
  TelegramOutboxItem,
} from '../types/models';

export interface PullCursor {
  timestamp: string; // Keep server precision, including microseconds.
  id: string;
}

async function enqueueInUpgrade(
  queueTable: Table<SyncQueueItem, number>,
  tableName: 'stock_items' | 'stock_movements',
  record: { id: string },
): Promise<void> {
  await queueTable.where('[table_name+record_id]').equals([tableName, record.id]).delete();
  await queueTable.add({
    table_name: tableName,
    record_id: record.id,
    payload: { ...record },
    created_at: new Date().toISOString(),
    retry_count: 0,
    last_error: null,
  });
}

const MOVED_TO_RAW_NOTE = 'Dipindahkan ke stok mentah';
const RESTORED_TO_READY_NOTE = 'Dikembalikan ke siap jual';

/**
 * Versi 11/12 pernah memindahkan stok siap jual ayam ke stok mentah saat upgrade.
 * Pulihkan jumlahnya untuk perangkat yang terlanjur terdampak, tetapi hanya jika pasangan
 * mutasi pemindahan itu adalah mutasi terakhir bahan tersebut (pengguna belum melakukan
 * penyesuaian/produksi lain sesudahnya).
 */
async function restoreChickenReadyFromRaw(tx: Transaction): Promise<void> {
  const stockTable = tx.table<StockItem, string>('stock_items');
  const movementTable = tx.table<StockMovement, string>('stock_movements');
  const queueTable = tx.table<SyncQueueItem, number>('sync_queue');

  const byStock = new Map<string, StockMovement[]>();
  for (const movement of await movementTable.toArray()) {
    const list = byStock.get(movement.stock_item_id) ?? [];
    list.push(movement);
    byStock.set(movement.stock_item_id, list);
  }

  for (const [stockItemId, movements] of byStock) {
    const latestTime = Math.max(...movements.map((movement) => new Date(movement.created_at).getTime()));
    const latest = movements.filter((movement) => new Date(movement.created_at).getTime() === latestTime);
    if (latest.length !== 2) continue;

    const readyOut = latest.find(
      (movement) =>
        movement.reason === 'adjustment' &&
        movement.note === MOVED_TO_RAW_NOTE &&
        movement.stock_field === 'ready' &&
        movement.delta_qty < 0,
    );
    const rawIn = latest.find(
      (movement) =>
        movement.reason === 'adjustment' &&
        movement.note === MOVED_TO_RAW_NOTE &&
        movement.stock_field === 'raw' &&
        movement.delta_qty > 0,
    );
    if (!readyOut || !rawIn) continue;
    const movedQty = roundQty(Math.abs(readyOut.delta_qty));
    if (movedQty <= 0 || Math.abs(roundQty(rawIn.delta_qty) - movedQty) > 1e-9) continue;

    const stock = await stockTable.get(stockItemId);
    if (!stock || stock.is_deleted === true || !usesRawReadyStock(stock)) continue;
    const rawQty = roundQty(stock.raw_qty ?? 0);
    if (rawQty + 1e-9 < movedQty) continue;

    const now = new Date().toISOString();
    const updated: StockItem = {
      ...stock,
      current_qty: roundQty(stock.current_qty + movedQty),
      raw_qty: roundQty(rawQty - movedQty),
      updated_at: now,
    };
    const readyBack: StockMovement = {
      id: crypto.randomUUID(),
      store_id: stock.store_id,
      stock_item_id: stock.id,
      delta_qty: movedQty,
      reason: 'adjustment',
      stock_field: 'ready',
      note: RESTORED_TO_READY_NOTE,
      created_at: now,
      updated_at: now,
    };
    const rawBack: StockMovement = {
      id: crypto.randomUUID(),
      store_id: stock.store_id,
      stock_item_id: stock.id,
      delta_qty: -movedQty,
      reason: 'adjustment',
      stock_field: 'raw',
      note: RESTORED_TO_READY_NOTE,
      created_at: now,
      updated_at: now,
    };
    await stockTable.put(updated);
    await enqueueInUpgrade(queueTable, 'stock_items', updated);
    await movementTable.bulkAdd([readyBack, rawBack]);
    await enqueueInUpgrade(queueTable, 'stock_movements', readyBack);
    await enqueueInUpgrade(queueTable, 'stock_movements', rawBack);
  }
}

/**
 * Hanya stok ayam yang memakai stok mentah dan siap jual. Gabungkan keduanya ke current_qty
 * untuk bahan lain (kemasan memang sudah memakai current_qty), lalu samakan kolom mutasinya.
 */
async function mergeNonChickenStockToReady(tx: Transaction): Promise<void> {
  const stockTable = tx.table<StockItem, string>('stock_items');
  const movementTable = tx.table<StockMovement, string>('stock_movements');
  const queueTable = tx.table<SyncQueueItem, number>('sync_queue');
  const stocks = await stockTable.toArray();
  const simpleIds = new Set<string>();

  for (const stock of stocks) {
    if (usesRawReadyStock(stock)) continue;
    simpleIds.add(stock.id);
    const rawQty = roundQty(stock.raw_qty ?? 0);
    if (rawQty <= 0) continue;
    const updated: StockItem = {
      ...stock,
      current_qty: roundQty(stock.current_qty + rawQty),
      raw_qty: 0,
      updated_at: new Date().toISOString(),
    };
    await stockTable.put(updated);
    await enqueueInUpgrade(queueTable, 'stock_items', updated);
  }

  const movements = await movementTable.toArray();
  for (const movement of movements) {
    if (!simpleIds.has(movement.stock_item_id) || movement.stock_field === 'ready') continue;
    const updated: StockMovement = {
      ...movement,
      stock_field: 'ready',
      updated_at: new Date().toISOString(),
    };
    await movementTable.put(updated);
    await enqueueInUpgrade(queueTable, 'stock_movements', updated);
  }
}

export class AppDatabase extends Dexie {
  declare stores: Table<Store, string>;
  declare staff_pins: Table<StaffPin, string>;
  declare categories: Table<Category, string>;
  declare menu_items: Table<MenuItem, string>;
  declare stock_items: Table<StockItem, string>;
  declare stock_movements: Table<StockMovement, string>;
  declare shifts: Table<Shift, string>;
  declare orders: Table<Order, string>;
  declare order_drafts: Table<OrderDraft, string>;
  declare expenses: Table<Expense, string>;
  declare sync_queue: Table<SyncQueueItem, number>;
  declare telegram_outbox: Table<TelegramOutboxItem, string>;
  declare pull_cursors: Table<PullCursor & { store_id: string; table_name: string }, [string, string]>;

  constructor() {
    super('dkriuk_kasir');
    // Field boolean (is_active, is_available) sengaja TIDAK diindeks:
    // IndexedDB tidak bisa mengindeks true/false. Saring dengan .filter().
    this.version(1).stores({
      stores: 'id, owner_user_id, updated_at',
      staff_pins: 'id, store_id, role, updated_at',
      categories: 'id, store_id, sort_order, updated_at',
      menu_items: 'id, store_id, category_id, updated_at',
      stock_items: 'id, store_id, updated_at',
      stock_movements: 'id, store_id, stock_item_id, created_at, updated_at',
      shifts: 'id, store_id, status, opened_at, updated_at',
      orders: 'id, store_id, shift_id, status, created_at, updated_at',
      expenses: 'id, store_id, shift_id, category, created_at, updated_at',
      sync_queue: '++id, table_name, record_id, [table_name+record_id], created_at',
    });
    this.version(2).stores({ pull_cursors: '[store_id+table_name], store_id' });
    this.version(3).stores({
      stores: 'id, owner_user_id, updated_at',
      staff_pins: 'id, store_id, role, updated_at',
      categories: 'id, store_id, sort_order, updated_at',
      menu_items: 'id, store_id, category_id, updated_at',
      stock_items: 'id, store_id, updated_at',
      stock_movements: 'id, store_id, stock_item_id, created_at, updated_at',
      shifts: 'id, store_id, status, opened_at, updated_at',
      orders: 'id, store_id, shift_id, status, created_at, updated_at',
      expenses: 'id, store_id, shift_id, category, created_at, updated_at',
      sync_queue: '++id, table_name, record_id, [table_name+record_id], created_at',
      pull_cursors: '[store_id+table_name], store_id',
    }).upgrade((tx) => tx.table('stock_items').toCollection().modify((stock: StockItem) => {
      // Data lama belum punya flag; kategori "Kemasan" adalah satu-satunya penanda yang tersedia.
      stock.is_packaging = normalizeStockCategory(stock.category_name)?.toLocaleLowerCase('id') === 'kemasan';
    }));
    this.version(4).stores({}).upgrade((tx) => tx.table('stock_items').toCollection().modify((stock: StockItem) => {
      // Data lama belum punya penanda hapus; semua stok yang tersimpan dianggap belum dihapus.
      stock.is_deleted = false;
    }));
    this.version(5).stores({ telegram_outbox: 'id, store_id, created_at' });
    this.version(6).stores({ order_drafts: 'id, store_id, updated_at' });
    this.version(7).stores({}).upgrade((tx) => tx.table('order_drafts').toCollection().modify((draft: OrderDraft) => {
      // Draft lama belum punya penanda hapus; semua draft yang tersimpan dianggap belum dihapus.
      if (draft.is_deleted === undefined) draft.is_deleted = false;
    }));
    this.version(8).stores({}).upgrade((tx) => tx.table('menu_items').toCollection().modify((menu: MenuItem) => {
      // Menu lama belum punya penanda hapus; semua menu yang tersimpan dianggap belum dihapus.
      if (menu.is_deleted === undefined) menu.is_deleted = false;
    }));
    this.version(9).stores({}).upgrade((tx) => tx.table('stock_items').toCollection().modify((stock: StockItem) => {
      // Stok lama dianggap bahan mentah tanpa resep produksi.
      stock.stock_type ??= 'raw';
      stock.production_inputs ??= [];
    }));
    this.version(10).stores({}).upgrade(async (tx) => {
      const stocks = await tx.table<StockItem, string>('stock_items').toArray();
      // Stok lama non-kemasan yang bukan 'finished' adalah stok mentah: pindahkan ke raw_qty.
      // Stok 'finished' lama dan kemasan sudah memakai current_qty sebagai stok siap jual/stok kemasan.
      const legacyReadyIds = new Set(
        stocks
          .filter((stock) => stock.stock_type === 'finished' || stock.is_packaging === true)
          .map((stock) => stock.id),
      );
      await tx.table('stock_items').toCollection().modify((stock: StockItem) => {
        if (stock.raw_qty == null) {
          if (stock.is_packaging === true || stock.stock_type === 'finished') {
            stock.raw_qty = 0;
          } else {
            stock.raw_qty = stock.current_qty;
            stock.current_qty = 0;
          }
        }
      });
      await tx.table('stock_movements').toCollection().modify((movement: StockMovement) => {
        if (movement.stock_field == null) {
          movement.stock_field = legacyReadyIds.has(movement.stock_item_id) ? 'ready' : 'raw';
        }
      });
    });
    // Versi 11 dan 12 dulu memindahkan stok siap jual ayam ke stok mentah. Itu dihentikan;
    // perangkat yang terlanjur terdampak dipulihkan oleh upgrade versi 14.
    this.version(11).stores({});
    this.version(12).stores({});
    this.version(13).stores({}).upgrade(mergeNonChickenStockToReady);
    this.version(14).stores({}).upgrade(restoreChickenReadyFromRaw);
  }
}

export const db = new AppDatabase();
