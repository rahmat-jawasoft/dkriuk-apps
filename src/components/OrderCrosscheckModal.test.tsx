import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OrderCrosscheckModal } from './OrderCrosscheckModal';

const props = {
  total: 70000,
  itemCount: 3,
  channel: 'takeaway' as const,
  onProceed: () => {},
  onEdit: () => {},
  onClose: () => {},
};

describe('crosscheck pesanan sebelum pembayaran', () => {
  it('menampilkan seluruh pesanan, jumlah, pilihan, catatan, dan total', () => {
    const html = renderToStaticMarkup(
      <OrderCrosscheckModal
        {...props}
        lines={[
          {
            id: 'a',
            categoryName: 'Ayam Satuan',
            menuName: 'Ayam Goreng',
            variantName: 'Paha',
            sambalOption: 'Sambal Bawang',
            note: 'Jangan pedas',
            qty: 2,
            unitPrice: 25000,
            subtotal: 50000,
          },
          {
            id: 'b',
            categoryName: 'Minuman',
            menuName: 'Es Teh Manis',
            variantName: null,
            sambalOption: null,
            note: '',
            qty: 1,
            unitPrice: 20000,
            subtotal: 20000,
          },
        ]}
      />,
    );

    expect(html).toContain('Crosscheck Pesanan');
    expect(html).toContain('Kategori: ');
    expect(html).toContain('Ayam Satuan');
    expect(html).toContain('Ayam Goreng');
    expect(html).toContain('2×');
    expect(html).toContain('Paha • Sambal Bawang');
    expect(html).toContain('Catatan: Jangan pedas');
    expect(html).toContain('Rp 25.000 × 2');
    expect(html).toContain('Minuman');
    expect(html).toContain('Es Teh Manis');
    expect(html).toContain('1×');
    expect(html).toContain('3 Item • Bungkus');
    expect(html).toContain('Rp 70.000');
    expect(html).toContain('Sesuai, Lanjut Bayar');
    expect(html).toContain('Ubah Pesanan');
  });

  it('tombol lanjut bayar nonaktif sampai kasir mencentang pesanan sudah sesuai', () => {
    const html = renderToStaticMarkup(
      <OrderCrosscheckModal
        {...props}
        lines={[
          {
            id: 'a',
            categoryName: 'Ayam Satuan',
            menuName: 'Ayam Goreng',
            variantName: null,
            sambalOption: null,
            note: '',
            qty: 2,
            unitPrice: 25000,
            subtotal: 50000,
          },
        ]}
      />,
    );

    expect(html).toContain('Pesanan sudah sesuai semua');
    expect(html).toContain('type="checkbox"');
    expect(html).not.toMatch(/type="checkbox"[^>]*checked/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[\s\S]*?Sesuai, Lanjut Bayar/);
  });

  it('tidak menampilkan label catatan bila catatan kosong', () => {
    const html = renderToStaticMarkup(
      <OrderCrosscheckModal
        {...props}
        lines={[
          {
            id: 'b',
            categoryName: 'Minuman',
            menuName: 'Es Teh Manis',
            variantName: null,
            sambalOption: null,
            note: '   ',
            qty: 1,
            unitPrice: 20000,
            subtotal: 20000,
          },
        ]}
      />,
    );

    expect(html).not.toContain('Catatan:');
  });
});
