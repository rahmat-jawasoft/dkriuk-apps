import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { activeStockItems, DeleteStockSheet, visibleMenuStockLinks } from './InventoryPage';
import type { StockItem } from '../types/models';

const NOW = '2026-12-04T03:00:00.000Z';

function stok(id: string, nama: string, isDeleted?: boolean): StockItem {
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
