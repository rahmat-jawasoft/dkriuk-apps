import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CheckoutModal } from './CheckoutModal';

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

  it('menyembunyikan bagian kemasan bila belum ada stok kemasan', () => {
    const html = renderToStaticMarkup(<CheckoutModal {...props} packagingOptions={[]} defaultPackaging={[]} />);

    expect(html).not.toContain('Kemasan');
  });
});
