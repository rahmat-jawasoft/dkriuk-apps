import { DEFAULT_CASHIER_PIN, DEFAULT_OWNER_PIN, hashPin } from '../lib/crypto';
import type { Category, MenuItem, MenuVariantOption, StaffPin, StockItem, Store } from '../types/models';
import { enqueueSync } from './actions';
import { db } from './dexie';

export { DEFAULT_CASHIER_PIN, DEFAULT_OWNER_PIN };
export const LOCAL_OWNER_USER_ID = 'local';

interface SeedRecords {
  staffPins: StaffPin[];
  categories: Category[];
  stockItems: StockItem[];
  menuItems: MenuItem[];
}

const POTONGAN_AYAM: MenuVariantOption[] = [
  { name: 'Dada', price_delta: 2000, hpp_delta: 1000 },
  { name: 'Paha Atas', price_delta: 1000, hpp_delta: 500 },
  { name: 'Paha Bawah', price_delta: 0, hpp_delta: 0 },
  { name: 'Sayap', price_delta: 0, hpp_delta: 0 },
];

const PILIHAN_SAMBAL = ['Original', 'Sambal Bawang', 'Sambal Ijo', 'Pedas Gila'];

/**
 * Menyiapkan data contoh di memori. Hash PIN dihitung DI SINI, sebelum transaksi Dexie dibuka,
 * karena menunggu Web Crypto di dalam transaksi IndexedDB membuat transaksinya tertutup.
 */
async function buildSeedRecords(storeId: string): Promise<SeedRecords> {
  const now = new Date().toISOString();
  const [ownerHash, cashierHash] = await Promise.all([
    hashPin(DEFAULT_OWNER_PIN),
    hashPin(DEFAULT_CASHIER_PIN),
  ]);

  const staffPins: StaffPin[] = [
    {
      id: crypto.randomUUID(),
      store_id: storeId,
      name: 'Pemilik',
      role: 'owner',
      pin_hash: ownerHash,
      must_change_pin: true,
      is_active: true,
      updated_at: now,
    },
    {
      id: crypto.randomUUID(),
      store_id: storeId,
      name: 'Kasir',
      role: 'cashier',
      pin_hash: cashierHash,
      must_change_pin: true,
      is_active: true,
      updated_at: now,
    },
  ];

  const [ayamSatuan, paketNasi, minuman, tambahan]: Category[] = [
    'Ayam Satuan',
    'Paket Nasi',
    'Minuman',
    'Tambahan',
  ].map((name, index) => ({
    id: crypto.randomUUID(),
    store_id: storeId,
    name,
    sort_order: index + 1,
    is_active: true,
    updated_at: now,
  }));

  const potonganAyam: StockItem = {
    id: crypto.randomUUID(),
    store_id: storeId,
    name: 'Potongan Ayam',
    category_name: 'Bahan Baku',
    unit: 'potong',
    current_qty: 20,
    raw_qty: 30,
    min_alert_qty: 10,
    stock_type: 'raw',
    production_inputs: [],
    is_active: true,
    is_deleted: false,
    updated_at: now,
  };
  const boxNasi: StockItem = {
    id: crypto.randomUUID(),
    store_id: storeId,
    name: 'Box Nasi',
    category_name: 'Kemasan',
    is_packaging: true,
    unit: 'pcs',
    current_qty: 50,
    raw_qty: 0,
    min_alert_qty: 10,
    stock_type: 'raw',
    production_inputs: [],
    is_active: true,
    is_deleted: false,
    updated_at: now,
  };

  const pakaiAyam = [{ stock_item_id: potonganAyam.id, qty: 1 }];
  const pakaiAyamDanBox = [
    { stock_item_id: potonganAyam.id, qty: 1 },
    { stock_item_id: boxNasi.id, qty: 1 },
  ];

  const menu = (
    fields: Pick<MenuItem, 'category_id' | 'name' | 'price_direct' | 'price_ojol' | 'hpp'> &
      Partial<Pick<MenuItem, 'variants' | 'sambal_options' | 'stock_links'>>,
  ): MenuItem => ({
    id: crypto.randomUUID(),
    store_id: storeId,
    variants: [],
    sambal_options: [],
    stock_links: [],
    is_available: true,
    is_deleted: false,
    updated_at: now,
    ...fields,
  });

  const menuItems: MenuItem[] = [
    menu({
      category_id: ayamSatuan.id,
      name: 'Ayam Goreng Krispi',
      price_direct: 10000,
      price_ojol: 12500,
      hpp: 6000,
      variants: POTONGAN_AYAM,
      sambal_options: PILIHAN_SAMBAL,
      stock_links: pakaiAyam,
    }),
    menu({
      category_id: ayamSatuan.id,
      name: 'Ayam Geprek',
      price_direct: 12000,
      price_ojol: 15000,
      hpp: 7000,
      sambal_options: PILIHAN_SAMBAL,
      stock_links: pakaiAyam,
    }),
    menu({
      category_id: paketNasi.id,
      name: 'Paket Nasi Ayam Krispi',
      price_direct: 15000,
      price_ojol: 19000,
      hpp: 9000,
      variants: POTONGAN_AYAM,
      sambal_options: PILIHAN_SAMBAL,
      stock_links: pakaiAyamDanBox,
    }),
    menu({
      category_id: paketNasi.id,
      name: 'Paket Nasi Ayam Geprek',
      price_direct: 17000,
      price_ojol: 21000,
      hpp: 10000,
      sambal_options: PILIHAN_SAMBAL,
      stock_links: pakaiAyamDanBox,
    }),
    menu({
      category_id: minuman.id,
      name: 'Es Teh Manis',
      price_direct: 4000,
      price_ojol: 5000,
      hpp: 1500,
    }),
    menu({
      category_id: tambahan.id,
      name: 'Nasi Putih',
      price_direct: 4000,
      price_ojol: 5000,
      hpp: 2000,
    }),
  ];

  return {
    staffPins,
    categories: [ayamSatuan, paketNasi, minuman, tambahan],
    stockItems: [potonganAyam, boxNasi],
    menuItems,
  };
}

/** Harus dipanggil di dalam transaksi 'rw' yang menyertakan semua tabel dari seedTables(). */
async function writeSeedRecords(records: SeedRecords): Promise<void> {
  await db.staff_pins.bulkPut(records.staffPins);
  await db.categories.bulkPut(records.categories);
  await db.stock_items.bulkPut(records.stockItems);
  await db.menu_items.bulkPut(records.menuItems);

  for (const record of records.staffPins) await enqueueSync('staff_pins', record);
  for (const record of records.categories) await enqueueSync('categories', record);
  for (const record of records.stockItems) await enqueueSync('stock_items', record);
  for (const record of records.menuItems) await enqueueSync('menu_items', record);
}

const seedTables = () => [db.staff_pins, db.categories, db.stock_items, db.menu_items, db.sync_queue];

/**
 * Mengisi data contoh warung (menu ayam goreng) untuk satu toko:
 * 2 PIN bawaan (Owner 1234, Kasir 0000), 4 kategori, 6 menu, 2 stok.
 * HANYA dipanggil saat toko baru dibuat (Mode Lokal atau daftar akun baru),
 * tidak pernah otomatis saat aplikasi dibuka.
 */
export async function seedStoreData(storeId: string): Promise<void> {
  const records = await buildSeedRecords(storeId);
  await db.transaction('rw', seedTables(), () => writeSeedRecords(records));
}

/**
 * Membuat toko baru (id acak) milik `ownerUserId` beserta data contohnya dalam satu transaksi.
 * Jika di perangkat ini sudah ada toko, toko itu dikembalikan apa adanya sehingga data contoh tidak pernah dobel.
 */
async function createStore(ownerUserId: string, name: string): Promise<Store> {
  const existing = await db.stores.toCollection().first();
  if (existing) return existing;

  const store: Store = {
    id: crypto.randomUUID(),
    owner_user_id: ownerUserId,
    name,
    address: '',
    phone: '',
    qris_image_data: null,
    ojol_commission_percent: { gofood: 0, grabfood: 0, shopeefood: 0 },
    updated_at: new Date().toISOString(),
  };
  const records = await buildSeedRecords(store.id);

  return db.transaction('rw', [db.stores, ...seedTables()], async () => {
    const alreadyCreated = await db.stores.toCollection().first();
    if (alreadyCreated) return alreadyCreated;

    await db.stores.put(store);
    await enqueueSync('stores', store);
    await writeSeedRecords(records);
    return store;
  });
}

export const DEFAULT_STORE_NAME = 'Toko Contoh Kiosku';

/** Mode Lokal: toko baru dengan owner_user_id = 'local'. Datanya hanya ada di perangkat ini. */
export function createLocalStore(name = DEFAULT_STORE_NAME): Promise<Store> {
  return createStore(LOCAL_OWNER_USER_ID, name);
}

/**
 * Daftar akun baru di perangkat kosong: toko baru milik akun cloud `ownerUserId` (auth.uid()).
 * Seluruh data contohnya sudah masuk antrean sync dan terkirim saat push pertama.
 */
export function createCloudStore(ownerUserId: string, name = DEFAULT_STORE_NAME): Promise<Store> {
  return createStore(ownerUserId, name);
}
