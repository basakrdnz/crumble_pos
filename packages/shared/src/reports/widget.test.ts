import { describe, expect, it } from 'vitest';
import type { Category, Product, Shift, Tab, TabItem } from '../types';
import type { ReportData } from './reports';
import { formatTLShort, widgetProps } from './widget';

const base = { created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z' };
// Istanbul is UTC+3.
const at = (day: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + ((h! - 3) * 60 + m!) * 60_000).toISOString();
};
const shift = (day: string, open: string, close: string | null): Shift => ({
  ...base, id: `s-${day}`, opened_at: at(day, open), closed_at: close ? at(day, close) : null, opening_cash: 0,
  counted_cash: null, expected_cash: 0, cash_difference: null, notes: null,
});
let n = 0;
const tab = (day: string, hhmm: string, status: Tab['status'], extra: Partial<Tab> = {}): Tab => ({
  ...base, id: `t${++n}`, opened_shift_id: `s-${day}`, closed_shift_id: status === 'open' ? null : `s-${day}`, kind: 'quick',
  table_id: null, customer_name: null, status, discount_percent: null, total: null, opened_at: at(day, hhmm),
  closed_at: status === 'open' ? null : at(day, hhmm), ...extra,
});
const item = (t: Tab, productId: string, qty: number, price: number, created = t.opened_at): TabItem => ({
  ...base, created_at: created, id: `${t.id}-${productId}`, tab_id: t.id, product_id: productId, name_snapshot: productId,
  list_price: price, unit_price: price, quantity: qty, discount_percent: null, is_comp: false, note: null, voided_at: null, void_reason: null,
});
const products: Product[] = ['Latte', 'Tost', 'Su'].map((name, i) => ({
  ...base, id: name, name, category_id: 'c', price: 10000, is_active: true, sort_order: i, description: null,
  needs_price_check: false, deleted_at: null,
} as Product));
const categories: Category[] = [{ ...base, id: 'c', name: 'Kahve', sort_order: 0, deleted_at: null } as Category];

describe('widget', () => {
  it('formats whole lira', () => {
    expect(formatTLShort(1245050)).toBe('12.451 ₺');
    expect(formatTLShort(0)).toBe('0 ₺');
  });

  it('shows today like Bugün, with top sellers and the unpaid line', () => {
    const today = '2026-12-15';
    const t1 = tab(today, '10:00', 'paid', { total: 30000 });
    const t2 = tab(today, '13:00', 'paid', { total: 9000 });
    const y1 = tab('2026-12-14', '11:00', 'paid', { total: 20000 });
    const open = tab(today, '13:30', 'open', { kind: 'named', customer_name: 'Ali' });
    const items = [item(t1, 'Latte', 2, 10000), item(t1, 'Tost', 1, 10000), item(t2, 'Latte', 1, 9000), item(y1, 'Su', 1, 20000)];
    const openItems = [item(open, 'Tost', 1, 25000)];
    const pay = (t: Tab, amount: number) => ({ ...base, id: `p-${t.id}`, tab_id: t.id, shift_id: t.closed_shift_id!, method: 'card' as const, amount, paid_at: t.closed_at! });
    const report: ReportData = {
      shifts: [shift(today, '09:00', null), shift('2026-12-14', '09:00', '22:00')],
      tabs: [t1, t2, y1],
      items,
      payments: [pay(t1, 30000), pay(t2, 9000), pay(y1, 20000)],
      refunds: [],
    };
    const p = widgetProps({
      now: at(today, '14:32'),
      report,
      openTabs: [{ tab: open, total: 25000 }],
      openItems,
      catalog: { products, categories },
      openShift: report.shifts[0]!,
      recent: [],
      hideAmounts: true,
    });
    expect(p).toMatchObject({
      hidden: true,
      dayOpen: true,
      at: '14:32',
      status: "Açık · 09:00'den beri",
      revenue: '390 ₺',
      vsYesterday: '↑ %95',
      vsYesterdayUp: true,
      lastWeekLabel: 'Geçen Salı',
      sales: 2,
      perSale: '195 ₺',
      unpaid: '250 ₺',
      openTabs: 1,
      busyLabel: 'Sakin',
      note: '',
    });
    expect(p.top).toEqual([{ name: 'Latte', qty: 3 }, { name: 'Tost', qty: 1 }]);
    expect(p.hours[0]).toEqual({ x: '09', y: 0 });
    expect(p.hours.find((h) => h.x === '10')!.y).toBe(300);
    expect(p.hours.at(-1)!.x).toBe('14');
    // Plain JSON for the widget extension.
    expect(JSON.parse(JSON.stringify(p))).toEqual(p);
  });

  it('says when the day is not open yet, with yesterday', () => {
    const y1 = tab('2026-12-14', '11:00', 'paid', { total: 20000 });
    const report: ReportData = {
      shifts: [shift('2026-12-14', '09:00', '22:00')],
      tabs: [y1],
      items: [item(y1, 'Su', 1, 20000)],
      payments: [{ ...base, id: 'p', tab_id: y1.id, shift_id: y1.closed_shift_id!, method: 'cash', amount: 20000, paid_at: y1.closed_at! }],
      refunds: [],
    };
    const p = widgetProps({
      now: at('2026-12-15', '08:10'), report, openTabs: [], openItems: [], catalog: { products, categories },
      openShift: null, recent: [], hideAmounts: false,
    });
    expect(p).toMatchObject({ dayOpen: false, hidden: false, status: 'Kasa kapalı', revenue: '0 ₺', note: 'Dün 200 ₺', busyLabel: '–' });
  });
});
