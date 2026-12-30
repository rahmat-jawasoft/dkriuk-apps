export type StaffRole = 'owner' | 'cashier';
export type OrderChannel = 'dine_in' | 'takeaway' | 'gofood' | 'grabfood' | 'shopeefood';
export type OjolChannel = 'gofood' | 'grabfood' | 'shopeefood';
export type PaymentMethod = 'cash' | 'qris' | 'ojol';
export type OrderStatus = 'completed' | 'voided';
export type ExpenseCategory = 'bahan_baku' | 'operasional' | 'gaji' | 'lainnya';
export type ShiftStatus = 'open' | 'closed';
export type StockType = 'raw' | 'finished';
/** Kolom jumlah stok yang berubah pada satu mutasi: stok mentah atau siap jual. */
export type StockQtyField = 'raw' | 'ready';

export interface Store {
  id: string;                     // crypto.randomUUID() saat toko dibuat (BUKAN UUID tetap)
  owner_user_id: string;          // 'local' selama Mode Lokal; diisi auth.uid() setelah terhubung ke Supabase
  name: string;
  address: string;
  phone: string;
  qris_image_data: string | null; // Base64 DataURL terkompres (max 400px) agar tampil offline
  ojol_commission_percent: Record<OjolChannel, number>; // Persen bulat 0-100 per aplikasi ojol. Default { gofood: 0, grabfood: 0, shopeefood: 0 }
  /** Bahan stok yang berkurang tiap pembeli minta "Saus Lebih". Tidak ada pada toko lama / belum diatur. */
  extra_sauce_stock?: MenuStockLink | null;
  /** Chat ID Telegram pribadi pemilik untuk laporan otomatis. Tidak ada pada toko lama / belum diatur. */
  telegram_chat_id?: string | null;
  /** Aktifkan laporan otomatis pembayaran & pembatalan ke Telegram. Tidak ada pada toko lama / belum diatur. */
  telegram_enabled?: boolean;
  updated_at: string;             // ISO 8601
}

export interface StaffPin {
  id: string;
  store_id: string;
  name: string;
  role: StaffRole;
  pin_hash: string;               // Format "pbkdf2$<saltHex>$<hashHex>" (100.000 iterasi SHA-256)
  must_change_pin: boolean;       // true pada PIN seed bawaan agar user wajib mengganti
  is_active: boolean;
  updated_at: string;
}

export interface Category {
  id: string;
  store_id: string;
  name: string;                   // Contoh: "Ayam Satuan", "Paket Nasi", "Minuman", "Tambahan"
  sort_order: number;
  is_active: boolean;
  updated_at: string;
}

export interface MenuVariantOption {
  name: string;                   // Contoh: "Dada", "Paha Atas", "Paha Bawah", "Sayap"
  price_delta: number;            // Penambahan harga (bisa 0 atau positif/negatif)
  hpp_delta: number;              // Penambahan HPP (bisa 0)
}

export interface MenuStockLink {
  stock_item_id: string;          // Relasi ke StockItem
  qty: number;                    // Jumlah stok berkurang per 1 porsi terjual (boleh pecahan, mis. 0.1 kg)
}

export interface MenuItem {
  id: string;
  store_id: string;
  category_id: string;
  name: string;
  price_direct: number;           // Harga untuk dine_in & takeaway
  price_ojol: number;             // Harga untuk gofood, grabfood, shopeefood
  hpp: number;                    // Modal dasar per 1 porsi
  variants: MenuVariantOption[];  // Kosong [] jika tidak punya varian potongan
  sambal_options: string[];       // Contoh: ["Original", "Sambal Bawang", "Sambal Ijo", "Pedas Gila"]
  stock_links: MenuStockLink[];   // Kosong [] jika tidak lacak stok. Paket Nasi = [{Potongan Ayam, 1}, {Box Nasi, 1}]
  is_available: boolean;
  /** Penanda hapus sementara: baris tetap ada untuk riwayat, draft, dan sinkronisasi. Data lama tidak punya field ini. */
  is_deleted?: boolean;
  updated_at: string;
}

export interface StockItem {
  id: string;
  store_id: string;
  name: string;                   // Contoh: "Ayam Potong Segar", "Tepung Bumbu (kg)", "Box Nasi"
  category_name?: string | null;  // Tidak ada pada stok/cadangan lama; terpisah dari kategori menu.
  is_packaging?: boolean;         // Kemasan/plastik: dipilih kasir saat checkout, bukan dipotong otomatis per porsi. Tidak ada pada data lama.
  unit: string;                   // "potong" | "ekor" | "kg" | "gram" | "pcs"
  /** Stok siap jual yang dipakai Kasir (untuk kemasan: stok kemasan). Boleh pecahan (mis. 2.5 kg). */
  current_qty: number;
  /** Stok mentah yang belum ditandai siap jual. Tidak ada pada data lama; dianggap 0. */
  raw_qty?: number;
  min_alert_qty: number;          // Tampilkan badge kuning/merah jika current_qty <= min_alert_qty
  /** Data lama jenis bahan; tidak dipakai lagi di UI. Tidak ada pada data lama; dianggap 'raw'. */
  stock_type?: StockType;
  /** Data lama resep produksi; tidak dipakai lagi di UI. Tidak ada pada data lama. */
  production_inputs?: MenuStockLink[];
  is_active: boolean;
  /** Penanda hapus sementara: baris tetap ada untuk riwayat, void, dan sinkronisasi. Data lama tidak punya field ini. */
  is_deleted?: boolean;
  updated_at: string;
}

export interface StockMovement {
  id: string;
  store_id: string;
  stock_item_id: string;
  delta_qty: number;              // Negatif saat terjual, positif saat restock / void_restore. Boleh pecahan
  reason: 'sale' | 'void_restore' | 'restock' | 'adjustment' | 'production';
  /** 'ready' = current_qty (siap jual/kemasan), 'raw' = raw_qty (stok mentah). Data lama dianggap 'raw'. */
  stock_field?: StockQtyField;
  note: string;                   // Untuk 'sale' dan 'void_restore' isi dengan order_number
  created_at: string;
  updated_at: string;             // Disamakan ada di semua tabel agar sync pull seragam
}

export interface OrderLineItem {
  cart_key: string;               // "${menu_item_id}__${variant_name ?? ''}__${sambal_option ?? ''}__${note.trim()}"
  menu_item_id: string;
  name: string;
  /** Salinan nama kategori menu saat transaksi; tidak ada pada order lama. */
  category_name?: string | null;
  variant_name: string | null;
  sambal_option: string | null;
  note: string;
  qty: number;
  unit_price: number;             // Harga satuan sesuai channel saat transaksi terjadi
  unit_hpp: number;               // HPP satuan saat transaksi terjadi
  subtotal_revenue: number;       // qty * unit_price
  subtotal_hpp: number;           // qty * unit_hpp
  stock_links: MenuStockLink[];   // Salinan link BAHAN BAKU saat transaksi; kemasan tercatat di order.packaging_used
}

export interface Shift {
  id: string;
  store_id: string;
  cashier_id: string;
  cashier_name: string;
  opened_at: string;
  closed_at: string | null;
  opening_cash: number;
  closing_cash_actual: number | null;
  closing_cash_expected: number | null;
  cash_diff: number | null;
  status: ShiftStatus;
  notes: string;
  updated_at: string;
}

export interface Order {
  id: string;
  store_id: string;
  shift_id: string;               // Wajib ada: order tidak bisa dibuat tanpa shift 'open' (Aturan 9)
  order_number: string;           // "AG-YYMMDD-XXX", lihat aturan Nomor Order di plan Bagian 4
  channel: OrderChannel;
  payment_method: PaymentMethod;
  items: OrderLineItem[];
  /** Kemasan yang benar-benar dipakai (pilihan kasir). Tidak ada pada order lama; void tetap memakai stock_links penuh. */
  packaging_used?: MenuStockLink[];
  /** Pembeli minta saus/sambal dilebihkan. Gratis; tidak mengubah total. Tidak ada pada order lama. */
  extra_sauce?: boolean;
  /** Salinan bahan stok saus yang terpakai saat transaksi, untuk dikembalikan bila order di-void. */
  extra_sauce_used?: MenuStockLink | null;
  total_revenue: number;
  total_hpp: number;
  commission_amount: number;      // Potongan komisi ojol dalam rupiah (integer). 0 untuk dine_in & takeaway
  cash_received: number;          // 0 jika payment_method bukan 'cash'
  change_amount: number;          // 0 jika payment_method bukan 'cash'
  status: OrderStatus;
  void_reason: string | null;
  cashier_name: string;
  created_at: string;
  updated_at: string;
}

export interface Expense {
  id: string;
  store_id: string;
  shift_id: string | null;        // Bisa null jika belanja subuh di pasar sebelum buka kasir
  category: ExpenseCategory;
  title: string;
  amount: number;
  paid_from_drawer: boolean;      // Wajib false jika shift_id === null
  created_by: string;
  created_at: string;
  updated_at: string;
}

/** Satu baris pesanan pada draft (belum dibayar). Harga dihitung ulang saat draft dilanjutkan. */
export interface OrderDraftLine {
  menu_item_id: string;
  name: string;                   // Salinan nama menu untuk ditampilkan bila menu sudah berubah/terhapus
  variant_name: string | null;
  sambal_option: string | null;
  note: string;
  qty: number;
}

/** Pesanan belum selesai yang disimpan kasir. Khusus lokal di perangkat, tidak ikut sync/laporan. */
export interface OrderDraft {
  id: string;
  store_id: string;
  label: string;                  // Nama pembeli/meja (boleh kosong)
  channel: OrderChannel;
  lines: OrderDraftLine[];
  /** Hapus sementara agar penghapusan ikut tersinkron (Supabase tidak memberi grant DELETE). */
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

/** Antrean laporan Telegram KHUSUS LOKAL di Dexie (tidak ikut sync maupun cadangan). */
export interface TelegramOutboxItem {
  id: string;                     // UUID; dipakai sebagai event_id untuk cegah kirim ganda di server
  store_id: string;
  kind: 'payment' | 'void';
  order_id: string;
  /** Potongan teks HTML Telegram, tiap potongan maksimal 4096 karakter. */
  messages: string[];
  created_at: string;
  attempts: number;
  next_attempt_at: string;
  last_error: string | null;
  /** true jika error permanen (chat tidak ditemukan, bot diblokir, token salah); butuh tindakan pemilik. */
  needs_attention?: boolean;
}

// Tabel KHUSUS LOKAL di Dexie (tidak dikirim sebagai tabel ke Supabase)
export interface SyncQueueItem {
  id?: number;                    // Auto-increment Dexie
  table_name: 'stores' | 'staff_pins' | 'categories' | 'menu_items' | 'stock_items' | 'stock_movements' | 'shifts' | 'orders' | 'order_drafts' | 'expenses';
  record_id: string;
  payload: Record<string, unknown>; // Salinan record TERBARU
  created_at: string;
  retry_count: number;
  last_error: string | null;
}
