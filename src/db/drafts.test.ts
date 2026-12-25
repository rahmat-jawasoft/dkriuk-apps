import { beforeEach, describe, expect, it } from 'vitest';
import { deleteOrderDraft, listOrderDrafts, saveOrderDraft } from './actions';
import { db } from './dexie';

const STORE_ID = 'toko-1';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('draft pesanan', () => {
  it('menyimpan draft lokal tanpa masuk antrean sync', async () => {
    const draft = await saveOrderDraft({
      storeId: STORE_ID,
      label: '  Bu Budi  ',
      channel: 'takeaway',
      lines: [
        {
          menu_item_id: 'menu-1',
          name: 'Ayam Goreng Krispi',
          variant_name: 'Dada',
          sambal_option: 'Sambal Bawang',
          note: '  tanpa kulit  ',
          qty: 2,
        },
      ],
    });

    expect(draft).toMatchObject({
      store_id: STORE_ID,
      label: 'Bu Budi',
      channel: 'takeaway',
      lines: [
        {
          menu_item_id: 'menu-1',
          name: 'Ayam Goreng Krispi',
          variant_name: 'Dada',
          sambal_option: 'Sambal Bawang',
          note: 'tanpa kulit',
          qty: 2,
        },
      ],
    });
    expect(await db.order_drafts.count()).toBe(1);
    expect(await db.sync_queue.count()).toBe(0);
  });

  it('menolak draft tanpa baris pesanan', async () => {
    await expect(
      saveOrderDraft({ storeId: STORE_ID, label: '', channel: 'takeaway', lines: [] }),
    ).rejects.toMatchObject({ code: 'KERANJANG_KOSONG' });
    expect(await db.order_drafts.count()).toBe(0);
  });

  it('daftar draft hanya milik toko dan terbaru lebih dulu', async () => {
    const first = await saveOrderDraft({
      storeId: STORE_ID,
      label: 'Pertama',
      channel: 'takeaway',
      lines: [{ menu_item_id: 'm1', name: 'Menu 1', variant_name: null, sambal_option: null, note: '', qty: 1 }],
    });
    const second = await saveOrderDraft({
      storeId: STORE_ID,
      label: 'Kedua',
      channel: 'shopeefood',
      lines: [{ menu_item_id: 'm2', name: 'Menu 2', variant_name: null, sambal_option: null, note: '', qty: 1 }],
    });
    await saveOrderDraft({
      storeId: 'toko-lain',
      label: 'Toko lain',
      channel: 'takeaway',
      lines: [{ menu_item_id: 'm3', name: 'Menu 3', variant_name: null, sambal_option: null, note: '', qty: 1 }],
    });
    await db.order_drafts.update(first.id, { updated_at: '2026-01-01T00:00:00.000Z' });
    await db.order_drafts.update(second.id, { updated_at: '2026-01-02T00:00:00.000Z' });

    const drafts = await listOrderDrafts(STORE_ID);

    expect(drafts.map((draft) => draft.label)).toEqual(['Kedua', 'Pertama']);
  });

  it('menghapus draft berdasarkan id', async () => {
    const draft = await saveOrderDraft({
      storeId: STORE_ID,
      label: '',
      channel: 'takeaway',
      lines: [{ menu_item_id: 'm1', name: 'Menu 1', variant_name: null, sambal_option: null, note: '', qty: 1 }],
    });

    await deleteOrderDraft(draft.id);

    expect(await db.order_drafts.count()).toBe(0);
  });
});
