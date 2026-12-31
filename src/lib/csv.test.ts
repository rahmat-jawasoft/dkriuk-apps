import { describe, expect, it } from 'vitest';
import type { Expense, Order, OrderLineItem } from '../types/models';
import { calculateFinanceSummary, summarizeSales } from './calculations';
import { buildReportCsv, reportFileName, sanitizeCsvCell, toCsv, toCsvCell } from './csv';
import { getCustomRange } from './format';

describe('sanitizeCsvCell (CSV Formula Injection Guard)', () => {
  it("sel =SUM(A1) menjadi '=SUM(A1)", () => {
    expect(sanitizeCsvCell('=SUM(A1)')).toBe("'=SUM(A1)");
  });

  it("sel -5 menjadi '-5", () => {
    expect(sanitizeCsvCell('-5')).toBe("'-5");
  });

  it('sel Ayam tetap', () => {
    expect(sanitizeCsvCell('Ayam')).toBe('Ayam');
  });

  it('memberi awalan pada semua karakter berbahaya: = + - @ tab enter', () => {
    for (const text of ['=1+1', '+62812', '-cmd', '@SUM(A1)', '\t=1+1', '\r=1+1']) {
      expect(sanitizeCsvCell(text)).toBe(`'${text}`);
    }
  });

  it('karakter itu di tengah teks tidak diubah, begitu juga teks kosong', () => {
    expect(sanitizeCsvCell('Es Teh - Manis')).toBe('Es Teh - Manis');
    expect(sanitizeCsvCell('a=b')).toBe('a=b');
    expect(sanitizeCsvCell('')).toBe('');
  });

  it('nilai bertipe number ditulis apa adanya (angka negatif tetap angka)', () => {
    expect(sanitizeCsvCell(15000)).toBe('15000');
    expect(sanitizeCsvCell(-5000)).toBe('-5000');
    expect(sanitizeCsvCell(Number.NaN)).toBe('');
  });
});

describe('toCsvCell & toCsv', () => {
  it('mengapit dengan tanda kutip jika berisi koma, tanda kutip, atau baris baru', () => {
    expect(toCsvCell('Ayam, Nasi')).toBe('"Ayam, Nasi"');
    expect(toCsvCell('Sambal "Gila"')).toBe('"Sambal ""Gila"""');
    expect(toCsvCell('baris 1\nbaris 2')).toBe('"baris 1\nbaris 2"');
    expect(toCsvCell('Ayam')).toBe('Ayam');
  });

  it('sanitasi dilakukan sebelum pengapitan', () => {
    expect(toCsvCell('=HYPERLINK("http://x","klik")')).toBe('"\'=HYPERLINK(""http://x"",""klik"")"');
  });

  it('baris dipisah CRLF dan baris kosong tetap ada', () => {
    expect(toCsv([['a', 1], [], ['b', -2]])).toBe('a,1\r\n\r\nb,-2');
  });
});

describe('buildReportCsv', () => {
  const item = (fields: Partial<OrderLineItem> & Pick<OrderLineItem, 'name' | 'qty' | 'unit_price'>): OrderLineItem => ({
    cart_key: fields.name,
    menu_item_id: fields.name,
    variant_name: null,
    sambal_option: null,
    note: '',
    unit_hpp: 0,
    subtotal_revenue: fields.qty * fields.unit_price,
    subtotal_hpp: 0,
    stock_links: [],
    ...fields,
  });
  const order = (fields: Partial<Order> & Pick<Order, 'id' | 'order_number' | 'total_revenue'>): Order => ({
    store_id: 'toko-1',
    shift_id: 'shift-1',
    channel: 'dine_in',
    payment_method: 'cash',
    items: [],
    total_hpp: 0,
    commission_amount: 0,
    cash_received: 0,
    change_amount: 0,
    status: 'completed',
    void_reason: null,
    cashier_name: 'Budi',
    created_at: '2026-12-04T03:00:00.000Z',
    updated_at: '2026-12-04T03:00:00.000Z',
    ...fields,
  });

  const orders: Order[] = [
    order({
      id: 'o1',
      order_number: 'AG-261204-001',
      total_revenue: 28000,
      total_hpp: 15500,
      cash_received: 50000,
      change_amount: 22000,
      items: [
        item({ name: 'Ayam Goreng Krispi', qty: 2, unit_price: 12000, variant_name: 'Dada', sambal_option: 'Sambal Bawang', note: 'sambal dipisah' }),
        item({ name: 'Es Teh Manis', qty: 1, unit_price: 4000 }),
      ],
    }),
    order({
      id: 'o2',
      order_number: 'AG-261204-002',
      channel: 'gofood',
      payment_method: 'ojol',
      total_revenue: 50000,
      total_hpp: 20000,
      commission_amount: 10000,
      cashier_name: '=cmd|calc',
      items: [item({ name: '@Promo', qty: 2, unit_price: 25000 })],
    }),
    order({
      id: 'o3',
      order_number: 'AG-261204-003',
      total_revenue: 99000,
      status: 'voided',
      void_reason: '-salah, input',
      created_at: '2026-12-03T22:00:00.000Z',
    }),
  ];
  const expenses: Expense[] = [
    {
      id: 'e1',
      store_id: 'toko-1',
      shift_id: 'shift-1',
      category: 'operasional',
      title: '+Gas LPG 3kg',
      amount: 25000,
      paid_from_drawer: true,
      created_by: 'Budi',
      created_at: '2026-12-04T04:30:00.000Z',
      updated_at: '2026-12-04T04:30:00.000Z',
    },
  ];
  const range = getCustomRange(new Date(2026, 11, 1), new Date(2026, 11, 4));
  const csv = buildReportCsv({
    storeName: 'Dkriuk Fried Chicken Cilincing',
    range,
    summary: calculateFinanceSummary(orders, expenses),
    breakdown: summarizeSales(orders),
    orders,
    expenses,
  });
  const lines = csv.split('\r\n');

  it('memuat nama toko, periode, dan ringkasan keuangan', () => {
    expect(lines.slice(0, 2)).toEqual(['Laporan,Dkriuk Fried Chicken Cilincing', 'Periode,2026-12-01 s.d. 2026-12-04']);
    expect(lines).toContain('Omzet Kotor,78000');
    expect(lines).toContain('Total Modal (HPP),35500');
    expect(lines).toContain('Untung Kotor,42500');
    expect(lines).toContain('Potongan Komisi Ojol,10000');
    expect(lines).toContain('Beban Operasional,25000');
    expect(lines).toContain('Estimasi Untung Bersih,7500');
    expect(lines).toContain('Pesanan Selesai,2');
    expect(lines).toContain('Pesanan Dibatalkan,1');
  });

  it('memuat rekap per cara bayar dan per saluran', () => {
    expect(lines).toContain('Tunai,1,28000');
    expect(lines).toContain('Ojol,1,50000');
    expect(lines).toContain('QRIS,0,0');
    expect(lines).toContain('Makan Sini,1,28000');
    expect(lines).toContain('GoFood,1,50000');
  });

  it('satu baris per transaksi dengan tanggal lokal dan ringkasan item', () => {
    expect(lines).toContain(
      'AG-261204-001,2026-12-04 10:00,Makan Sini,Tunai,Selesai,Budi,"2x Ayam Goreng Krispi (Dada, Sambal Bawang) [sambal dipisah]; 1x Es Teh Manis",28000,15500,0,50000,22000,',
    );
  });

  it('menandai pesanan dengan saus lebih pada ringkasan item', () => {
    const sausOrder = order({
      id: 'order-saus',
      order_number: 'AG-261204-004',
      total_revenue: 4000,
      extra_sauce: true,
      items: [item({ name: 'Es Teh Manis', qty: 1, unit_price: 4000 })],
    });
    const sausCsv = buildReportCsv({
      storeName: 'Dkriuk',
      range,
      summary: calculateFinanceSummary([sausOrder], []),
      breakdown: summarizeSales([sausOrder]),
      orders: [sausOrder],
      expenses: [],
    });

    expect(sausCsv).toContain('1x Es Teh Manis [Saus Lebih]');
  });

  it('pesanan dibatalkan tetap tercatat dengan alasannya, dan jam 05.00 WIB tidak mundur ke hari kemarin', () => {
    expect(lines).toContain("AG-261204-003,2026-12-04 05:00,Makan Sini,Tunai,Dibatalkan,Budi,,99000,0,0,0,0,\"'-salah, input\"");
  });

  it('teks dari pengguna yang diawali = + - @ diberi awalan tanda petik', () => {
    expect(lines).toContain("AG-261204-002,2026-12-04 10:00,GoFood,Ojol,Selesai,'=cmd|calc,2x @Promo,50000,20000,10000,0,0,");
    expect(lines).toContain("2026-12-04 11:30,'+Gas LPG 3kg,Operasional,25000,Ya,Budi");
    for (const line of lines) {
      for (const cell of line.split(',')) expect(cell).not.toMatch(/^"?[=+@]/);
    }
  });

  it('nama file memakai tanggal lokal rentangnya', () => {
    expect(reportFileName(range)).toBe('laporan-kiosku-261201-261204.csv');
    expect(reportFileName(getCustomRange(new Date(2026, 11, 4), new Date(2026, 11, 4)))).toBe('laporan-kiosku-261204.csv');
  });

  it('pesanan ShopeeFood masuk ojol dan saluran ShopeeFood, bukan tunai', () => {
    const shopeeOrder = order({
      id: 'o-shopee',
      order_number: 'AG-261204-004',
      channel: 'shopeefood',
      payment_method: 'cash',
      total_revenue: 30000,
      cashier_name: 'Rina',
    });
    const shopeeLines = buildReportCsv({
      storeName: 'Dkriuk',
      range,
      summary: calculateFinanceSummary([shopeeOrder], []),
      breakdown: summarizeSales([shopeeOrder]),
      orders: [shopeeOrder],
      expenses: [],
    }).split('\r\n');

    expect(shopeeLines).toContain('Tunai,0,0');
    expect(shopeeLines).toContain('Ojol,1,30000');
    expect(shopeeLines).toContain('ShopeeFood,1,30000');
    expect(shopeeLines).toContain(
      'AG-261204-004,2026-12-04 10:00,ShopeeFood,Ojol,Selesai,Rina,,30000,0,0,0,0,',
    );
  });
});
