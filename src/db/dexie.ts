import Dexie, { type Table } from 'dexie';
import { normalizeStockCategory } from '../lib/stockCategories';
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
  }
}

export const db = new AppDatabase();
