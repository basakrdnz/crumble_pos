import { describe, expect, it } from 'vitest';
import type { Payment, Refund, Shift, Tab, TabItem } from '../types';
import { formatTL } from '../money';
import { addDays, dayBounds, daysBetween, istanbulDay, istanbulHour, monthStart, weekStart } from './dates';
import { ciroSplit } from './carried';
import { hourlyActivity, periodSales, periodTotals, productReport, revenueSeries, summarizeShift } from './reports';

describe('dates (Europe/Istanbul, UTC+3)', () => {
  it('maps UTC timestamps to Istanbul days and hours', () => {
    expect(istanbulDay('2026-11-01T20:59:59Z')).toBe('2026-11-01');
    expect(istanbulDay('2026-11-01T21:00:00Z')).toBe('2026-11-02'); // 00:00 in Istanbul
    expect(istanbulHour('2026-11-01T05:30:00Z')).toBe(8);
  });

  it('gives day bounds in UTC', () => {
    expect(dayBounds('2026-11-02')).toEqual({ start: '2026-11-01T21:00:00.000Z', end: '2026-11-02T21:00:00.000Z' });
  });

  it('does week/month/day arithmetic', () => {
    expect(weekStart('2026-11-05')).toBe('2026-11-02'); // Thursday -> Monday
    expect(weekStart('2026-11-08')).toBe('2026-11-02'); // Sunday -> Monday
    expect(monthStart('2026-11-18')).toBe('2026-11-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-11-29', '2026-12-01')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01']);
  });
});

const T = '2026-11-02T06:00:00.000Z';
const base = { created_at: T, updated_at: T };
const shift = (id: string, opened_at: string, extra: Partial<Shift> = {}): Shift => ({
  ...base, id, opened_at, closed_at: null, opening_cash: 50000, counted_cash: null, expected_cash: null, cash_difference: null, notes: null, ...extra,
});
const tab = (id: string, shiftId: string, extra: Partial<Tab> = {}): Tab => ({
  ...base, id, opened_shift_id: shiftId, closed_shift_id: shiftId, kind: 'quick', table_id: null, customer_name: null,
  status: 'paid', discount_percent: null, total: 0, opened_at: T, closed_at: T, ...extra,
});
const item = (id: string, tabId: string, productId: string, price: number, extra: Partial<TabItem> = {}): TabItem => ({
  ...base, id, tab_id: tabId, product_id: productId, name_snapshot: productId, list_price: price, unit_price: price, quantity: 1,
  discount_percent: null, is_comp: false, note: null, voided_at: null, void_reason: null, ...extra,
});
const payment = (id: string, tabId: string, shiftId: string, method: 'cash' | 'card', amount: number): Payment => ({
  ...base, id, tab_id: tabId, shift_id: shiftId, method, amount, paid_at: T,
});

function data() {
  const s1 = shift('s1', '2026-11-02T05:00:00.000Z', { closed_at: '2026-11-02T20:00:00.000Z' });
  const s2 = shift('s2', '2026-11-03T05:00:00.000Z');
  const tabs = [
    tab('t1', 's1', { total: 43000, closed_at: '2026-11-02T06:10:00.000Z' }), // 09:10
    tab('t2', 's1', { total: 19350, closed_at: '2026-11-02T06:40:00.000Z' }), // 09:40
    tab('t3', 's2', { kind: 'table', total: 30600, discount_percent: 10, closed_at: '2026-11-03T09:05:00.000Z' }), // 12:05
    tab('t4', 's2', { kind: 'named', customer_name: 'Ali', status: 'void', total: null }),
  ];
  const items = [
    item('i1', 't1', 'latte', 21500, { quantity: 2 }),
    item('i2', 't2', 'latte', 21500, { discount_percent: 10 }),
    item('i3', 't2', 'cay', 6500, { is_comp: true }),
    item('i4', 't3', 'tost', 25000, { created_at: '2026-11-03T09:00:00.000Z' }),
    item('i5', 't3', 'latte', 9000, { list_price: 21500, created_at: '2026-11-03T09:00:00.000Z' }),
    item('i6', 't3', 'cay', 6500, { voided_at: T, created_at: '2026-11-03T09:00:00.000Z' }),
    item('i7', 't4', 'latte', 21500, { created_at: '2026-11-03T09:00:00.000Z' }),
  ];
  const payments = [
    payment('p1', 't1', 's1', 'cash', 43000),
    payment('p2', 't2', 's1', 'card', 19350),
    { ...payment('p3', 't3', 's2', 'card', 30600), paid_at: '2026-11-03T09:05:00.000Z' },
  ];
  const refunds: Refund[] = [{ ...base, created_at: '2026-11-03T10:00:00.000Z', id: 'r1', tab_id: 't1', tab_item_id: null, shift_id: 's2', amount: 1000, method: 'cash', reason: null }];
  return { shifts: [s1, s2], tabs, items, payments, refunds };
}

describe('reports', () => {
  it('summarizes a shift like the POS does', () => {
    const d = data();
    expect(summarizeShift(d.shifts[1]!, d)).toMatchObject({ cardSales: 30600, cashRefunds: 1000, salesCount: 1, voidTotal: 6500 + 21500 });
  });

  it('totals a period (ciro = money taken − refunds)', () => {
    expect(periodTotals(data())).toEqual({
      revenue: 43000 + 19350 + 30600 - 1000,
      collected: 43000 + 19350 + 30600 - 1000,
      cash: 42000,
      card: 49950,
      refunds: 1000,
      salesCount: 3,
      discount: 2150 + 3400,
      comp: 6500,
      void: 28000,
      priceChange: 12500,
    });
  });

  it('builds day / week series by shift opening day', () => {
    const days = revenueSeries(data(), 'day');
    expect(days.map((p) => [p.key, p.totals.revenue])).toEqual([
      ['2026-11-02', 62350],
      ['2026-11-03', 29600],
    ]);
    expect(revenueSeries(data(), 'week').map((p) => [p.key, p.totals.revenue])).toEqual([['2026-11-02', 91950]]);
    expect(revenueSeries(data(), 'month')[0]!.key).toBe('2026-11-01');
  });

  it('a week-long tab counts on the day it is paid, all of it; unpaid it is in no day (2026-11-23)', () => {
    const days = ['2026-11-16', '2026-11-17', '2026-11-20'].map((d, i) =>
      shift(`w${i}`, `${d}T06:00:00.000Z`, { closed_at: `${d}T20:00:00.000Z` }),
    );
    // Masa 1: latte on Monday, tost on Tuesday, %10 off, paid by card on Friday.
    const t = tab('w', 'w0', { kind: 'table', closed_shift_id: 'w2', total: 41850, discount_percent: 10, closed_at: '2026-11-20T15:00:00.000Z' });
    const items = [
      item('a', 'w', 'latte', 21500, { created_at: '2026-11-16T07:00:00.000Z' }),
      item('b', 'w', 'tost', 25000, { created_at: '2026-11-17T08:00:00.000Z' }),
    ];
    const pay = { ...payment('wp', 'w', 'w2', 'card', 41850), paid_at: '2026-11-20T15:00:00.000Z' };
    const d = { shifts: days, tabs: [t], items, payments: [pay], refunds: [] };
    expect(revenueSeries(d, 'day').map((p) => [p.key, p.totals.revenue, p.totals.salesCount])).toEqual([
      ['2026-11-16', 0, 0],
      ['2026-11-17', 0, 0],
      ['2026-11-20', 41850, 1],
    ]);
    // Its products count on the days they were ordered (2026-12-30), not on
    // Friday; over the whole week they are all there.
    const friday = { ...d, shifts: [days[2]!] };
    expect(productReport(friday, [], []).totalRevenue).toBe(0);
    expect(productReport(d, [], []).totalRevenue).toBe(41850);
    expect(periodSales(friday)).toMatchObject({ revenue: 41850, sales: 0 });
    // Friday's ciro is all money for earlier orders.
    expect(ciroSplit(friday, { tabs: [t], items, payments: [pay] })).toMatchObject({ fresh: 0, carried: 41850, tabs: [{ amount: 41850, since: '2026-11-16' }] });
    // A tost ordered on Friday on the same tab: that part is Friday's own.
    const tost = item('c', 'w', 'tost', 25000, { created_at: '2026-11-20T09:00:00.000Z' });
    const more = { ...friday, items: [...items, tost], payments: [{ ...pay, amount: 64350 }] };
    expect(ciroSplit(more, { tabs: [t], items: [...items, tost], payments: more.payments })).toMatchObject({ fresh: 64350 - 41850, carried: 41850 });
    expect(productReport(more, [], []).products.map((r) => [r.productId, r.quantity])).toEqual([['tost', 1]]);
    // Before it is paid, nothing counts yet.
    const open = { ...d, tabs: [{ ...t, status: 'open' as const, closed_shift_id: null, total: null, closed_at: null }], payments: [] };
    expect(periodTotals(open)).toMatchObject({ revenue: 0, salesCount: 0 });
  });

  it('periodSales: the whole period equals periodTotals; a cutoff keeps only what came before it', () => {
    const d = data();
    const t = periodTotals(d);
    expect(periodSales(d)).toMatchObject({ revenue: t.revenue, sales: t.salesCount });
    // Before 2026-11-03 07:00Z: only day 1 (t1 + t2) and no refund yet.
    expect(periodSales(d, '2026-11-03T07:00:00.000Z')).toMatchObject({ revenue: 43000 + 19350, sales: 2 });
  });

  it('counts sales per Istanbul hour', () => {
    const hours = hourlyActivity(data());
    expect(hours[9]).toEqual({ hour: 9, sales: 2, revenue: 62350 });
    // t3's lines were taken at 12:00 Istanbul.
    expect(hours[12]).toEqual({ hour: 12, sales: 1, revenue: 30600 });
    expect(hours.reduce((n, h) => n + h.sales, 0)).toBe(3);
  });

  it('reports units and revenue per product and category', () => {
    const report = productReport(
      data(),
      [
        { id: 'latte', name: 'Cafe Latte', category_id: 'kahve' },
        { id: 'cay', name: 'Bardak Çay', category_id: 'kahve' },
        { id: 'tost', name: 'Kaşarlı Tost', category_id: 'yemek' },
      ],
      [
        { id: 'yemek', name: 'Yemek', sort_order: 10 },
        { id: 'kahve', name: 'Kahve', sort_order: 0 },
      ],
    );
    // Products carry their share of the cart discount (kullanıcı 2026-12-12).
    expect(report.products.map((p) => [p.name, p.quantity, p.revenue, p.discount, p.compQuantity])).toEqual([
      ['Cafe Latte', 4, 43000 + 19350 + 9000 - 900, 900, 0],
      ['Kaşarlı Tost', 1, 25000 - 2500, 2500, 0],
      ['Bardak Çay', 0, 0, 0, 1],
    ]);
    expect(report.categories.map((c) => [c.name, c.quantity, c.revenue])).toEqual([
      ['Kahve', 4, 70450],
      ['Yemek', 1, 22500],
    ]);
    expect(report.cartDiscount).toBe(3400);
    // The total is what the tabs paid: products already net of the cart discount.
    expect(report.totalRevenue).toBe(71350 + 25000 - 3400);
  });
});

describe('periodStatement (rapor dökümü)', () => {
  it('has the same numbers as the screen and says what it is compared with', async () => {
    const { periodStatement } = await import('./periodStatement');
    const d = data();
    const s = periodStatement({
      title: '2 – 3 Kasım',
      prevLabel: 'Önceki 2 gün (31 Ekim – 1 Kasım)',
      before: null,
      cur: d,
      catalog: { products: [], categories: [] },
      now: '2026-11-03T12:00:00.000Z',
      from: '2026-11-02',
      to: '2026-11-03',
    });
    const t = periodTotals(d);
    expect(s.html).toContain('Rapor · 2 – 3 Kasım');
    expect(s.html).toContain(formatTL(t.revenue));
    expect(s.html).toContain('karşılaştıracak veri yok');
    expect(s.html).toContain('2 Kasım Pazartesi');
    expect(s.fileName).toBe('Crumble-rapor-2026-11-02_2026-11-03');
    expect(s.html).not.toContain('Hesaba yazılan');
    const withAccount = periodStatement({
      title: '3 Kasım',
      prevLabel: null,
      before: null,
      cur: d,
      catalog: { products: [], categories: [] },
      account: { open: [{ label: 'Masa 5', quantity: 2, amount: 30000 }], later: [{ label: 'Ali', quantity: 1, amount: 5000, paid: '4 Kas' }], products: [{ productId: 'zz', name: 'Filtre Kahve', quantity: 5 }] },
      now: '2026-11-03T12:00:00.000Z',
      from: '2026-11-03',
      to: '2026-11-03',
    }).html;
    expect(withAccount).toContain('Ödemesi alınmayan satışlar');
    expect(withAccount).toContain('Filtre Kahve');
    expect(withAccount).toContain('+5');
    expect(withAccount).toContain('ödemesi alınmayanlarla beraber');
    expect(withAccount).toContain('Masa 5 · 2 ürün');
    expect(withAccount).toContain('Ali · 1 ürün · 4 Kas ödendi');
    expect(withAccount).toContain(formatTL(30000));
  });
});

describe('unpaidSince (Bugün: açık hesaplara eklenen, henüz ciro değil)', () => {
  it('counts today\'s lines on tabs still open, not paid, cancelled or older ones', async () => {
    const { unpaidSince } = await import('./reports');
    const base = { created_at: '', updated_at: '', name_snapshot: 'x', product_id: 'p', discount_percent: null, is_comp: false, note: null, voided_at: null, void_reason: null };
    const line = (id: string, tab: string, at: string, price: number, qty = 1, extra = {}) =>
      ({ ...base, id, tab_id: tab, created_at: at, list_price: price, unit_price: price, quantity: qty, ...extra }) as TabItem;
    const tabs = [
      { id: 'open1', status: 'open' as const },
      { id: 'open2', status: 'open' as const },
      { id: 'paid', status: 'paid' as const },
    ];
    const items = [
      line('a', 'open1', '2026-12-13T08:00:00Z', 21500, 2), // today
      line('b', 'open1', '2026-12-12T15:00:00Z', 9000), // yesterday: not today's
      line('c', 'open2', '2026-12-13T09:00:00Z', 25000),
      line('d', 'open2', '2026-12-13T09:05:00Z', 6500, 1, { voided_at: '2026-12-13T09:06:00Z' }), // removed
      line('e', 'paid', '2026-12-13T07:00:00Z', 11000), // paid: already ciro
    ];
    expect(unpaidSince(tabs, items, '2026-12-12T21:00:00Z')).toEqual({ amount: 43000 + 25000, items: 3, tabs: 2 });
  });
});

describe('voidDetails', () => {
  it('lists what makes up the İptal total', async () => {
    const { voidDetails } = await import('./voids');
    const d = data();
    expect(voidDetails(d).total).toBe(periodTotals(d).void);
    expect(voidDetails(d).entries.map((e) => [e.tab.id, e.cancelled, e.amount])).toEqual([['t4', true, 21500], ['t3', false, 6500]]);
  });
});
