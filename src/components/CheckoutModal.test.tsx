import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CheckoutModal, filterPackagingOptions, packagingSelection } from './CheckoutModal';

const props = {
  total: 45000,
  itemCount: 3,
  channel: 'takeaway' as const,
  qrisImageData: null,
  onConfirm: async () => true,
  onClose: () => {},
};

describe('pilihan perlengkapan di sheet pembayaran', () => {
  it('menampilkan ringkasan perlengkapan default dan tombol Ubah', () => {
    const html = renderToStaticMarkup(
      <CheckoutModal
        {...props}
        packagingOptions={[{ stockItemId: 'box', name: 'Box Nasi', unit: 'pcs', availableQty: 20 }]}
        defaultPackaging={[{ stockItemId: 'box', qty: 3 }]}
      />,
    );

    expect(html).toContain('Perlengkapan');
    expect(html).toContain('Box Nasi ×3');
    expect(html).toContain('Ubah');
    expect(html).not.toContain('Kemasan');
  });

  it('jumlah awal kemasan dibatasi stok yang tersedia', () => {
    const html = renderToStaticMarkup(
      <CheckoutModal
        {...props}
        packagingOptions={[{ stockItemId: 'box', name: 'Box Nasi', unit: 'pcs', availableQty: 2 }]}
        defaultPackaging={[{ stockItemId: 'box', qty: 5 }]}
      />,
    );

    expect(html).toContain('Box Nasi ×2');
  });

  it('mencari perlengkapan tanpa membedakan kapital dan mengurutkan A-Z', () => {
    const options = [
      { stockItemId: 'box', name: 'Box Nasi', unit: 'pcs', availableQty: 2 },
      { stockItemId: 'saus', name: 'Saus Sambal', unit: 'pcs', availableQty: 5 },
      { stockItemId: 'sendok', name: 'Sendok Plastik', unit: 'pcs', availableQty: 15 },
    ];

    expect(filterPackagingOptions(options, '').map((option) => option.name)).toEqual([
      'Box Nasi',
      'Saus Sambal',
      'Sendok Plastik',
    ]);
    expect(filterPackagingOptions(options, ' SAUS ').map((option) => option.name)).toEqual(['Saus Sambal']);
    expect(filterPackagingOptions(options, 'tidak ada')).toEqual([]);
  });

  it('packagingSelection hanya mengirim kemasan yang dipilih dan tidak melebihi stok', () => {
    const options = [
      { stockItemId: 'box', name: 'Box Nasi', unit: 'pcs', availableQty: 2 },
      { stockItemId: 'karton', name: 'Box Besar', unit: 'pcs', availableQty: 5 },
    ];

    expect(packagingSelection(options, { box: 5, karton: 0 })).toEqual([{ stockItemId: 'box', qty: 2 }]);
    expect(packagingSelection(options, { box: 1, karton: 3 })).toEqual([
      { stockItemId: 'box', qty: 1 },
      { stockItemId: 'karton', qty: 3 },
    ]);
  });

  it('menyembunyikan opsi Saus Lebih di layar pembayaran', () => {
    const html = renderToStaticMarkup(<CheckoutModal {...props} packagingOptions={[]} defaultPackaging={[]} />);

    expect(html).not.toContain('Saus Lebih');
  });

  it('menyembunyikan bagian perlengkapan bila belum ada stok perlengkapan', () => {
    const html = renderToStaticMarkup(<CheckoutModal {...props} packagingOptions={[]} defaultPackaging={[]} />);

    expect(html).not.toContain('Perlengkapan');
  });
});
