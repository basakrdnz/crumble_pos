// Ciro split (kullanıcı 2026-12-30): an old open tab paid today made today's
// ciro look bigger than the day was. The ciro stays the money taken
// (2026-11-23); under it, the part that paid for lines ordered before the
// period ("önceki günlerden kalan hesaplar") is shown apart from the money for
// the period's own orders.
//
// A carried-over tab's money pays its old lines first: the old part of what it
// paid in the period is min(paid in the period, old lines − paid before).
import { soldLines } from '../calc/sold';
import { sumKurus, type Kurus } from '../money';
import type { Payment, Tab, TabItem } from '../types';
import { type Day, istanbulDay } from './dates';
import { periodSales, periodStart, type ReportData } from './reports';

export interface CarriedTab {
  tab: Tab;
  /** Money taken in the period for lines ordered before it. */
  amount: Kurus;
  /** Day of the tab's first line. */
  since: Day;
}

export interface CiroSplit {
  /** Ciro for what was ordered in the period. */
  fresh: Kurus;
  /** Ciro for lines ordered before the period. */
  carried: Kurus;
  tabs: CarriedTab[];
}

export interface CarriedData {
  /** Tabs paid on in the period that were opened before it. */
  tabs: readonly Tab[];
  /** All their lines. */
  items: readonly TabItem[];
  /** All their payments (also those before the period). */
  payments: readonly Payment[];
}

/** Tabs with money taken in the period: the ones opened before it are carried over. */
export function carriedTabIds(data: Pick<ReportData, 'shifts' | 'payments'>): string[] {
  const ids = new Set(data.shifts.map((s) => s.id));
  return [...new Set(data.payments.filter((p) => ids.has(p.shift_id)).map((p) => p.tab_id))];
}

export function ciroSplit(data: ReportData, carried: CarriedData): CiroSplit {
  const revenue = periodSales(data).revenue;
  const start = periodStart(data.shifts);
  const ids = new Set(data.shifts.map((s) => s.id));
  const tabs: CarriedTab[] = [];
  for (const tab of carried.tabs) {
    if (Date.parse(tab.opened_at) >= start) continue;
    const lines = soldLines([{ ...tab, status: 'paid' }], carried.items.filter((i) => i.tab_id === tab.id));
    const old = sumKurus(lines.filter((l) => Date.parse(l.at) < start).map((l) => l.amount));
    const paidBefore = sumKurus(carried.payments.filter((p) => p.tab_id === tab.id && Date.parse(p.paid_at) < start).map((p) => p.amount));
    const paidNow = sumKurus(data.payments.filter((p) => p.tab_id === tab.id && ids.has(p.shift_id)).map((p) => p.amount));
    const amount = Math.min(paidNow, Math.max(0, old - paidBefore));
    if (amount > 0) tabs.push({ tab, amount, since: istanbulDay(lines[0]?.at ?? tab.opened_at) });
  }
  tabs.sort((a, b) => b.amount - a.amount);
  const carriedTotal = sumKurus(tabs.map((t) => t.amount));
  return { fresh: revenue - carriedTotal, carried: carriedTotal, tabs };
}
