import { describe, expect, it } from 'vitest';
import type { Shift, Tab, TabItem } from '../types';
import { periodSales, type ReportData } from './reports';
import {
  compareSoFar,
  daypartTops,
  heatmap,
  hourlyRevenue,
  istanbulMinute,
  openHoursByDay,
  percentChange,
  periodKpis,
  productTrends,
  weekdayIndex,
} from './analytics';

const base = { created_at: '2026-11-01T00:00:00.000Z', updated_at: '2026-11-01T00:00:00.000Z' };
// Istanbul is UTC+3: "10:30" local on a day = 07:30Z.
const at = (day: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + ((h! - 3) * 60 + m!) * 60_000).toISOString();
};
let n = 0;
const sale = (day: string, hhmm: string, total: number, extra: Partial<Tab> = {}): Tab => ({
  ...base, id: `t${++n}`, opened_shift_id: 's', closed_shift_id: 's', kind: 'quick', table_id: null, customer_name: null,
  status: 'paid', discount_percent: null, total, opened_at: at(day, hhmm), closed_at: at(day, hhmm), ...extra,
});
const shift = (day: string, open: string, close: string | null): Shift => ({
  ...base, id: `s-${day}`, opened_at: at(day, open), closed_at: close ? at(day, close) : null, opening_cash: 0,
  counted_cash: null, expected_cash: 0, cash_difference: null, notes: null,
});
const item = (tab: Tab, productId: string, qty: number, price: number): TabItem => ({
  ...base, created_at: tab.opened_at, id: `${tab.id}-${productId}`, tab_id: tab.id, product_id: productId, name_snapshot: productId, list_price: price,
  unit_price: price, quantity: qty, discount_percent: null, is_comp: false, note: null, voided_at: null, void_reason: null,
});

/** Each tab with one line worth its total; a paid tab is paid in full at its closing time. */
const asData = (tabs: Tab[]) => ({
  tabs,
  items: tabs.map((t) => item(t, 'p', 1, t.total ?? 0)),
  payments: tabs
    .filter((t) => t.status === 'paid')
    .map((t) => ({ ...base, id: `p-${t.id}`, tab_id: t.id, shift_id: 's', method: 'card' as const, amount: t.total ?? 0, paid_at: t.closed_at! })),
});

describe('analytics basics', () => {
  it('weeks start on Monday and minutes are Istanbul time', () => {
    expect(weekdayIndex('2026-11-02')).toBe(0); // Pazartesi
    expect(weekdayIndex('2026-11-08')).toBe(6); // Pazar
    expect(istanbulMinute(at('2026-11-02', '14:32'))).toBe(14 * 60 + 32);
    expect(percentChange(115, 100)).toBe(15);
    expect(percentChange(5, 0)).toBeNull();
  });
});

describe('Bugün: so far vs yesterday and last week (same rules as Raporlar)', () => {
  // One shift per day (`s-<day>`); a sale is a tab paid in full in that day's shift.
  const shiftSale = (shiftDay: string, payDay: string, hhmm: string, total: number, extra: Partial<Tab> = {}): Tab =>
    sale(payDay, hhmm, total, { opened_shift_id: `s-${shiftDay}`, closed_shift_id: `s-${shiftDay}`, ...extra });
  const build = (shifts: Shift[], tabs: Tab[], refunds: ReportData['refunds'] = []): ReportData => ({
    shifts,
    tabs,
    items: tabs.map((t) => item(t, 'p', 1, t.total ?? 0)),
    payments: tabs
      .filter((t) => t.status === 'paid')
      .map((t) => ({ ...base, id: `p-${t.id}`, tab_id: t.id, shift_id: t.closed_shift_id!, method: 'card' as const, amount: t.total ?? 0, paid_at: t.closed_at! })),
    refunds,
  });
  const days = ['2026-11-04', '2026-11-03', '2026-10-28'].map((d) => shift(d, '08:00', d === '2026-11-04' ? null : '23:00'));

  it('compares up to the same time of day', () => {
    const tabs = [
      shiftSale('2026-11-04', '2026-11-04', '09:00', 10000), // today
      shiftSale('2026-11-04', '2026-11-04', '14:00', 5000),
      shiftSale('2026-11-03', '2026-11-03', '10:00', 12000), // yesterday, before 14:32
      shiftSale('2026-11-03', '2026-11-03', '18:00', 90000), // yesterday, later: not counted
      shiftSale('2026-10-28', '2026-10-28', '11:00', 20000), // last Wednesday
      shiftSale('2026-11-04', '2026-11-04', '13:00', 7000, { status: 'void' }),
    ];
    const data = build(days, tabs);
    const c = compareSoFar(data, at('2026-11-04', '14:32'));
    expect(c.today).toMatchObject({ revenue: 15000, sales: 2 });
    expect(c.today).toEqual(periodSales({ ...data, shifts: [days[0]!] }));
    expect(c.yesterday).toMatchObject({ revenue: 12000, sales: 1 });
    expect(c.lastWeek).toMatchObject({ revenue: 20000, sales: 1 });
    expect(c.vsYesterday).toBe(25);
    expect(c.vsLastWeek).toBe(-25);
    expect(hourlyRevenue(data, '2026-11-04')[9]).toBe(10000);
  });

  it('uses Raporlar rules: refunds out, a payment after midnight stays with its shift', () => {
    const late = shift('2026-11-03', '08:00', null);
    const yesterday = { ...late, closed_at: at('2026-11-04', '01:00') }; // ran past midnight
    const tabs = [
      shiftSale('2026-11-03', '2026-11-03', '10:00', 12000),
      shiftSale('2026-11-03', '2026-11-04', '00:30', 8000), // paid after midnight, yesterday's shift
      shiftSale('2026-11-04', '2026-11-04', '09:00', 10000),
    ];
    const refund = { ...base, id: 'r1', tab_id: tabs[0]!.id, tab_item_id: null, shift_id: 's-2026-11-03', method: 'card' as const, amount: 2000, reason: null, created_at: at('2026-11-03', '11:00') };
    const data = build([yesterday, days[0]!], tabs, [refund]);
    const c = compareSoFar(data, at('2026-11-04', '23:00'));
    // Up to yesterday 23:00: the refund is out, the 00:30 payment not yet in.
    expect(c.yesterday.revenue).toBe(12000 - 2000);
    expect(c.yesterday).toEqual(periodSales({ ...data, shifts: [yesterday] }, at('2026-11-03', '23:01')));
    // The 00:30 payment is not today's ciro: it belongs to yesterday's shift.
    expect(c.today).toMatchObject({ revenue: 10000, sales: 1 });
  });

  it("a payment written to an earlier shift counts on that shift's day (Cimnastik, 2026-12-01)", () => {
    const moved = shiftSale('2026-11-03', '2026-11-03', '22:59', 165000);
    const c = compareSoFar(build(days, [moved, shiftSale('2026-11-04', '2026-11-04', '10:00', 5000)]), at('2026-11-04', '23:30'));
    expect(c.yesterday.revenue).toBe(165000);
    expect(c.today.revenue).toBe(5000);
  });

  it('an open tab counts when it is paid, not before (2026-11-23)', () => {
    const open = shiftSale('2026-11-04', '2026-11-04', '10:00', 0, { kind: 'table', status: 'open', closed_shift_id: null, closed_at: null, total: null });
    const data: ReportData = { shifts: [days[0]!], tabs: [open], items: [item(open, 'latte', 1, 21500)], payments: [], refunds: [] };
    expect(compareSoFar(data, at('2026-11-04', '12:00')).today).toMatchObject({ revenue: 0, sales: 0 });
    const paidTab = { ...open, status: 'paid' as const, closed_shift_id: 's-2026-11-04', total: 21500, closed_at: at('2026-11-04', '13:10') };
    const paid: ReportData = {
      ...data,
      tabs: [paidTab],
      payments: [{ ...base, id: 'p', tab_id: open.id, shift_id: 's-2026-11-04', method: 'cash' as const, amount: 21500, paid_at: at('2026-11-04', '13:10') }],
    };
    expect(compareSoFar(paid, at('2026-11-04', '14:00')).today).toMatchObject({ revenue: 21500, sales: 1 });
    // The hour chart follows the order (2026-12-30): the latte was ordered at
    // 10:00, open or paid; the 13:10 payment does not move it.
    expect(hourlyRevenue(paid, '2026-11-04')[13]).toBe(0);
    expect(hourlyRevenue(paid, '2026-11-04')[10]).toBe(21500);
    expect(hourlyRevenue(data, '2026-11-04')[10]).toBe(21500);
  });
});

describe('Saatler: heatmap from shift hours', () => {
  it('averages only over days the cafe was open in that hour', () => {
    // Two Mondays: open 09–12 and 09–17; Tuesday open 10–11.
    const shifts = [shift('2026-11-02', '09:00', '12:00'), shift('2026-11-09', '09:00', '17:00'), shift('2026-11-03', '10:00', '11:30')];
    expect([...openHoursByDay(shifts, at('2026-11-10', '00:00')).get('2026-11-02')!].sort((a, b) => a - b)).toEqual([9, 10, 11]);
    const tabs = [
      sale('2026-11-02', '09:10', 10000),
      sale('2026-11-09', '09:20', 30000),
      sale('2026-11-09', '16:30', 4000),
      sale('2026-11-03', '10:15', 2000),
    ];
    const h = heatmap({ ...asData(tabs), shifts }, shifts, '2026-11-02', '2026-11-09', at('2026-11-10', '00:00'));
    expect(h.cells[0]![9]).toEqual({ revenue: 20000, sales: 1, days: 2 }); // (10000 + 30000) / 2 Mondays
    expect(h.cells[0]![16]).toEqual({ revenue: 4000, sales: 1, days: 1 }); // open only on one Monday
    expect(h.cells[0]![8]).toBeNull(); // never open
    expect(h.cells[1]![10]).toEqual({ revenue: 2000, sales: 1, days: 1 });
    expect([h.fromHour, h.toHour]).toEqual([9, 16]);
    expect(h.busiest).toMatchObject({ weekday: 0, hour: 9 });
    expect(h.quietest!.revenue).toBe(0);
  });
});

describe('Kıyas and Ürünler', () => {
  it('computes basket and discount rate', () => {
    const tabs = [
      sale('2026-11-02', '12:00', 20000),
      sale('2026-11-02', '13:00', 10000, { kind: 'table', opened_at: at('2026-11-02', '12:20') }),
    ];
    const shifts = [shift('2026-11-02', '08:00', '22:00')];
    void shifts;
    expect(periodKpis({ revenue: 30000, discount: 1000, void: 500, salesCount: 2 })).toEqual({
      revenue: 30000, sales: 2, avgBasket: 15000, discountPermille: 32, void: 500,
    });
  });

  it('shows product change vs the previous period and daypart best sellers', () => {
    const now1 = sale('2026-11-09', '09:00', 0, { closed_shift_id: 's-2026-11-09' });
    const now2 = sale('2026-11-09', '19:00', 0, { closed_shift_id: 's-2026-11-09' });
    const old = sale('2026-11-02', '09:00', 0, { closed_shift_id: 's-2026-11-02' });
    const catalog = {
      products: [
        { id: 'latte', name: 'Cafe Latte', category_id: 'c' },
        { id: 'tost', name: 'Kaşarlı Tost', category_id: 'c' },
      ],
      categories: [{ id: 'c', name: 'Kahve', sort_order: 0 }],
    };
    const current = { shifts: [shift('2026-11-09', '08:00', '22:00')], tabs: [now1, now2], items: [item(now1, 'latte', 2, 21500), item(now2, 'tost', 1, 25000)] };
    const previous = { shifts: [shift('2026-11-02', '08:00', '22:00')], tabs: [old], items: [item(old, 'latte', 1, 21500)] };
    const trends = productTrends(current, previous, catalog);
    expect(trends.find((t) => t.productId === 'latte')).toMatchObject({ revenue: 43000, change: 100 });
    expect(trends.find((t) => t.productId === 'tost')!.change).toBeNull(); // new
    const parts = daypartTops(current, catalog);
    expect(parts.find((p) => p.id === 'morning')!.top).toEqual([{ name: 'Cafe Latte', quantity: 2 }]);
    expect(parts.find((p) => p.id === 'evening')!.top).toEqual([{ name: 'Kaşarlı Tost', quantity: 1 }]);
  });
});
