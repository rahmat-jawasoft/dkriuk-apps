import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CheckoutModal, packagingSelection } from './CheckoutModal';

const props = {
  total: 45000,
  itemCount: 3,
  channel: 'takeaway' as const,
  qrisImageData: null,
  onConfirm: async () => true,
  onClose: () => {},
};

describe('pilihan kemasan di sheet pembayaran', () => {
  it('menampilkan ringkasan kemasan default dan tombol Ubah', () => {
    const html = renderToStaticMarkup(
      <CheckoutModal
        {...props}
        packagingOptions={[{ stockItemId: 'box', name: 'Box Nasi', unit: 'pcs', availableQty: 20 }]}
        defaultPackaging={[{ stockItemId: 'box', qty: 3 }]}
      />,
    );

    expect(html).toContain('Kemasan');
    expect(html).toContain('Box Nasi ×3');
    expect(html).toContain('Ubah');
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

  it('menampilkan tombol Saus Lebih yang bisa dinyalakan/dimatikan', () => {
    const html = renderToStaticMarkup(<CheckoutModal {...props} packagingOptions={[]} defaultPackaging={[]} />);

    expect(html).toContain('Saus Lebih');
    expect(html).toContain('aria-pressed="false"');
  });

  it('menyembunyikan bagian kemasan bila belum ada stok kemasan', () => {
    const html = renderToStaticMarkup(<CheckoutModal {...props} packagingOptions={[]} defaultPackaging={[]} />);

    expect(html).not.toContain('Kemasan');
  });
});
