import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OrderDraftListModal } from './OrderDraftListModal';

const props = {
  onResume: () => {},
  onDelete: () => {},
  onClose: () => {},
};

describe('daftar draft pesanan', () => {
  it('menampilkan label, item, jumlah, total, dan tombol aksi', () => {
    const html = renderToStaticMarkup(
      <OrderDraftListModal
        {...props}
        drafts={[
          {
            id: 'draft-1',
            label: 'Bu Budi',
            channel: 'takeaway',
            updatedAt: '2026-12-25T06:30:00.000Z',
            itemCount: 3,
            total: 50000,
            items: ['2× Ayam Goreng Krispi (Dada • Sambal Bawang)', '1× Es Teh Manis'],
          },
        ]}
      />,
    );

    expect(html).toContain('Draft Pesanan');
    expect(html).toContain('Bu Budi');
    expect(html).toContain('Bungkus • 3 Item');
    expect(html).toContain('2× Ayam Goreng Krispi (Dada • Sambal Bawang)');
    expect(html).toContain('1× Es Teh Manis');
    expect(html).toContain('Rp 50.000');
    expect(html).toContain('Lanjutkan');
    expect(html).toContain('Hapus');
  });

  it('memakai label bawaan bila draft tanpa nama', () => {
    const html = renderToStaticMarkup(
      <OrderDraftListModal
        {...props}
        drafts={[
          {
            id: 'draft-1',
            label: '',
            channel: 'takeaway',
            updatedAt: '2026-12-25T06:30:00.000Z',
            itemCount: 1,
            total: 20000,
            items: ['1× Es Teh Manis'],
          },
        ]}
      />,
    );

    expect(html).toContain('Draft tanpa nama');
  });

  it('menampilkan pesan kosong bila belum ada draft', () => {
    const html = renderToStaticMarkup(<OrderDraftListModal {...props} drafts={[]} />);

    expect(html).toContain('Belum ada draft');
  });
});
