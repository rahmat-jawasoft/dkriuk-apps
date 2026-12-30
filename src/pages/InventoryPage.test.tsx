import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ToastProvider } from '../components/Toast';
import {
  activeMenuItems,
  activeStockItems,
  ALL_STOCK_CATEGORIES,
  DeleteMenuSheet,
  DeleteStockSheet,
  filterStockItems,
  MarkReadySheet,
  StockHistoryList,
  StockQtySheet,
  stockCategoryKey,
  stockStatus,
  visibleMenuStockLinks,
} from './InventoryPage';
import type { MenuItem, StockItem, StockMovement } from '../types/models';

const NOW = '2026-12-04T03:00:00.000Z';

function stok(id: string, nama: string, isDeleted?: boolean, extra: Partial<StockItem> = {}): StockItem {
  return {
    id,
    store_id: 'toko-1',
    name: nama,
    unit: 'potong',
    current_qty: 20,
    min_alert_qty: 5,
    is_active: true,
    is_deleted: isDeleted,
    updated_at: NOW,
    ...extra,
  };
}

describe('hapus bahan stok di halaman Stok', () => {
  it('activeStockItems menyembunyikan bahan ber-is_deleted dan mempertahankan data lama', () => {
    const daftar = [stok('ayam', 'Potongan Ayam'), stok('sambal', 'Sambal Terhapus', true), stok('box', 'Box Nasi', false)];

    expect(activeStockItems(daftar).map((item) => item.id)).toEqual(['ayam', 'box']);
  });

  it('visibleMenuStockLinks membuang tautan resep ke bahan yang sudah dihapus', () => {
    const daftar = activeStockItems([stok('ayam', 'Potongan Ayam'), stok('sambal', 'Sambal Terhapus', true)]);

    expect(
      visibleMenuStockLinks(
        [{ stock_item_id: 'ayam', qty: 1 }, { stock_item_id: 'sambal', qty: 2 }],
        daftar,
      ),
    ).toEqual([{ stock_item_id: 'ayam', qty: 1 }]);
  });

  it('activeMenuItems menyembunyikan menu ber-is_deleted dan mempertahankan menu lama', () => {
    const menu = (id: string, is_deleted?: boolean): MenuItem => ({
      id,
      store_id: 'toko-1',
      category_id: 'kat',
      name: id,
      price_direct: 10000,
      price_ojol: 12000,
      hpp: 6000,
      variants: [],
      sambal_options: [],
      stock_links: [],
      is_available: true,
      is_deleted,
      updated_at: NOW,
    });
    const daftar = [menu('ayam', false), menu('terhapus', true), menu('lama')];

    expect(activeMenuItems(daftar).map((item) => item.id)).toEqual(['ayam', 'lama']);
  });

  it('DeleteMenuSheet menampilkan konfirmasi hapus menu', () => {
    const html = renderToStaticMarkup(
      <DeleteMenuSheet
        menu={{
          id: 'ayam',
          store_id: 'toko-1',
          category_id: 'kat',
          name: 'Ayam Goreng Krispi',
          price_direct: 10000,
          price_ojol: 12000,
          hpp: 6000,
          variants: [],
          sambal_options: [],
          stock_links: [],
          is_available: true,
          is_deleted: false,
          updated_at: NOW,
        }}
        onConfirm={async () => {}}
        onClose={() => {}}
      />,
    );

    expect(html).toContain('Hapus Menu');
    expect(html).toContain('Ayam Goreng Krispi');
    expect(html).toContain('layar Kasir');
    expect(html).toContain('Batal');
    expect(html).toContain('>Hapus<');
  });

  it('StockQtySheet penyesuaian menjelaskan angka positif menambah dan negatif mengurangi', () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <StockQtySheet stock={stok('ayam', 'Potongan Ayam')} mode="adjustment" onClose={() => {}} />
      </ToastProvider>,
    );

    expect(html).toContain('Penyesuaian Stok');
    expect(html).toContain('Jumlah Penyesuaian');
    expect(html).toContain('Pilih Stok yang Disesuaikan');
    expect(html).toContain('Stok Mentah');
    expect(html).toContain('Siap Jual');
    expect(html).toContain('positif menambah stok');
    expect(html).toContain('negatif mengurangi stok');
    expect(html).toContain('+ Tambah');
    expect(html).toContain('− Kurangi');
  });

  it('StockQtySheet bahan non-ayam hanya memakai satu kolom stok', () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <StockQtySheet stock={stok('tepung', 'Tepung Bumbu', false, { current_qty: 7, raw_qty: 3 })} mode="adjustment" onClose={() => {}} />
      </ToastProvider>,
    );

    expect(html).toContain('Stok sekarang');
    expect(html).toContain('7');
    expect(html).not.toContain('Pilih Stok yang Disesuaikan');
    expect(html).not.toContain('Siap Jual');
  });

  it('DeleteStockSheet menampilkan konfirmasi dan peringatan riwayat tetap tersimpan', () => {
    const html = renderToStaticMarkup(
      <DeleteStockSheet
        stock={stok('ayam', 'Potongan Ayam')}
        onConfirm={async () => {}}
        onClose={() => {}}
      />,
    );

    expect(html).toContain('Hapus Bahan');
    expect(html).toContain('Potongan Ayam');
    expect(html).toContain('Riwayat mutasi stok');
    expect(html).toContain('Batal');
    expect(html).toContain('>Hapus<');
  });
});

describe('riwayat stok di halaman Stok', () => {
  const mutasi = (
    id: string,
    delta_qty: number,
    reason: StockMovement['reason'],
    note: string,
    created_at: string,
    stock_field: StockMovement['stock_field'] = 'ready',
  ): StockMovement => ({
    id,
    store_id: 'toko-1',
    stock_item_id: 'ayam',
    delta_qty,
    reason,
    stock_field,
    note,
    created_at,
    updated_at: created_at,
  });

  it('menampilkan penambahan dan pengurangan stok dari yang terbaru beserta sisa stok', () => {
    const html = renderToStaticMarkup(
      <StockHistoryList
        now={new Date('2026-12-27T12:00:00+07:00')}
        stock={stok('ayam', 'Potongan Ayam', false, { current_qty: 9 })}
        movements={[
          mutasi('m1', 10, 'restock', 'Stok awal', '2026-12-27T00:00:00.000Z'),
          mutasi('m2', -2, 'sale', 'AG-261227-001', '2026-12-27T01:00:00.000Z'),
          mutasi('m3', 1, 'void_restore', 'AG-261227-001', '2026-12-27T02:00:00.000Z'),
        ]}
      />,
    );

    expect(html).toContain('Stok dikembalikan');
    expect(html).toContain('Pesanan AG-261227-001');
    expect(html).toContain('Terjual');
    expect(html).toContain('Restock');
    expect(html).toContain('+10 potong');
    expect(html).toContain('−2 potong');
    expect(html).toContain('Sisa Siap Jual 9 potong');
    expect(html).toContain('Sisa Siap Jual 10 potong');
    expect(html.indexOf('Stok dikembalikan')).toBeLessThan(html.indexOf('Terjual'));
    expect(html.indexOf('Terjual')).toBeLessThan(html.indexOf('Stok awal'));
  });

  it('menghitung sisa stok mentah dan siap jual secara terpisah', () => {
    const html = renderToStaticMarkup(
      <StockHistoryList
        now={new Date('2026-12-27T12:00:00+07:00')}
        stock={stok('ayam', 'Potongan Ayam', false, { current_qty: 8, raw_qty: 15 })}
        movements={[
          mutasi('m1', 10, 'restock', 'Stok awal', '2026-12-27T00:00:00.000Z', 'raw'),
          mutasi('m2', 10, 'production', 'Batch pagi', '2026-12-27T01:00:00.000Z', 'ready'),
          mutasi('m3', -2, 'sale', 'AG-261227-001', '2026-12-27T02:00:00.000Z', 'ready'),
        ]}
      />,
    );

    expect(html).toContain('Sisa Stok Mentah 15 potong');
    expect(html).toContain('Sisa Siap Jual 10 potong');
    expect(html).toContain('Sisa Siap Jual 8 potong');
  });

  it('menampilkan pesan kosong jika bahan belum punya riwayat mutasi', () => {
    const html = renderToStaticMarkup(
      <StockHistoryList stock={stok('ayam', 'Potongan Ayam')} movements={[]} />,
    );

    expect(html).toContain('Belum ada riwayat penambahan atau pengurangan stok');
  });

  it('membatasi jumlah riwayat yang tampil dan menyediakan tombol tampilkan lagi', () => {
    const movements = Array.from({ length: 3 }, (_, index) =>
      mutasi(`m${index}`, 1, 'restock', `Restock ${index}`, `2026-12-23T0${index + 1}:00:00.000Z`, 'raw'),
    );
    const html = renderToStaticMarkup(
      <StockHistoryList
        now={new Date('2026-12-23T12:00:00+07:00')}
        stock={stok('ayam', 'Potongan Ayam', false, { current_qty: 3 })}
        movements={movements}
        pageSize={2}
      />,
    );

    expect(html).toContain('Restock 2');
    expect(html).toContain('Restock 1');
    expect(html).not.toContain('Restock 0');
    expect(html).toContain('Tampilkan 1 Lagi');
  });

  it('hanya menampilkan riwayat hari ini secara default dan menyediakan filter tanggal lain', () => {
    const html = renderToStaticMarkup(
      <StockHistoryList
        now={new Date('2026-12-30T12:00:00+07:00')}
        stock={stok('ayam', 'Potongan Ayam', false, { current_qty: 8 })}
        movements={[
          mutasi('lama', 10, 'restock', 'Restock lama', '2026-12-28T01:00:00.000Z'),
          mutasi('hari-ini', -2, 'sale', 'AG-261230-001', '2026-12-30T01:00:00.000Z'),
        ]}
      />,
    );

    expect(html).toContain('Pesanan AG-261230-001');
    expect(html).not.toContain('Restock lama');
    expect(html).toContain('Sisa Siap Jual 8 potong');
    expect(html).toContain('Hari Ini');
    expect(html).toContain('Kemarin');
    expect(html).toContain('7 Hari');
    expect(html).toContain('Bulan Ini');
    expect(html).toContain('Pilih');
    expect(html).toContain('Semua');
    expect(html).toContain('30 Des 2026');
  });

  it('menampilkan pesan kosong bila tidak ada riwayat pada hari berjalan', () => {
    const html = renderToStaticMarkup(
      <StockHistoryList
        now={new Date('2026-12-30T12:00:00+07:00')}
        stock={stok('ayam', 'Potongan Ayam', false, { current_qty: 10 })}
        movements={[mutasi('lama', 10, 'restock', 'Restock lama', '2026-12-28T01:00:00.000Z')]}
      />,
    );

    expect(html).toContain('Tidak ada riwayat stok pada 30 Des 2026.');
    expect(html).not.toContain('Restock lama');
  });
});

describe('filter bahan stok di halaman Stok', () => {
  const daftar = [
    stok('ayam', 'Potongan Ayam', false, { category_name: 'Bahan Baku', current_qty: 20 }),
    stok('tepung', 'Tepung Bumbu', false, { category_name: 'Bumbu', current_qty: 5 }),
    stok('minyak', 'Minyak Goreng', false, { category_name: 'Bumbu', current_qty: 0 }),
    stok('box', 'Box Nasi', false, { category_name: null, current_qty: 10 }),
    stok('sedotan', 'Sedotan Lama', false, { category_name: 'Kemasan', is_active: false }),
  ];

  it('mencari nama bahan tanpa membedakan kapital dan spasi berlebih', () => {
    expect(filterStockItems(daftar, { search: '  ayam ' }).map((item) => item.id)).toEqual(['ayam']);
    expect(filterStockItems(daftar, { search: 'bumbu' }).map((item) => item.id)).toEqual(['tepung']);
  });

  it('menyaring berdasarkan kategori, termasuk bahan tanpa kategori', () => {
    expect(filterStockItems(daftar, { category: 'bumbu' }).map((item) => item.id)).toEqual(['tepung', 'minyak']);
    expect(filterStockItems(daftar, { category: stockCategoryKey(daftar[3]) }).map((item) => item.id)).toEqual(['box']);
    expect(stockCategoryKey(daftar[3])).toBe('tanpa kategori');
    expect(filterStockItems(daftar, { category: ALL_STOCK_CATEGORIES })).toHaveLength(daftar.length);
  });

  it('menentukan status bahan mengikuti badge kartu stok dan menyaring sesuai status', () => {
    expect(daftar.map(stockStatus)).toEqual(['ok', 'low', 'out', 'ok', 'inactive']);
    expect(filterStockItems(daftar, { status: 'low' }).map((item) => item.id)).toEqual(['tepung']);
    expect(filterStockItems(daftar, { status: 'out' }).map((item) => item.id)).toEqual(['minyak']);
    expect(filterStockItems(daftar, { status: 'ok' }).map((item) => item.id)).toEqual(['ayam', 'box']);
    expect(filterStockItems(daftar, { status: 'inactive' }).map((item) => item.id)).toEqual(['sedotan']);
  });

  it('menggabungkan pencarian, kategori, dan status', () => {
    expect(filterStockItems(daftar, { category: 'bumbu', status: 'out' }).map((item) => item.id)).toEqual(['minyak']);
    expect(filterStockItems(daftar, { search: 'box', category: 'bumbu' })).toEqual([]);
  });

});

describe('stok siap jual di halaman Stok', () => {
  it('MarkReadySheet menampilkan judul, jumlah dari stok mentah, dan angka sekarang', () => {
    const dada = stok('dada', 'Dada Ori', false, { category_name: 'Ayam Ori', current_qty: 5, raw_qty: 20 });
    const html = renderToStaticMarkup(
      <ToastProvider>
        <MarkReadySheet stock={dada} onClose={() => {}} />
      </ToastProvider>,
    );

    expect(html).toContain('Tandai Siap Jual: Dada Ori');
    expect(html).toContain('Jumlah dari Stok Mentah');
    expect(html).toContain('Stok mentah sekarang');
    expect(html).toContain('Siap jual sekarang');
  });

  it('StockHistoryList membedakan stok mentah yang ditandai siap jual dan hasilnya', () => {
    const html = renderToStaticMarkup(
      <StockHistoryList
        now={new Date('2026-12-28T12:00:00+07:00')}
        stock={stok('dada', 'Dada Ori', false, { category_name: 'Ayam Ori', current_qty: 15, raw_qty: 10 })}
        movements={[
          {
            id: 'm1',
            store_id: 'toko-1',
            stock_item_id: 'dada',
            delta_qty: -10,
            reason: 'production',
            stock_field: 'raw',
            note: 'Batch pagi',
            created_at: '2026-12-28T01:00:00.000Z',
            updated_at: '2026-12-28T01:00:00.000Z',
          },
          {
            id: 'm2',
            store_id: 'toko-1',
            stock_item_id: 'dada',
            delta_qty: 10,
            reason: 'production',
            stock_field: 'ready',
            note: 'Batch pagi',
            created_at: '2026-12-28T01:00:00.000Z',
            updated_at: '2026-12-28T01:00:00.000Z',
          },
        ]}
      />,
    );

    expect(html).toContain('Dipakai untuk siap jual');
    expect(html).toContain('Ditandai siap jual');
    expect(html).toContain('Sisa Stok Mentah 10 potong');
    expect(html).toContain('Sisa Siap Jual 15 potong');
    expect(html).toContain('Batch pagi');
  });

  it('StockHistoryList bahan non-ayam memakai satu saldo stok', () => {
    const html = renderToStaticMarkup(
      <StockHistoryList
        now={new Date('2026-12-28T12:00:00+07:00')}
        stock={stok('tepung', 'Tepung Bumbu', false, { current_qty: 9, raw_qty: 0 })}
        movements={[
          {
            id: 'm1',
            store_id: 'toko-1',
            stock_item_id: 'tepung',
            delta_qty: 10,
            reason: 'restock',
            stock_field: 'raw',
            note: 'Stok awal',
            created_at: '2026-12-28T01:00:00.000Z',
            updated_at: '2026-12-28T01:00:00.000Z',
          },
          {
            id: 'm2',
            store_id: 'toko-1',
            stock_item_id: 'tepung',
            delta_qty: -1,
            reason: 'sale',
            stock_field: 'ready',
            note: 'AG-261228-001',
            created_at: '2026-12-28T02:00:00.000Z',
            updated_at: '2026-12-28T02:00:00.000Z',
          },
        ]}
      />,
    );

    expect(html).toContain('Sisa Stok 9 potong');
    expect(html).toContain('Sisa Stok 10 potong');
    expect(html).not.toContain('Sisa Stok Mentah');
    expect(html).not.toContain('Sisa Siap Jual');
  });
});
