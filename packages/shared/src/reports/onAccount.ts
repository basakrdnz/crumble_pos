// "Hesaba yazılan, ödenmeyen" (kullanıcı 2026-12-18): products added to tabs
// during a period whose payment is not in that period's ciro, because the tab
// is still open or was paid in a later shift. Ciro stays "money taken"
// (2026-11-23); this only shows what was given out on account meanwhile.
import { lineTotals } from '../calc/tab';
import { sumKurus, type Kurus } from '../money';
import type { Shift, Tab, TabItem } from '../types';

export interface OnAccountTab {
  tab: Tab;
  /** Line totals of the period's lines, before the cart discount. */
  amount: Kurus;
  quantity: number;
}

export interface OnAccountGroup {
  amount: Kurus;
  quantity: number;
  tabs: OnAccountTab[];
}

export interface OnAccountProduct {
  productId: string;
  name: string;
  quantity: number;
  amount: Kurus;
}

export interface OnAccount {
  /** Tab still open now. */
  open: OnAccountGroup;
  /** Tab paid in a shift outside the period (later, or earlier for an edited past tab). */
  later: OnAccountGroup;
  /** Both groups together, per product, most first (Raporlar' product list "+5"). */
  products: OnAccountProduct[];
}

function group(rows: Map<string, OnAccountTab>): OnAccountGroup {
  const tabs = [...rows.values()].sort((a, b) => b.amount - a.amount || a.tab.id.localeCompare(b.tab.id));
  return { amount: sumKurus(tabs.map((t) => t.amount)), quantity: tabs.reduce((n, t) => n + t.quantity, 0), tabs };
}

/**
 * `items` are lines that may have been added in the period (any superset is
 * fine), `tabs` must include their tabs. A line counts when it was added while
 * one of the period's shifts was open, is not voided or comp, and its tab is
 * open or paid outside these shifts. Void tabs are left out.
 */
export function onAccount(shifts: readonly Shift[], tabs: readonly Tab[], items: readonly TabItem[], now: string): OnAccount {
  const ids = new Set(shifts.map((s) => s.id));
  const nowMs = Date.parse(now);
  const windows = shifts.map((s) => [Date.parse(s.opened_at), s.closed_at ? Date.parse(s.closed_at) : nowMs] as const);
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const open = new Map<string, OnAccountTab>();
  const later = new Map<string, OnAccountTab>();
  const products = new Map<string, OnAccountProduct>();
  for (const item of items) {
    if (item.voided_at || item.is_comp) continue;
    const at = Date.parse(item.created_at);
    if (!windows.some(([a, b]) => at >= a && at <= b)) continue;
    const tab = byId.get(item.tab_id);
    if (!tab) continue;
    const target = tab.status === 'open' ? open : tab.status === 'paid' && !ids.has(tab.closed_shift_id ?? '') ? later : null;
    if (!target) continue;
    const row = target.get(tab.id) ?? { tab, amount: 0, quantity: 0 };
    row.amount += lineTotals(item).total;
    row.quantity += item.quantity;
    target.set(tab.id, row);
    const prod = products.get(item.product_id) ?? { productId: item.product_id, name: item.name_snapshot, quantity: 0, amount: 0 };
    prod.quantity += item.quantity;
    prod.amount += lineTotals(item).total;
    products.set(item.product_id, prod);
  }
  const byProduct = [...products.values()].sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name, 'tr'));
  return { open: group(open), later: group(later), products: byProduct };
}
