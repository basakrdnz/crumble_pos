import { describe, expect, it } from 'vitest';
import { allMonths, NARPOS_MONTHS, narposMonth, yearTotals } from './history';

describe('Narpos months', () => {
  it('holds the 35 months from the screenshots in kuruş', () => {
    expect(NARPOS_MONTHS).toHaveLength(35);
    expect(narposMonth('2026-10-01')).toMatchObject({ revenue: 47_804_600, exact: true, takeaway: 37_600_000, bestDay: 6_533_000 });
    expect(narposMonth('2024-01-01')).toMatchObject({ revenue: 24_210_000, exact: false });
  });

  it('prefers this system for a month it has, and totals years against the same months', () => {
    const months = allMonths([
      { key: '2026-11-01', revenue: 30_000_000, sales: 900 },
      { key: '2026-10-01', revenue: 1, sales: 1 }, // would win over Narpos
    ]);
    expect(months.find((m) => m.month === '2026-10-01')).toMatchObject({ source: 'pos', revenue: 1 });
    expect(months.at(-1)).toMatchObject({ month: '2026-11-01', source: 'pos', sales: 900 });
    const years = yearTotals(allMonths([]));
    const y2025 = years.find((y) => y.year === 2025)!;
    expect(y2025).toMatchObject({ months: 12, compared: 12 });
    expect(y2025.revenue).toBe(343_143_700);
    expect(years.find((y) => y.year === 2023)).toMatchObject({ months: 1, change: null });
  });
});
