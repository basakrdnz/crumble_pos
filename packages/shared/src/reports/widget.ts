// Ana ekran widget'ı (2026-12-15, kullanıcı; Design artifact
// https://claude.ai/artifact/KSbSNj5rX52oNrAWvYo6EB). The widget runs in an
// isolated runtime with no imports, so everything it shows is computed here,
// in the app, and handed over as ready-to-show strings. Same rules as Bugün:
// a day is its shifts' opening day, ciro = payments − refunds.
import type { Kurus } from '../money';
import type { Category, Product, Shift, Tab, TabItem } from '../types';
import { compareSoFar, hourlyRevenue, istanbulMinute } from './analytics';
import { busyness } from './busyness';
import { addDays, type Day, dayBounds, istanbulDay } from './dates';
import { periodSales, periodTotals, productReport, type ReportData, unpaidSince } from './reports';

/** Props of the widget. Only plain JSON: it is stored for the widget extension. */
export interface WidgetProps {
  /** Amounts show as stars until the eye button is pressed (Gizli mod). */
  hidden: boolean;
  /** Ayarlar → "Widget'ta tutarları gizle"; off = no eye button, amounts always shown. */
  hideAmounts: boolean;
  /** A shift is open on the POS. */
  dayOpen: boolean;
  /** "14:32": when these numbers were read. */
  at: string;
  /** "Açık · 09:12'den beri", "Gün sonu alındı", "Kasa kapalı". */
  status: string;
  /** Today's ciro, "12.450 ₺". */
  revenue: string;
  /** "↑ %18", "↓ %6", "" when there is nothing to compare with. */
  vsYesterday: string;
  vsYesterdayUp: boolean;
  vsLastWeek: string;
  vsLastWeekUp: boolean;
  /** "Geçen Pazartesi". */
  lastWeekLabel: string;
  sales: number;
  /** Average tab of today's own sales, "327 ₺" ("–" with no sales). */
  perSale: string;
  /** Added today on tabs still open (not in ciro), "1.250 ₺"; "" when none. */
  unpaid: string;
  openTabs: number;
  busyLabel: string;
  busyLevel: number;
  /** Ordered hour by hour (whole TL), from the first open hour to now. */
  hours: { x: string; y: number }[];
  top: { name: string; qty: number }[];
  /** Shown when the day is closed: "Dün 14.200 ₺". */
  note: string;
}

const WEEKDAY_LONG = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

/** Whole lira, "12.450 ₺" (the widget has no room for kuruş). */
export function formatTLShort(kurus: Kurus): string {
  const lira = Math.round(kurus / 100);
  const text = Math.abs(lira)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${lira < 0 ? '-' : ''}${text} ₺`;
}

function hhmm(iso: string): string {
  const m = istanbulMinute(iso);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function pct(value: number | null): string {
  if (value === null) return '';
  return `${value >= 0 ? '↑' : '↓'} %${Math.abs(value)}`;
}

export interface WidgetInput {
  now: string;
  /** Shifts from at least a week before today (the comparisons need them). */
  report: ReportData;
  openTabs: readonly { tab: Tab; total: Kurus }[];
  openItems: readonly TabItem[];
  catalog: { products: Product[]; categories: Category[] };
  openShift: Shift | null;
  /** Lines added in the busyness window (loadItemsSince). */
  recent: TabItem[];
  hideAmounts: boolean;
}

export function widgetProps(input: WidgetInput): WidgetProps {
  const { now, report } = input;
  const today: Day = istanbulDay(now);
  const shiftsOf = (day: Day) => report.shifts.filter((s) => istanbulDay(s.opened_at) === day);
  const todayData: ReportData = { ...report, shifts: shiftsOf(today) };
  const totals = periodTotals(todayData);
  const cmp = compareSoFar(report, now);
  const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;

  // What was ordered each hour, open tabs too (2026-12-30).
  const hours = hourlyRevenue({ ...report, extraTabs: input.openTabs.map((o) => o.tab), extraItems: input.openItems }, today);
  const sold = periodSales(todayData);
  const nowHour = Math.floor(istanbulMinute(now) / 60);
  const firstOpen = todayData.shifts.length ? Math.min(...todayData.shifts.map((s) => Math.floor(istanbulMinute(s.opened_at) / 60))) : nowHour;
  const lastHour = Math.max(nowHour, ...hours.flatMap((v, h) => (v > 0 ? [h] : [])));
  const range = Array.from({ length: Math.max(1, lastHour - firstOpen + 1) }, (_, i) => firstOpen + i).slice(-14);

  const top = productReport(todayData, input.catalog.products, input.catalog.categories)
    .products.filter((p) => p.quantity > 0)
    .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue)
    .slice(0, 3)
    .map((p) => ({ name: p.name, qty: p.quantity }));

  const unpaid = unpaidSince(
    input.openTabs.map((o) => o.tab),
    input.openItems as TabItem[],
    dayBounds(today).start,
  );
  const busy = busyness(input.recent, input.catalog, [...report.tabs, ...input.openTabs.map((o) => o.tab)], now);

  const closedToday = todayData.shifts.some((s) => s.closed_at);
  const status = input.openShift
    ? `Açık · ${hhmm(input.openShift.opened_at)}'den beri`
    : closedToday
      ? 'Gün sonu alındı'
      : 'Kasa kapalı';
  const yesterday = periodSales({ ...report, shifts: shiftsOf(addDays(today, -1)) });

  return {
    hidden: input.hideAmounts,
    hideAmounts: input.hideAmounts,
    dayOpen: input.openShift !== null,
    at: hhmm(now),
    status,
    revenue: formatTLShort(totals.revenue),
    vsYesterday: pct(cmp.vsYesterday),
    vsYesterdayUp: (cmp.vsYesterday ?? 0) >= 0,
    vsLastWeek: pct(cmp.vsLastWeek),
    vsLastWeekUp: (cmp.vsLastWeek ?? 0) >= 0,
    lastWeekLabel: `Geçen ${WEEKDAY_LONG[weekday]}`,
    sales: sold.sales,
    perSale: sold.sales ? formatTLShort(Math.round(sold.salesTotal / sold.sales)) : '–',
    unpaid: unpaid.amount > 0 ? formatTLShort(unpaid.amount) : '',
    openTabs: input.openTabs.filter((o) => o.tab.kind !== 'quick' && o.total > 0).length,
    busyLabel: input.openShift ? busy.label : '–',
    busyLevel: input.openShift ? busy.level : 0,
    hours: range.map((h) => ({ x: String(h).padStart(2, '0'), y: Math.round(hours[h]! / 100) })),
    top,
    note: !input.openShift && !closedToday && yesterday.revenue ? `Dün ${formatTLShort(yesterday.revenue)}` : '',
  };
}

