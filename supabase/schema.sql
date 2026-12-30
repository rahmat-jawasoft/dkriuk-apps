-- =====================================================================================
-- Kiosku - Kasir & Keuangan Warung: skema database Supabase (PostgreSQL)
--
-- Cara pakai: buka Supabase Dashboard -> SQL Editor -> tempel SELURUH isi file ini -> Run.
-- Aman dijalankan ulang: tabel yang sudah ada tidak dibuat ulang dan datanya tidak dihapus.
--
-- Kolom mengikuti src/types/models.ts persis, ditambah satu kolom khusus server:
--   server_updated_at = waktu SERVER saat baris terakhir ditulis. Kolom ini yang dipakai untuk
--   menarik data ke perangkat lain, BUKAN updated_at, karena updated_at diisi jam HP yang bisa salah.
--
-- Catatan untuk pull (Phase 9): PostgreSQL mengembalikan TIMESTAMPTZ sebagai "2026-12-04T03:00:00+00:00",
-- sedangkan aplikasi menyimpan "2026-12-04T03:00:00.000Z". Hasil pull wajib diubah dulu dengan
-- new Date(nilai).toISOString() sebelum disimpan ke Dexie.
-- =====================================================================================

-- ---------- Fungsi trigger: isi server_updated_at dengan waktu server ----------
create or replace function public.set_server_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.server_updated_at = now();
  return new;
end;
$$;

-- ---------- Tabel (urutan induk -> anak, sama dengan urutan push di src/lib/sync.ts) ----------

create table if not exists public.stores (
  id uuid primary key,
  owner_user_id uuid not null references auth.users (id),
  name text not null,
  address text not null default '',
  phone text not null default '',
  qris_image_data text,
  ojol_commission_percent jsonb not null default '{"gofood": 0, "grabfood": 0, "shopeefood": 0}'::jsonb,
  -- Bahan stok yang berkurang tiap "Saus Lebih": {"stock_item_id": "...", "qty": 1} atau null.
  extra_sauce_stock jsonb,
  -- Laporan otomatis ke Telegram pribadi pemilik (Edge Function memegang token bot).
  telegram_chat_id text,
  telegram_enabled boolean not null default false,
  updated_at timestamptz not null,
  server_updated_at timestamptz not null default now()
);
alter table public.stores add column if not exists extra_sauce_stock jsonb;
alter table public.stores add column if not exists telegram_chat_id text;
alter table public.stores add column if not exists telegram_enabled boolean not null default false;

-- Catatan pengiriman laporan Telegram untuk cegah kirim ganda saat retry. Hanya diakses Edge Function (service_role).
create table if not exists public.telegram_deliveries (
  event_id uuid primary key,
  store_id uuid not null references public.stores (id),
  order_id uuid not null,
  kind text not null check (kind in ('payment', 'void', 'test')),
  status text not null check (status in ('sending', 'sent', 'failed')),
  attempts integer not null default 0,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists telegram_deliveries_store_created_idx on public.telegram_deliveries (store_id, created_at);

create table if not exists public.staff_pins (
  id uuid primary key,
  store_id uuid not null references public.stores (id),
  name text not null,
  role text not null check (role in ('owner', 'cashier')),
  pin_hash text not null,
  must_change_pin boolean not null default false,
  is_active boolean not null default true,
  updated_at timestamptz not null,
  server_updated_at timestamptz not null default now()
);

create table if not exists public.categories (
  id uuid primary key,
  store_id uuid not null references public.stores (id),
  name text not null,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  updated_at timestamptz not null,
  server_updated_at timestamptz not null default now()
);

create table if not exists public.stock_items (
  id uuid primary key,
  store_id uuid not null references public.stores (id),
  name text not null,
  unit text not null,
  current_qty numeric(12, 3) not null default 0,   -- stok siap jual yang dipakai Kasir (kemasan: stok kemasan)
  raw_qty numeric(12, 3) not null default 0,       -- stok mentah yang belum ditandai siap jual
  min_alert_qty numeric(12, 3) not null default 0,
  stock_type text not null default 'raw',          -- data lama jenis bahan; tidak dipakai di UI baru
  production_inputs jsonb not null default '[]'::jsonb, -- data lama: bahan mentah per 1 satuan hasil
  is_active boolean not null default true,
  is_deleted boolean not null default false, -- hapus sementara: baris tetap ada untuk riwayat & sinkronisasi
  updated_at timestamptz not null,
  server_updated_at timestamptz not null default now()
);

-- Berlaku juga untuk toko yang sudah berjalan; stok lama tetap valid tanpa kategori.
alter table public.stock_items add column if not exists is_deleted boolean not null default false;
alter table public.stock_items add column if not exists category_name varchar(40);
alter table public.stock_items add column if not exists stock_type text not null default 'raw';
alter table public.stock_items add column if not exists production_inputs jsonb not null default '[]'::jsonb;
-- Kemasan dipilih kasir saat checkout. Kolom sengaja nullable: baris lama diturunkan dari kategori
-- "Kemasan" saat ditarik kasir, sehingga pilihan false yang dibuat pengguna tidak ditimpa ulang.
alter table public.stock_items add column if not exists is_packaging boolean;
-- Stok lama non-kemasan yang belum 'finished' adalah stok mentah: pindahkan ke raw_qty saat kolom baru dibuat.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'stock_items' and column_name = 'raw_qty'
  ) then
    alter table public.stock_items add column raw_qty numeric(12, 3) not null default 0;
    update public.stock_items
    set raw_qty = current_qty, current_qty = 0
    where stock_type <> 'finished'
      and not (
        is_packaging is true
        or lower(btrim(coalesce(category_name, ''))) = 'kemasan'
      );
  end if;
end $$;
alter table public.stock_items drop constraint if exists stock_items_stock_type_check;
alter table public.stock_items add constraint stock_items_stock_type_check check (stock_type in ('raw', 'finished'));

create table if not exists public.menu_items (
  id uuid primary key,
  store_id uuid not null references public.stores (id),
  category_id uuid not null references public.categories (id),
  name text not null,
  price_direct bigint not null,
  price_ojol bigint not null,
  hpp bigint not null,
  variants jsonb not null default '[]'::jsonb,
  sambal_options jsonb not null default '[]'::jsonb,
  stock_links jsonb not null default '[]'::jsonb,
  is_available boolean not null default true,
  is_deleted boolean not null default false, -- hapus sementara: baris tetap ada untuk riwayat & sinkronisasi
  updated_at timestamptz not null,
  server_updated_at timestamptz not null default now()
);
-- Berlaku juga untuk toko yang sudah berjalan.
alter table public.menu_items add column if not exists is_deleted boolean not null default false;

create table if not exists public.order_drafts (
  id uuid primary key,
  store_id uuid not null references public.stores (id),
  label text not null default '',
  channel text not null check (channel in ('dine_in', 'takeaway', 'gofood', 'grabfood', 'shopeefood')),
  lines jsonb not null default '[]'::jsonb,
  is_deleted boolean not null default false,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  server_updated_at timestamptz not null default now()
);
alter table public.order_drafts add column if not exists is_deleted boolean not null default false;

create table if not exists public.shifts (
  id uuid primary key,
  store_id uuid not null references public.stores (id),
  cashier_id uuid not null references public.staff_pins (id),
  cashier_name text not null,
  opened_at timestamptz not null,
  closed_at timestamptz,
  opening_cash bigint not null,
  closing_cash_actual bigint,
  closing_cash_expected bigint,
  cash_diff bigint,
  status text not null check (status in ('open', 'closed')),
  notes text not null default '',
  updated_at timestamptz not null,
  server_updated_at timestamptz not null default now()
);

create table if not exists public.orders (
  id uuid primary key,
  store_id uuid not null references public.stores (id),
  shift_id uuid not null references public.shifts (id),
  -- Sengaja TANPA unique: dua perangkat yang sama-sama offline bisa menghasilkan nomor yang sama.
  order_number text not null,
  channel text not null check (channel in ('dine_in', 'takeaway', 'gofood', 'grabfood', 'shopeefood')),
  payment_method text not null check (payment_method in ('cash', 'qris', 'ojol')),
  items jsonb not null default '[]'::jsonb,
  -- Kemasan yang benar-benar dipakai; order lama memakai stock_links penuh pada item.
  packaging_used jsonb not null default '[]'::jsonb,
  extra_sauce boolean not null default false,
  extra_sauce_used jsonb,
  total_revenue bigint not null,
  total_hpp bigint not null,
  commission_amount bigint not null default 0,
  cash_received bigint not null default 0,
  change_amount bigint not null default 0,
  status text not null check (status in ('completed', 'voided')),
  void_reason text,
  cashier_name text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  server_updated_at timestamptz not null default now()
);
-- Berlaku juga untuk toko yang sudah berjalan.
alter table public.orders add column if not exists packaging_used jsonb not null default '[]'::jsonb;
alter table public.orders add column if not exists extra_sauce boolean not null default false;
alter table public.orders add column if not exists extra_sauce_used jsonb;

create table if not exists public.expenses (
  id uuid primary key,
  store_id uuid not null references public.stores (id),
  shift_id uuid references public.shifts (id),   -- boleh null: belanja sebelum kasir dibuka
  category text not null check (category in ('bahan_baku', 'operasional', 'gaji', 'lainnya')),
  title text not null,
  amount bigint not null,
  paid_from_drawer boolean not null default false,
  created_by text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  server_updated_at timestamptz not null default now()
);

create table if not exists public.stock_movements (
  id uuid primary key,
  store_id uuid not null references public.stores (id),
  stock_item_id uuid not null references public.stock_items (id),
  delta_qty numeric(12, 3) not null,
  reason text not null check (reason in ('sale', 'void_restore', 'restock', 'adjustment', 'production')),
  stock_field text not null default 'raw' check (stock_field in ('raw', 'ready')),
  note text not null default '',
  created_at timestamptz not null,
  updated_at timestamptz not null,
  server_updated_at timestamptz not null default now()
);
alter table public.stock_movements drop constraint if exists stock_movements_reason_check;
alter table public.stock_movements add constraint stock_movements_reason_check
  check (reason in ('sale', 'void_restore', 'restock', 'adjustment', 'production'));
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'stock_movements' and column_name = 'stock_field'
  ) then
    alter table public.stock_movements add column stock_field text not null default 'raw';
    update public.stock_movements m
    set stock_field = 'ready'
    from public.stock_items s
    where s.id = m.stock_item_id
      and (
        s.stock_type = 'finished'
        or s.is_packaging is true
        or lower(btrim(coalesce(s.category_name, ''))) = 'kemasan'
      );
  end if;
end $$;
alter table public.stock_movements drop constraint if exists stock_movements_stock_field_check;
alter table public.stock_movements add constraint stock_movements_stock_field_check
  check (stock_field in ('raw', 'ready'));

-- ---------- Indeks untuk pull: (store_id, server_updated_at) ----------
create index if not exists stores_owner_server_updated_idx on public.stores (owner_user_id, server_updated_at);
create index if not exists staff_pins_store_server_updated_idx on public.staff_pins (store_id, server_updated_at);
create index if not exists categories_store_server_updated_idx on public.categories (store_id, server_updated_at);
create index if not exists stock_items_store_server_updated_idx on public.stock_items (store_id, server_updated_at);
create index if not exists menu_items_store_server_updated_idx on public.menu_items (store_id, server_updated_at);
create index if not exists order_drafts_store_server_updated_idx on public.order_drafts (store_id, server_updated_at);
create index if not exists shifts_store_server_updated_idx on public.shifts (store_id, server_updated_at);
create index if not exists orders_store_server_updated_idx on public.orders (store_id, server_updated_at);
create index if not exists expenses_store_server_updated_idx on public.expenses (store_id, server_updated_at);
create index if not exists stock_movements_store_server_updated_idx on public.stock_movements (store_id, server_updated_at);

-- ---------- Trigger server_updated_at di ke-10 tabel ----------
drop trigger if exists set_server_updated_at on public.stores;
create trigger set_server_updated_at before insert or update on public.stores
  for each row execute function public.set_server_updated_at();

drop trigger if exists set_server_updated_at on public.staff_pins;
create trigger set_server_updated_at before insert or update on public.staff_pins
  for each row execute function public.set_server_updated_at();

drop trigger if exists set_server_updated_at on public.categories;
create trigger set_server_updated_at before insert or update on public.categories
  for each row execute function public.set_server_updated_at();

drop trigger if exists set_server_updated_at on public.stock_items;
create trigger set_server_updated_at before insert or update on public.stock_items
  for each row execute function public.set_server_updated_at();

drop trigger if exists set_server_updated_at on public.menu_items;
create trigger set_server_updated_at before insert or update on public.menu_items
  for each row execute function public.set_server_updated_at();

drop trigger if exists set_server_updated_at on public.order_drafts;
create trigger set_server_updated_at before insert or update on public.order_drafts
  for each row execute function public.set_server_updated_at();

drop trigger if exists set_server_updated_at on public.shifts;
create trigger set_server_updated_at before insert or update on public.shifts
  for each row execute function public.set_server_updated_at();

drop trigger if exists set_server_updated_at on public.orders;
create trigger set_server_updated_at before insert or update on public.orders
  for each row execute function public.set_server_updated_at();

drop trigger if exists set_server_updated_at on public.expenses;
create trigger set_server_updated_at before insert or update on public.expenses
  for each row execute function public.set_server_updated_at();

drop trigger if exists set_server_updated_at on public.stock_movements;
create trigger set_server_updated_at before insert or update on public.stock_movements
  for each row execute function public.set_server_updated_at();

-- ---------- Hak akses tabel: hanya pengguna yang sudah login; tanpa DELETE (data tidak pernah dihapus) ----------
-- Proyek Supabase bisa otomatis memberi semua hak ke anon dan authenticated untuk tabel baru.
-- Hak itu dicabut dulu, lalu diberikan lagi seperlunya saja.
revoke all on public.telegram_deliveries from anon, authenticated;

revoke all on
  public.stores,
  public.staff_pins,
  public.categories,
  public.stock_items,
  public.menu_items,
  public.order_drafts,
  public.shifts,
  public.orders,
  public.expenses,
  public.stock_movements
from anon, authenticated;

grant usage on schema public to authenticated;
grant select, insert, update on
  public.stores,
  public.staff_pins,
  public.categories,
  public.stock_items,
  public.menu_items,
  public.order_drafts,
  public.shifts,
  public.orders,
  public.expenses,
  public.stock_movements
to authenticated;

-- ---------- Row Level Security: tiap akun hanya bisa membaca dan menulis data tokonya sendiri ----------
alter table public.telegram_deliveries enable row level security;
alter table public.stores enable row level security;
alter table public.staff_pins enable row level security;
alter table public.categories enable row level security;
alter table public.stock_items enable row level security;
alter table public.menu_items enable row level security;
alter table public.order_drafts enable row level security;
alter table public.shifts enable row level security;
alter table public.orders enable row level security;
alter table public.expenses enable row level security;
alter table public.stock_movements enable row level security;

-- (select auth.uid()) sama artinya dengan auth.uid(), tetapi dihitung sekali per perintah, bukan sekali per baris.

drop policy if exists stores_owner_all on public.stores;
create policy stores_owner_all on public.stores
  for all to authenticated
  using ((select auth.uid()) is not null and owner_user_id = (select auth.uid()))
  with check ((select auth.uid()) is not null and owner_user_id = (select auth.uid()));

drop policy if exists staff_pins_owner_all on public.staff_pins;
create policy staff_pins_owner_all on public.staff_pins
  for all to authenticated
  using ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())))
  with check ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())));

drop policy if exists categories_owner_all on public.categories;
create policy categories_owner_all on public.categories
  for all to authenticated
  using ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())))
  with check ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())));

drop policy if exists stock_items_owner_all on public.stock_items;
create policy stock_items_owner_all on public.stock_items
  for all to authenticated
  using ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())))
  with check ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())));

drop policy if exists menu_items_owner_all on public.menu_items;
create policy menu_items_owner_all on public.menu_items
  for all to authenticated
  using ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())))
  with check ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())));

drop policy if exists order_drafts_owner_all on public.order_drafts;
create policy order_drafts_owner_all on public.order_drafts
  for all to authenticated
  using ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())))
  with check ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())));

drop policy if exists shifts_owner_all on public.shifts;
create policy shifts_owner_all on public.shifts
  for all to authenticated
  using ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())))
  with check ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())));

drop policy if exists orders_owner_all on public.orders;
create policy orders_owner_all on public.orders
  for all to authenticated
  using ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())))
  with check ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())));

drop policy if exists expenses_owner_all on public.expenses;
create policy expenses_owner_all on public.expenses
  for all to authenticated
  using ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())))
  with check ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())));

drop policy if exists stock_movements_owner_all on public.stock_movements;
create policy stock_movements_owner_all on public.stock_movements
  for all to authenticated
  using ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())))
  with check ((select auth.uid()) is not null and store_id in (select id from public.stores where owner_user_id = (select auth.uid())));
