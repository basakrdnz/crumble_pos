// Narpos dönemi (kullanıcı 2027-01-02): monthly ciro of the months before this
// system (kasa started 2026-11-03), read by the user from screenshots of the
// old app. Only for the month list, the year totals and "geçen yıl" / "geçen
// ay" comparisons; they are not sales records and never mix with them. A month
// that has shifts in this system always uses its own data.
// Until 2025-02 the amounts are rounded to 100 TL (`exact: false`).
import type { Kurus } from '../money';
import type { Day } from './dates';

export interface NarposMonth {
  /** First day of the month. */
  month: Day;
  revenue: Kurus;
  /** false: rounded to 100 TL in the source. */
  exact: boolean;
  /** Gel Al (takeaway) part, when the screenshot showed it. */
  takeaway?: Kurus;
  online?: Kurus;
  /** Best day of the month. */
  bestDay?: Kurus;
  note?: string;
}

export const NARPOS_MONTHS: readonly NarposMonth[] = [
  { month: '2023-12-01', revenue: 6950000, exact: false },
  { month: '2024-01-01', revenue: 24210000, exact: false },
  { month: '2024-02-01', revenue: 27530000, exact: false },
  { month: '2024-03-01', revenue: 35320000, exact: false },
  { month: '2024-04-01', revenue: 22430000, exact: false },
  { month: '2024-05-01', revenue: 18560000, exact: false, online: 459500 },
  { month: '2024-06-01', revenue: 6290000, exact: false },
  { month: '2024-07-01', revenue: 20750000, exact: false },
  { month: '2024-08-01', revenue: 17580000, exact: false },
  { month: '2024-09-01', revenue: 16370000, exact: false },
  { month: '2024-10-01', revenue: 23640000, exact: false, takeaway: 16700000, note: 'Gel Al yaklaşık' },
  { month: '2024-11-01', revenue: 22220000, exact: false },
  { month: '2024-12-01', revenue: 25020000, exact: false },
  { month: '2025-01-01', revenue: 23640000, exact: false },
  { month: '2025-02-01', revenue: 26970000, exact: false },
  { month: '2025-03-01', revenue: 39896800, exact: true, bestDay: 5260600 },
  { month: '2025-04-01', revenue: 34705000, exact: true },
  { month: '2025-05-01', revenue: 28504300, exact: true },
  { month: '2025-06-01', revenue: 12682700, exact: true },
  { month: '2025-07-01', revenue: 26190700, exact: true },
  { month: '2025-08-01', revenue: 29905800, exact: true },
  { month: '2025-09-01', revenue: 32303500, exact: true },
  { month: '2025-10-01', revenue: 35955500, exact: true },
  { month: '2025-11-01', revenue: 28318400, exact: true },
  { month: '2025-12-01', revenue: 24071000, exact: true },
  { month: '2026-01-01', revenue: 20867900, exact: true },
  { month: '2026-02-01', revenue: 25052900, exact: true },
  { month: '2026-03-01', revenue: 25385900, exact: true },
  { month: '2026-04-01', revenue: 35092900, exact: true },
  { month: '2026-05-01', revenue: 22567900, exact: true },
  { month: '2026-06-01', revenue: 43265600, exact: true, bestDay: 5899500 },
  { month: '2026-07-01', revenue: 32365500, exact: true },
  { month: '2026-08-01', revenue: 41608900, exact: true },
  { month: '2026-09-01', revenue: 35897700, exact: true },
  { month: '2026-10-01', revenue: 47804600, exact: true, takeaway: 37600000, bestDay: 6533000, note: 'Gel Al yaklaşık (%79); nakit payı %3,5' },
];

const byMonth = new Map(NARPOS_MONTHS.map((m) => [m.month, m]));

export function narposMonth(month: Day): NarposMonth | undefined {
  return byMonth.get(month);
}

export interface MonthRow {
  month: Day;
  revenue: Kurus;
  /** Sales count; null for Narpos months. */
  sales: number | null;
  source: 'pos' | 'narpos';
  exact: boolean;
}

/** This system's months plus the Narpos months it has no data for, oldest first. */
export function allMonths(pos: readonly { key: Day; revenue: Kurus; sales: number }[]): MonthRow[] {
  const map = new Map<Day, MonthRow>();
  for (const n of NARPOS_MONTHS) map.set(n.month, { month: n.month, revenue: n.revenue, sales: null, source: 'narpos', exact: n.exact });
  for (const p of pos) map.set(p.key, { month: p.key, revenue: p.revenue, sales: p.sales, source: 'pos', exact: true });
  return [...map.values()].sort((a, b) => a.month.localeCompare(b.month));
}

export interface YearRow {
  year: number;
  revenue: Kurus;
  months: number;
  /** Change vs the same months of the year before (null: no such months). */
  change: number | null;
  /** The months compared (all of this year's months that the year before also has). */
  compared: number;
}

/** Yearly totals; each year is compared with the same months of the year before. */
export function yearTotals(months: readonly MonthRow[]): YearRow[] {
  const rev = new Map(months.map((m) => [m.month, m.revenue]));
  const years = [...new Set(months.map((m) => Number(m.month.slice(0, 4))))].sort();
  return years.map((year) => {
    const mine = months.filter((m) => m.month.startsWith(`${year}-`));
    let now = 0;
    let before = 0;
    let compared = 0;
    for (const m of mine) {
      const last = rev.get(`${year - 1}${m.month.slice(4)}`);
      if (last === undefined) continue;
      now += m.revenue;
      before += last;
      compared++;
    }
    return {
      year,
      revenue: mine.reduce((a, m) => a + m.revenue, 0),
      months: mine.length,
      change: before > 0 ? Math.round(((now - before) / before) * 100) : null,
      compared,
    };
  });
}
