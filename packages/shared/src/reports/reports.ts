// Reports for the manager app (plan §6), computed from synced rows. A "day"
// is the opening day of a shift (plan §4). Ciro is the money taken in the
// shift (payments − refunds, by payments.shift_id / refunds.shift_id): a tab
// counts on the day it is paid, an unpaid open tab in no day yet (kullanıcı
// 2026-11-23).
//
// Analysis follows the order (kullanıcı 2026-12-30: "eski siparişler bugünün
// yoğunluğuna, saatlik çizelgesine, satışlarına yansımamalı"): products, hours
// and sales count what was ordered in the period. A tab carried over from
// earlier days and paid today brings its money into today's ciro (shown apart,
// `ciroSplit`), but its old lines count on the days they were ordered; only the
// lines added today count today.
import { shiftSummary, type ShiftSummary } from '../calc/shiftSummary';
import { lineTotals } from '../calc/tab';
import { type SoldLine, soldLines } from '../calc/sold';
import { sumKurus, type Kurus } from '../money';
import type { Category, Payment, Product, Refund, Shift, Tab, TabItem } from '../types';
import { type Day, istanbulDay, istanbulHour, monthStart, weekStart } from './dates';

export interface ReportData {
  shifts: readonly Shift[];
  /** Tabs closed in these shifts and tabs with lines added in them (open ones too). */
  tabs: readonly Tab[];
  /** All lines of those tabs. */
  items: readonly TabItem[];
  payments: readonly Payment[];
  refunds: readonly Refund[];
  /**
   * Tabs not closed in these shifts that may have lines ordered in them (still
   * open, or paid later), with their lines: the hour charts count them too.
   */
  extraTabs?: readonly Tab[];
  extraItems?: readonly TabItem[];
}

/** When the period's first shift opened: tabs opened before it are carried over. */
export function periodStart(shifts: readonly Pick<Shift, 'opened_at'>[]): number {
  return shifts.length ? Math.min(...shifts.map((s) => Date.parse(s.opened_at))) : Infinity;
}

function inShifts(shifts: readonly Pick<Shift, 'opened_at' | 'closed_at'>[]): (at: string) => boolean {
  const windows = shifts.map((s) => [Date.parse(s.opened_at), s.closed_at === null ? Infinity : Date.parse(s.closed_at)] as const);
  return (at) => {
    const t = Date.parse(at);
    return windows.some(([a, b]) => t >= a && t < b);
  };
}

function itemsByTab(items: readonly TabItem[]): Map<string, TabItem[]> {
  const map = new Map<string, TabItem[]>();
  for (const item of items) {
    const list = map.get(item.tab_id);
    if (list) list.push(item);
    else map.set(item.tab_id, [item]);
  }
  return map;
}

const soldCache = new WeakMap<object, SoldLine[]>();

/** Sold lines of the data (computed once per data object). */
export function reportLines(data: Pick<ReportData, 'tabs' | 'items'>): SoldLine[] {
  let lines = soldCache.get(data);
  if (!lines) {
    lines = soldLines(data.tabs, data.items);
    soldCache.set(data, lines);
  }
  return lines;
}

/**
 * Lines of the tabs paid (closed) in the data's shifts that were also ordered
 * in them (2026-12-30): a carried-over tab's earlier lines count on their own
 * days. Lines ordered here on tabs paid elsewhere are `onAccount`'s.
 */
export function periodLines(data: Pick<ReportData, 'tabs' | 'items' | 'shifts'>): SoldLine[] {
  const ids = new Set(data.shifts.map((s) => s.id));
  const paid = new Set(data.tabs.filter((t) => t.status === 'paid' && t.closed_shift_id && ids.has(t.closed_shift_id)).map((t) => t.id));
  const ordered = inShifts(data.shifts);
  return reportLines(data).filter((l) => paid.has(l.tabId) && ordered(l.at));
}

const orderCache = new WeakMap<object, SoldLine[]>();

/**
 * Everything ordered while the data's shifts were open, paid or not (the hour
 * charts, "Ne zaman yoğunuz?"): lines of the loaded tabs and of `extraTabs`.
 */
export function orderLines(data: Pick<ReportData, 'tabs' | 'items' | 'shifts' | 'extraTabs' | 'extraItems'>): SoldLine[] {
  let lines = orderCache.get(data);
  if (lines) return lines;
  const tabs = new Map([...data.tabs, ...(data.extraTabs ?? [])].map((t) => [t.id, t]));
  const items = new Map([...data.items, ...(data.extraItems ?? [])].map((i) => [i.id, i]));
  const ordered = inShifts(data.shifts);
  lines = soldLines([...tabs.values()], [...items.values()]).filter((l) => ordered(l.at));
  orderCache.set(data, lines);
  return lines;
}

/** One shift's summary from the synced rows (same rules as the POS close screen). */
export function summarizeShift(shift: Shift, data: ReportData): ShiftSummary {
  const byTab = itemsByTab(data.items);
  return shiftSummary({
    openingCash: shift.opening_cash,
    countedCash: shift.counted_cash,
    payments: data.payments.filter((p) => p.shift_id === shift.id),
    refunds: data.refunds.filter((r) => r.shift_id === shift.id),
    closedTabs: data.tabs
      .filter((t) => t.closed_shift_id === shift.id && t.status !== 'open')
      .map((t) => ({ status: t.status, kind: t.kind, discount_percent: t.discount_percent, items: byTab.get(t.id) ?? [] })),
  });
}

export interface PeriodTotals {
  /** Ciro: money taken in the period (nakit + kart) − refunds. */
  revenue: Kurus;
  /** Same as revenue (kept for the screens that name it so). */
  collected: Kurus;
  cash: Kurus;
  card: Kurus;
  refunds: Kurus;
  /** Tabs paid (closed) in the period. */
  salesCount: number;
  discount: Kurus;
  comp: Kurus;
  void: Kurus;
  priceChange: Kurus;
}

export function emptyTotals(): PeriodTotals {
  return { revenue: 0, collected: 0, cash: 0, card: 0, refunds: 0, salesCount: 0, discount: 0, comp: 0, void: 0, priceChange: 0 };
}

function addSummary(total: PeriodTotals, s: ShiftSummary): PeriodTotals {
  const refunds = s.cashRefunds + s.cardRefunds;
  return {
    revenue: total.revenue + s.revenue,
    collected: total.collected + s.cashSales + s.cardSales - refunds,
    cash: total.cash + s.cashSales - s.cashRefunds,
    card: total.card + s.cardSales - s.cardRefunds,
    refunds: total.refunds + refunds,
    salesCount: total.salesCount + s.salesCount,
    discount: total.discount + s.discountTotal,
    comp: total.comp + s.compTotal,
    void: total.void + s.voidTotal,
    priceChange: total.priceChange + s.priceChangeTotal,
  };
}

/** Totals over all shifts in the data. */
export function periodTotals(data: ReportData): PeriodTotals {
  return data.shifts.reduce((acc, shift) => addSummary(acc, summarizeShift(shift, data)), emptyTotals());
}

export interface PeriodSales {
  /** Ciro (payments − refunds), as in periodTotals. */
  revenue: Kurus;
  /**
   * Tabs paid, not counting tabs carried over from before the period
   * (2026-12-30: an old tab paid today is not one of today's sales).
   */
  sales: number;
  /** Σ total of those tabs (hesap başı = salesTotal / sales). */
  salesTotal: Kurus;
}

/**
 * Ciro and sales of the data's shifts up to an instant (Raporlar kıyası,
 * 2026-11-22): an unfinished period is compared with the same stretch of the
 * one before ("geçen Cumartesi aynı saate kadar"). No cutoff = the whole period.
 */
export function periodSales(data: ReportData, cutoff?: string): PeriodSales {
  const end = cutoff ? Date.parse(cutoff) : Infinity;
  const ids = new Set(data.shifts.map((s) => s.id));
  const start = periodStart(data.shifts);
  const before = (iso: string | null) => iso !== null && Date.parse(iso) < end;
  const revenue =
    sumKurus(data.payments.filter((p) => ids.has(p.shift_id) && before(p.paid_at)).map((p) => p.amount)) -
    sumKurus(data.refunds.filter((r) => ids.has(r.shift_id) && before(r.created_at)).map((r) => r.amount));
  const sold = data.tabs.filter(
    (t) => t.status === 'paid' && t.closed_shift_id && ids.has(t.closed_shift_id) && before(t.closed_at) && Date.parse(t.opened_at) >= start,
  );
  return { revenue, sales: sold.length, salesTotal: sumKurus(sold.map((t) => t.total ?? 0)) };
}

export type Granularity = 'day' | 'week' | 'month';

export interface SeriesPoint {
  /** First day of the bucket. */
  key: Day;
  totals: PeriodTotals;
}

/** Revenue per day / week / month, by shift opening day. */
export function revenueSeries(data: ReportData, granularity: Granularity): SeriesPoint[] {
  const bucket = (day: Day) => (granularity === 'day' ? day : granularity === 'week' ? weekStart(day) : monthStart(day));
  const map = new Map<Day, PeriodTotals>();
  for (const shift of data.shifts) {
    const key = bucket(istanbulDay(shift.opened_at));
    map.set(key, addSummary(map.get(key) ?? emptyTotals(), summarizeShift(shift, data)));
  }
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, totals]) => ({ key, totals }));
}

export interface HourBucket {
  hour: number;
  sales: number;
  revenue: Kurus;
}

/** Ciro per hour the lines were added (saatlik yoğunluk); sales = tabs served in that hour. */
export function hourlyActivity(data: ReportData): HourBucket[] {
  const hours: HourBucket[] = Array.from({ length: 24 }, (_, hour) => ({ hour, sales: 0, revenue: 0 }));
  const seen = new Set<string>();
  for (const line of periodLines(data)) {
    const hour = istanbulHour(line.at);
    const bucket = hours[hour]!;
    bucket.revenue += line.amount;
    const key = `${line.tabId}|${istanbulDay(line.at)}|${hour}`;
    if (!seen.has(key)) {
      seen.add(key);
      bucket.sales++;
    }
  }
  return hours;
}

export interface ProductRow {
  productId: string;
  name: string;
  categoryId: string | null;
  quantity: number;
  /**
   * What the product brought in: line totals after the line's share of the
   * cart discount (kullanıcı 2026-12-12: indirimli satışlar ürünlerde
   * indirimli görünsün; önceden sepet indirimi ayrı kalemdi).
   */
  revenue: Kurus;
  /** The cart discount share inside `revenue` (0 when none). */
  discount: Kurus;
  compQuantity: number;
}

export interface CategoryRow {
  categoryId: string | null;
  name: string;
  quantity: number;
  revenue: Kurus;
}

export interface ProductReport {
  products: ProductRow[];
  categories: CategoryRow[];
  cartDiscount: Kurus;
  totalRevenue: Kurus;
}

/**
 * Units and revenue per product and category (plan §6 Ürün raporu): lines
 * added in the data's shifts on tabs that count as sold, paid or still open.
 */
export function productReport(
  data: Pick<ReportData, 'tabs' | 'items' | 'shifts'>,
  products: readonly Pick<Product, 'id' | 'name' | 'category_id'>[],
  categories: readonly Pick<Category, 'id' | 'name' | 'sort_order'>[],
  lines: readonly SoldLine[] = periodLines(data),
): ProductReport {
  const productById = new Map(products.map((p) => [p.id, p]));
  const rows = new Map<string, ProductRow>();
  let cartDiscount = 0;
  for (const line of lines) {
    const item = line.item as TabItem;
    cartDiscount += line.lineTotal - line.amount;
    const product = productById.get(item.product_id);
    let row = rows.get(item.product_id);
    if (!row) {
      row = {
        productId: item.product_id,
        name: product?.name ?? item.name_snapshot,
        categoryId: product?.category_id ?? null,
        quantity: 0,
        revenue: 0,
        discount: 0,
        compQuantity: 0,
      };
      rows.set(item.product_id, row);
    }
    if (item.is_comp) row.compQuantity += item.quantity;
    else {
      row.quantity += item.quantity;
      row.revenue += line.amount;
      row.discount += line.lineTotal - line.amount;
    }
  }

  const order = new Map(categories.map((c) => [c.id, c.sort_order]));
  const names = new Map(categories.map((c) => [c.id, c.name]));
  const catRows = new Map<string | null, CategoryRow>();
  for (const row of rows.values()) {
    const cat = catRows.get(row.categoryId) ?? {
      categoryId: row.categoryId,
      name: (row.categoryId && names.get(row.categoryId)) || 'Diğer',
      quantity: 0,
      revenue: 0,
    };
    cat.quantity += row.quantity;
    cat.revenue += row.revenue;
    catRows.set(row.categoryId, cat);
  }
  const productList = [...rows.values()].sort((a, b) => b.revenue - a.revenue || b.quantity - a.quantity);
  return {
    products: productList,
    categories: [...catRows.values()].sort(
      (a, b) => (order.get(a.categoryId ?? '') ?? 1e9) - (order.get(b.categoryId ?? '') ?? 1e9),
    ),
    cartDiscount,
    totalRevenue: sumKurus(productList.map((p) => p.revenue)),
  };
}

export interface Unpaid {
  /** Σ line totals (before any cart discount), not ciro yet. */
  amount: Kurus;
  /** Products (quantities) added. */
  items: number;
  /** Open tabs they were added to. */
  tabs: number;
}

/**
 * Bugün (kullanıcı 2026-12-13): what was taken on tabs that are still open
 * since `since` (today's start). It is not ciro, which counts only what is
 * paid; it shows next to it so the day's work is visible. Cancelled lines out.
 */
export function unpaidSince(openTabs: readonly Pick<Tab, 'id' | 'status'>[], items: readonly TabItem[], since: string): Unpaid {
  const open = new Set(openTabs.filter((t) => t.status === 'open').map((t) => t.id));
  const start = Date.parse(since);
  const lines = items.filter((i) => open.has(i.tab_id) && !i.voided_at && !i.is_comp && Date.parse(i.created_at) >= start);
  return {
    amount: sumKurus(lines.map((i) => lineTotals(i).total)),
    items: lines.reduce((n, i) => n + i.quantity, 0),
    tabs: new Set(lines.map((i) => i.tab_id)).size,
  };
}
