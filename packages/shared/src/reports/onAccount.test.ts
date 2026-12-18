import { describe, expect, it } from 'vitest';
import type { Shift, Tab, TabItem } from '../types';
import { onAccount } from './onAccount';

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
describe('onAccount', () => {
  it('collects lines added in the period whose tab is open or paid later', () => {
    const day = '2026-12-15';
    const next = '2026-12-16';
    const s = shift(day, '09:00', '22:00');
    const paidToday = tab(day, '10:00', 'paid');
    const open = tab(day, '11:00', 'open', { kind: 'named', customer_name: 'Ali' });
    const later = tab(day, '12:00', 'paid', { kind: 'named', customer_name: 'Ayşe', closed_shift_id: `s-${next}`, closed_at: at(next, '10:00') });
    const voided = tab(day, '13:00', 'void');
    const oldOpen = tab('2026-12-10', '10:00', 'open');
    const items = [
      item(paidToday, 'Latte', 1, 10000),
      item(open, 'Tost', 2, 15000),
      { ...item(open, 'Su', 1, 5000), voided_at: at(day, '11:30') },
      item(later, 'Latte', 1, 12000),
      item(later, 'Su', 1, 3000, at(next, '09:30')),
      item(voided, 'Tost', 1, 15000),
      item(oldOpen, 'Latte', 1, 10000),
      item(open, 'Latte', 1, 10000, at(next, '09:30')),
    ];
    const r = onAccount([s], [paidToday, open, later, voided, oldOpen], items, at(next, '12:00'));
    expect(r.open.amount).toBe(30000);
    expect(r.open.quantity).toBe(2);
    expect(r.open.tabs.map((t) => t.tab.id)).toEqual([open.id]);
    expect(r.later.amount).toBe(12000);
    expect(r.later.tabs.map((t) => t.tab.id)).toEqual([later.id]);
    expect(r.products.map((x) => [x.productId, x.quantity, x.amount])).toEqual([
      ['Tost', 2, 30000],
      ['Latte', 1, 12000],
    ]);
  });

  it('counts a running shift up to now', () => {
    const day = '2026-12-15';
    const open = tab(day, '11:00', 'open');
    const r = onAccount([shift(day, '09:00', null)], [open], [item(open, 'Tost', 1, 15000)], at(day, '12:00'));
    expect(r.open.amount).toBe(15000);
    expect(r.later.tabs).toEqual([]);
  });
});
