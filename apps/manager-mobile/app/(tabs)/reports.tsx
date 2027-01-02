// Raporlar (yeniden tasarım 2026-11-22, Design artifact "Raporlar yeniden
// tasarım"): one page with Gün / Hafta / Ay, arrows to any period, and every
// comparison saying what it compares with, by date. Fixed rule: a day against
// the same weekday last week, a week against last week, a month against last
// month; an unfinished period against the same stretch of the one before.
import {
  addDays,
  type CiroSplit,
  allMonths,
  type NarposMonth,
  narposMonth,
  yearTotals,
  voidDetails,
  ciroSplit,
  type Day,
  dayBounds,
  daysBetween,
  formatTL,
  heatmap,
  hourlyRevenue,
  istanbulDay,
  type Kurus,
  monthStart,
  type OnAccount,
  percentChange,
  periodSales,
  periodStatement,
  periodTotals,
  productReport,
  type ReportData,
  revenueSeries,
  todayIstanbul,
  weekdayIndex,
  WEEKDAYS_SHORT,
  weekStart,
} from '@crumble/shared';
import { router, useFocusEffect } from 'expo-router';
import { type ReactNode, useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { colors, heat } from '../../components/theme';
import { Card, Columns, Empty, HeatGrid, Label, Row, Screen, Section, Segmented, styles } from '../../components/ui';
import { type DayRange, presetRanges, RangeSheet } from '../../components/RangePicker';
import { Sheet, sheetStyles } from '../../components/Menu';
import { type Catalog, loadCarried, loadCatalog, loadOnAccount, loadReportData, loadShifts } from '../../lib/data';
import { formatShortDay, formatTime, tabLabel } from '../../lib/format';
import { sharePdf } from '../../lib/share';
import { useLive } from '../../lib/useLive';

type Grain = 'day' | 'week' | 'month' | 'range';

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const WEEKDAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const dayNum = (d: Day) => Number(d.slice(8, 10));
const monthName = (d: Day) => MONTHS[Number(d.slice(5, 7)) - 1]!;
const shortDate = (d: Day) => `${dayNum(d)} ${monthName(d)}`;
const longDate = (d: Day) => `${shortDate(d)} ${WEEKDAYS[weekdayIndex(d)]}`;
const monthTitle = (d: Day) => `${monthName(d)} ${d.slice(0, 4)}`;
const monthEnd = (m: Day) => addDays(monthStart(addDays(m, 32)), -1);
const minDay = (a: Day, b: Day) => (a < b ? a : b);
function rangeText(from: Day, to: Day): string {
  if (from === to) return shortDate(from);
  return from.slice(0, 7) === to.slice(0, 7) ? `${dayNum(from)} – ${shortDate(to)}` : `${shortDate(from)} – ${shortDate(to)}`;
}
const hh = (h: number) => String(h).padStart(2, '0');

interface Period {
  grain: Grain;
  from: Day;
  /** Last day with data so far (today for a running period). */
  to: Day;
  /** Last day of the whole period. */
  end: Day;
  prev: { from: Day; to: Day };
  ongoing: boolean;
  title: string;
  subtitle: string;
  /** "Geçen Cumartesi (15 Kasım)" — what the numbers are compared with. */
  prevLabel: string;
  /** Short form for list rows: "geçen Cmt". */
  prevShort: string;
}

function periodOf(grain: Grain, anchor: Day, today: Day, range: DayRange): Period {
  if (grain === 'range') {
    const n = daysBetween(range.from, range.to).length;
    const prev = { from: addDays(range.from, -n), to: addDays(range.from, -1) };
    const ongoing = range.to === today;
    return {
      grain,
      from: range.from,
      to: range.to,
      end: range.to,
      prev,
      ongoing,
      title: rangeText(range.from, range.to),
      subtitle: `${n} gün · değiştirmek için dokun`,
      prevLabel: `Önceki ${n} gün (${rangeText(prev.from, prev.to)})${ongoing ? ', aynı saate kadar' : ''}`,
      prevShort: `önceki ${n} gün`,
    };
  }
  if (grain === 'day') {
    const prev = addDays(anchor, -7);
    const w = weekdayIndex(anchor);
    const ongoing = anchor === today;
    return {
      grain,
      from: anchor,
      to: anchor,
      end: anchor,
      prev: { from: prev, to: prev },
      ongoing,
      title: longDate(anchor),
      subtitle: ongoing ? 'Bugün' : anchor === addDays(today, -1) ? 'Dün' : '',
      prevLabel: `Geçen ${WEEKDAYS[w]} (${shortDate(prev)})${ongoing ? ', aynı saate kadar' : ''}`,
      prevShort: `geçen ${WEEKDAYS_SHORT[w]}`,
    };
  }
  if (grain === 'week') {
    const from = weekStart(anchor);
    const end = addDays(from, 6);
    const to = minDay(end, today);
    const ongoing = today <= end;
    const prev = { from: addDays(from, -7), to: addDays(to, -7) };
    const days = daysBetween(from, to).length;
    return {
      grain,
      from,
      to,
      end,
      prev,
      ongoing,
      title: rangeText(from, end),
      subtitle: ongoing ? `Bu hafta · Pazartesi'den bugüne ${days} gün` : '',
      prevLabel: ongoing ? `Geçen hafta aynı günler (${rangeText(prev.from, prev.to)}), aynı saate kadar` : `Geçen hafta (${rangeText(prev.from, prev.to)})`,
      prevShort: 'geçen hafta',
    };
  }
  const from = monthStart(anchor);
  const end = monthEnd(from);
  const to = minDay(end, today);
  const ongoing = today <= end;
  const prevFrom = monthStart(addDays(from, -1));
  const prevEnd = addDays(from, -1);
  const prevTo = ongoing ? minDay(addDays(prevFrom, daysBetween(from, to).length - 1), prevEnd) : prevEnd;
  return {
    grain,
    from,
    to,
    end,
    prev: { from: prevFrom, to: prevTo },
    ongoing,
    title: monthTitle(from),
    subtitle: ongoing ? `Bu ay · ${rangeText(from, to)}` : '',
    prevLabel: ongoing ? `${monthName(prevFrom)} aynı günler (${rangeText(prevFrom, prevTo)}), aynı saate kadar` : monthTitle(prevFrom),
    prevShort: `${monthName(prevFrom)}`,
  };
}

function step(grain: Grain, anchor: Day, dir: -1 | 1): Day {
  if (grain === 'day') return addDays(anchor, dir);
  if (grain === 'week') return addDays(weekStart(anchor), 7 * dir);
  const m = monthStart(anchor);
  return dir < 0 ? monthStart(addDays(m, -1)) : addDays(monthEnd(m), 1);
}

/** The same moment as now, on the last day of the previous period (an unfinished period's comparison). */
function cutoffFor(p: Period, today: Day): string | undefined {
  if (!p.ongoing) return undefined;
  const sinceMidnight = Date.now() - Date.parse(dayBounds(today).start);
  return new Date(Date.parse(dayBounds(p.prev.to).start) + sinceMidnight).toISOString();
}

function shiftRange(r: DayRange, dir: -1 | 1): DayRange {
  const n = daysBetween(r.from, r.to).length;
  return { from: addDays(r.from, n * dir), to: addDays(r.to, n * dir) };
}

export default function Reports() {
  const [grain, setGrain] = useState<Grain>('day');
  const [anchor, setAnchor] = useState<Day>(todayIstanbul());
  const [range, setRange] = useState<DayRange>(() => presetRanges(todayIstanbul())[0]![1]);
  const [picking, setPicking] = useState(false);
  const [pickingMonth, setPickingMonth] = useState(false);
  const { data: shiftDays } = useLive(async () => new Set((await loadShifts(400)).map((sh) => istanbulDay(sh.opened_at))), [], { key: 'shift-days' });
  // Raporlar always opens on today (kullanıcı 2026-11-21).
  useFocusEffect(
    useCallback(() => {
      setGrain('day');
      setAnchor(todayIstanbul());
    }, []),
  );
  const today = todayIstanbul();
  const p = periodOf(grain, anchor, today, range);
  const { data, error, refreshing, reload, loading } = useLive(
    async () => {
      const [cur, prev, catalog] = await Promise.all([loadReportData(p.from, p.to), loadReportData(p.prev.from, p.prev.to), loadCatalog()]);
      const [acc, prevAcc, carried] = await Promise.all([loadOnAccount(cur.shifts), loadOnAccount(prev.shifts), loadCarried(cur)]);
      return {
        // Orders not paid in the period count in its hour charts (2026-12-30).
        cur: { ...cur, extraTabs: acc.tabs, extraItems: acc.items },
        prev: { ...prev, extraTabs: prevAcc.tabs, extraItems: prevAcc.items },
        catalog,
        account: acc.account,
        split: ciroSplit(cur, carried),
      };
    },
    [grain, anchor, range.from, range.to],
    { key: `report|${p.from}|${p.to}|${p.prev.from}|${p.prev.to}` },
  );
  const go = (g: Grain, day: Day) => {
    setGrain(g);
    setAnchor(day);
  };
  const canNext = grain === 'range' ? shiftRange(range, 1).to <= today : step(grain, anchor, 1) <= today;
  const move = (dir: -1 | 1) => (grain === 'range' ? setRange(shiftRange(range, dir)) : setAnchor(step(grain, anchor, dir)));

  return (
    <Screen title="Raporlar" refreshing={refreshing} onRefresh={() => void reload()} error={error}>
      <Segmented<Grain>
        value={grain}
        options={[
          ['day', 'Gün'],
          ['week', 'Hafta'],
          ['month', 'Ay'],
          ['range', 'Aralık'],
        ]}
        onChange={(g) => {
          if (g === 'range') {
            setGrain('range');
            setPicking(true);
          } else go(g, grain === 'day' && anchor !== today ? anchor : today);
        }}
      />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <StepButton label="‹" a11y="Önceki" onPress={() => move(-1)} />
        <Pressable
          style={{ flex: 1, alignItems: 'center' }}
          onPress={() => (grain === 'range' ? setPicking(true) : grain === 'month' ? setPickingMonth(true) : undefined)}
          disabled={grain !== 'range' && grain !== 'month'}
          accessibilityRole={grain === 'range' || grain === 'month' ? 'button' : undefined}
          testID="report-period-button"
        >
          <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text }} testID="report-period">
            {p.title}
            {grain === 'month' ? ' ˅' : ''}
          </Text>
          {p.subtitle ? <Text style={styles.rowSub}>{p.subtitle}</Text> : null}
        </Pressable>
        <StepButton label="›" a11y="Sonraki" disabled={!canNext} onPress={() => canNext && move(1)} />
      </View>
      {grain !== 'range' && !p.ongoing && (
        <Pressable onPress={() => go(grain, today)} accessibilityRole="button" testID="report-back-now" style={{ alignSelf: 'center', paddingVertical: 6, paddingHorizontal: 14, borderRadius: 999, backgroundColor: colors.accentSoft }}>
          <Text style={{ color: colors.accent, fontWeight: '800', fontSize: 13 }}>{grain === 'day' ? 'Bugüne dön' : grain === 'week' ? 'Bu haftaya dön' : 'Bu aya dön'}</Text>
        </Pressable>
      )}
      {data ? (
        <Report p={p} today={today} cur={data.cur} prev={data.prev} catalog={data.catalog} account={data.account} split={data.split} go={go} />
      ) : loading && !error ? (
        <View style={{ paddingVertical: 48, alignItems: 'center' }} testID="report-loading">
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : null}
      {grain === 'month' && <MonthList current={p.from} onPick={(m) => go('month', m)} />}
      {pickingMonth && (
        <MonthSheet
          current={p.from}
          onClose={() => setPickingMonth(false)}
          onPick={(m) => {
            setPickingMonth(false);
            go('month', m);
          }}
        />
      )}
      {picking && (
        <RangeSheet
          value={range}
          openDays={shiftDays ?? new Set()}
          onClose={() => setPicking(false)}
          onPick={(r) => {
            setRange(r);
            setPicking(false);
          }}
        />
      )}
    </Screen>
  );
}

function StepButton({ label, a11y, onPress, disabled }: { label: string; a11y: string; onPress(): void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      disabled={disabled}
      style={{
        width: 44,
        height: 44,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.panel,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Text style={{ fontSize: 22, fontWeight: '700', color: colors.text }}>{label}</Text>
    </Pressable>
  );
}

/** "1.235 ₺ az · %10" / "3 fazla", coloured; "—" without a previous value. */
function Diff({ cur, prev, money, onDark }: { cur: number; prev: number; money?: boolean; onDark?: boolean }) {
  const d = cur - prev;
  const pct = percentChange(cur, prev);
  const color = d === 0 ? (onDark ? colors.forestMuted : colors.muted) : d > 0 ? (onDark ? colors.upOnDark : colors.ok) : onDark ? colors.downOnDark : colors.danger;
  const amount = money ? formatTL(Math.abs(d)) : String(Math.abs(d));
  const text = d === 0 ? 'aynı' : `${amount} ${d > 0 ? 'fazla' : 'az'}${pct !== null && money ? ` · %${Math.abs(pct)}` : ''}`;
  return <Text style={{ color, fontWeight: '800', fontSize: onDark ? 15 : 12 }}>{text}</Text>;
}

/** A comparison box; tapping it opens that period (kullanıcı 2027-01-02). */
function CompareBox({ onPress, children, testID, first }: { onPress?: () => void; children: ReactNode; testID?: string; first?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      testID={testID}
      style={({ pressed }) => ({ marginTop: first ? 14 : 8, backgroundColor: colors.forestChip, borderRadius: 12, padding: 12, opacity: pressed ? 0.7 : 1 })}
    >
      {children}
      {onPress ? <Text style={{ position: 'absolute', right: 12, top: 10, fontSize: 14, fontWeight: '800', color: colors.forestMuted }}>›</Text> : null}
    </Pressable>
  );
}

/**
 * A month from the old app. While the month runs there is no diff: the old
 * app only has whole months, and a few days against a whole month says nothing
 * (kullanıcı 2027-01-02).
 */
function NarposCompare({ label, cur, n, running }: { label: string; cur: Kurus; n: NarposMonth; running?: boolean }) {
  return (
    <>
      <Text style={{ fontSize: 12, fontWeight: '700', color: colors.forestMuted, paddingRight: 14 }}>{label}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 4, columnGap: 8 }}>
        <Text style={{ fontSize: 18, fontWeight: '800', color: '#fff' }}>{formatTL(n.revenue)}</Text>
        {running ? null : <Diff cur={cur} prev={n.revenue} money onDark />}
      </View>
    </>
  );
}

/** A month before this system: only what the old app's screenshots showed. */
function NarposMonthCard({ p, month, prev, go }: { p: Period; month: NarposMonth; prev: ReportData; go(g: 'month', day: Day): void }) {
  const before = prev.shifts.length ? { revenue: periodSales(prev).revenue, label: monthTitle(p.prev.from) } : narposMonth(p.prev.from) ? { revenue: narposMonth(p.prev.from)!.revenue, label: monthTitle(p.prev.from) } : null;
  const lastYear = narposMonth(`${Number(p.from.slice(0, 4)) - 1}${p.from.slice(4)}`);
  return (
    <>
      <View style={{ backgroundColor: colors.forest, borderRadius: 18, padding: 18 }} testID="narpos-month">
        <Text style={{ fontSize: 13, fontWeight: '700', color: colors.forestMuted }}>Ayın cirosu</Text>
        <Text style={{ fontSize: 38, fontWeight: '800', color: '#fff', marginTop: 2 }} testID="reports-revenue" numberOfLines={1} adjustsFontSizeToFit>
          {formatTL(month.revenue)}
        </Text>
        <Text style={{ fontSize: 12, fontWeight: '600', color: colors.forestMuted, marginTop: 4 }}>
          Eski kasa (Narpos) ekran görüntüsünden{month.exact ? '' : ', 100 TL’ye yuvarlanmış'}. Bu sistem 3 Kasım 2026'da başladı.
        </Text>
        {before && (
          <CompareBox first onPress={() => go('month', p.prev.from)}>
            <NarposCompare label={`Önceki ay, ${before.label}`} cur={month.revenue} n={{ month: p.prev.from, revenue: before.revenue, exact: true }} />
          </CompareBox>
        )}
        {lastYear && (
          <CompareBox testID="narpos-last-year" onPress={() => go('month', lastYear.month)}>
            <NarposCompare label={`Geçen yıl, ${monthTitle(lastYear.month)}`} cur={month.revenue} n={lastYear} />
          </CompareBox>
        )}
      </View>
      {(month.takeaway || month.online || month.bestDay || month.note) && (
        <Box title="Ekran görüntüsünde olanlar">
          {month.takeaway ? <Line left="Gel Al" right={formatTL(month.takeaway)} /> : null}
          {month.online ? <Line left="Online" right={formatTL(month.online)} /> : null}
          {month.bestDay ? <Line left="En yüksek gün" right={formatTL(month.bestDay)} /> : null}
          {month.note ? <Line left="Not" sub={month.note} right="" /> : null}
        </Box>
      )}
      <Empty text="Bu ayın satış, saat ve ürün ayrıntısı eski kasada kaldı." />
    </>
  );
}

function Box({ title, note, children, testID }: { title: string; note?: string; children: ReactNode; testID?: string }) {
  return (
    <Card>
      <View testID={testID}>
        <Text style={{ fontSize: 15, fontWeight: '800', color: colors.text }}>{title}</Text>
        {note ? <Text style={[styles.rowSub, { marginTop: 2 }]}>{note}</Text> : null}
        <View style={{ marginTop: 10 }}>{children}</View>
      </View>
    </Card>
  );
}

function Line({ left, sub, right, tone, extra }: { left: string; sub?: string; right: string; tone?: string; extra?: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line, gap: 8 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 14, fontWeight: '700', color: tone ?? colors.text }}>{left}</Text>
        {sub ? <Text style={styles.rowSub}>{sub}</Text> : null}
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={{ fontSize: 14, fontWeight: '800', color: tone ?? colors.text }}>{right}</Text>
        {extra ? (
          <Text style={{ fontSize: 11, fontWeight: '800', color: colors.unpaid, marginTop: 1 }} testID="unpaid-qty">
            {extra}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function Report({
  p,
  today,
  cur,
  prev,
  catalog,
  account,
  split,
  go,
}: {
  p: Period;
  today: Day;
  cur: ReportData;
  prev: ReportData;
  catalog: Catalog;
  account: OnAccount;
  split: CiroSplit;
  go(g: Grain, day: Day): void;
}) {
  const [allProducts, setAllProducts] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  if (cur.shifts.length === 0 && p.grain === 'month' && narposMonth(p.from)) {
    return <NarposMonthCard p={p} month={narposMonth(p.from)!} prev={prev} go={go} />;
  }
  if (cur.shifts.length === 0) {
    return <Empty text={p.grain === 'day' ? 'Bu gün kasa açılmadı.' : 'Bu dönemde kasa açılmadı.'} />;
  }
  const totals = periodTotals(cur);
  const hasPrev = prev.shifts.length > 0;
  // Narpos dönemi (2027-01-02): the month before this system and the same
  // month last year come from the old app's monthly ciro.
  const narposPrev = p.grain === 'month' && !hasPrev ? narposMonth(p.prev.from) : undefined;
  const lastYear = p.grain === 'month' ? narposMonth(`${Number(p.from.slice(0, 4)) - 1}${p.from.slice(4)}`) : undefined;
  const before = periodSales(prev, cutoffFor(p, today));
  // Sales are the period's own orders: a tab carried over from before and paid
  // now is not one (2026-12-30). Hesap başı = the average of those tabs.
  const sold = periodSales(cur);
  const avg = sold.sales ? Math.round(sold.salesTotal / sold.sales) : 0;
  const prevAvg = before.sales ? Math.round(before.salesTotal / before.sales) : 0;
  const openDays = new Set(cur.shifts.map((s) => istanbulDay(s.opened_at))).size;
  const span = daysBetween(p.from, p.to).length;

  const products = productReport(cur, catalog.products, catalog.categories);
  const prevQty = new Map(productReport(prev, catalog.products, catalog.categories).products.map((r) => [r.productId, r.quantity]));
  // Kullanıcı 2026-12-18: the list also counts products not paid in this
  // period ("+5 ödenmedi" beside the paid count), so a day shows everything sold.
  const unpaidQty = new Map(account.products.map((u) => [u.productId, u.quantity]));
  const productNames = new Map(catalog.products.map((x) => [x.id, x.name]));
  const listed = [
    ...products.products,
    ...account.products
      .filter((u) => !products.products.some((r) => r.productId === u.productId))
      .map((u) => ({ productId: u.productId, name: productNames.get(u.productId) ?? u.name, quantity: 0, revenue: 0 })),
  ].sort((a, b) => b.quantity + (unpaidQty.get(b.productId) ?? 0) - (a.quantity + (unpaidQty.get(a.productId) ?? 0)));
  const shown = allProducts ? listed : listed.slice(0, 5);
  const catTotal = Math.max(1, products.categories.reduce((a, c) => a + c.revenue, 0));
  const shades = ['#1E3A2B', '#2E6B47', '#4F8C64', '#86B596', '#B9D3C2', '#DCE8E0', '#C9CEC6', '#A9B0A8'];

  return (
    <>
      <View style={{ backgroundColor: colors.forest, borderRadius: 18, padding: 18 }}>
        <Text style={{ fontSize: 13, fontWeight: '700', color: colors.forestMuted }}>
          {p.grain === 'day' ? 'Ciro' : p.grain === 'week' ? 'Haftanın cirosu' : p.grain === 'month' ? 'Ayın cirosu' : 'Aralığın cirosu'}
        </Text>
        <Text style={{ fontSize: 38, fontWeight: '800', color: '#fff', marginTop: 2 }} testID="reports-revenue" numberOfLines={1} adjustsFontSizeToFit>
          {formatTL(totals.revenue)}
        </Text>
        <Text style={{ fontSize: 12, fontWeight: '600', color: colors.forestMuted, marginTop: 4 }}>
          {p.grain === 'day' || (p.grain === 'range' && span === 1)
            ? 'Bu gün alınan ödemeler. Açık hesap, ödendiği günün cirosuna girer.'
            : `Günlük ortalama ${formatTL(Math.round(totals.revenue / Math.max(1, openDays)))} · ${openDays} gün açık`}
        </Text>
        {split.carried > 0 && <CiroSplitRows p={p} split={split} catalog={catalog} />}
        <CompareBox first testID="reports-compare" onPress={p.grain !== 'range' ? () => go(p.grain as 'day' | 'week' | 'month', p.prev.from) : undefined}>
          <Text style={{ fontSize: 12, fontWeight: '700', color: colors.forestMuted }}>{p.prevLabel}</Text>
          {hasPrev ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 4, columnGap: 8 }}>
              <Text style={{ fontSize: 18, fontWeight: '800', color: '#fff' }}>{formatTL(before.revenue)}</Text>
              <Diff cur={totals.revenue} prev={before.revenue} money onDark />
            </View>
          ) : narposPrev ? (
            <NarposCompare label={`${monthTitle(p.prev.from)}, Narpos${p.ongoing ? ', ayın tamamı' : ''}`} cur={totals.revenue} n={narposPrev} running={p.ongoing} />
          ) : (
            <Text style={{ fontSize: 14, fontWeight: '700', color: '#fff', marginTop: 4 }}>O dönemde kasa açılmamış, karşılaştıracak veri yok.</Text>
          )}
        </CompareBox>
        {lastYear && p.ongoing && (
          // Süren ay (kullanıcı 2027-01-02): just last year's total, one small line.
          <Pressable onPress={() => go('month', lastYear.month)} accessibilityRole="button" testID="reports-last-year" style={{ marginTop: 10 }}>
            <Text style={{ fontSize: 12, fontWeight: '700', color: colors.forestMuted }}>
              Geçen yıl {monthName(lastYear.month)}: {formatTL(lastYear.revenue)} ›
            </Text>
          </Pressable>
        )}
        {lastYear && !p.ongoing && (
          <CompareBox testID="reports-last-year" onPress={() => go('month', lastYear.month)}>
            <NarposCompare label={`Geçen yıl ${monthTitle(lastYear.month)}, Narpos${p.ongoing ? ', ayın tamamı' : ''}`} cur={totals.revenue} n={lastYear} />
          </CompareBox>
        )}
      </View>

      <View style={styles.grid}>
        <Card style={styles.stat}>
          <Text style={styles.label}>Satış</Text>
          <Text style={styles.statValue} testID="reports-sales">{sold.sales} hesap</Text>
          {hasPrev && (
            <Text style={styles.rowSub}>
              {p.prevShort} {before.sales} · <Diff cur={sold.sales} prev={before.sales} />
            </Text>
          )}
        </Card>
        <Card style={styles.stat}>
          <Text style={styles.label}>Hesap başı ortalama</Text>
          <Text style={styles.statValue}>{formatTL(avg)}</Text>
          {hasPrev && before.sales > 0 && (
            <Text style={styles.rowSub}>
              {p.prevShort} {formatTL(prevAvg)} · <Diff cur={avg} prev={prevAvg} money />
            </Text>
          )}
        </Card>
      </View>

      <Box title="Kasaya giren para" note="Cironun nakit ve kart dağılımı (iadeler düşülmüş).">
        <Line left="Kart" right={formatTL(totals.card)} />
        <Line left="Nakit" right={formatTL(totals.cash)} />
      </Box>

      <OnAccountBox p={p} account={account} catalog={catalog} />

      {p.grain === 'day' && <HourChart p={p} cur={cur} prev={prev} hasPrev={hasPrev} />}
      {p.grain === 'week' && <WeekChart p={p} cur={cur} prev={prev} go={go} />}
      {p.grain === 'month' && <MonthChart p={p} cur={cur} go={go} />}
      {p.grain === 'range' && (span === 1 ? <HourChart p={p} cur={cur} prev={prev} hasPrev={hasPrev} /> : span <= 14 ? <RangeDays p={p} cur={cur} prev={prev} go={go} /> : <MonthChart p={p} cur={cur} go={go} />)}
      {(p.grain === 'week' || p.grain === 'month' || (p.grain === 'range' && span > 1)) && <BusyHours p={p} cur={cur} />}

      <Box
        title="En çok satanlar, ödemesi alınmayanlarla beraber"
        note={`Adet · ciro${hasPrev ? ` · ${p.prevShort} kaç adet` : ''}. Turuncu "+N": hesaba yazılan, parası bu dönemin cirosunda olmayan adet.`}
        testID="top-products"
      >
        {listed.length === 0 && <Empty text="Bu dönemde satış yok." />}
        {shown.map((r) => {
          const before = prevQty.get(r.productId);
          const unpaid = unpaidQty.get(r.productId) ?? 0;
          return (
            <Line
              key={r.productId}
              left={r.name}
              sub={hasPrev ? (before === undefined ? `${p.prevShort} yoktu` : `${p.prevShort} ${before} adet`) : undefined}
              right={r.quantity > 0 ? `${r.quantity} · ${formatTL(r.revenue)}` : '—'}
              extra={unpaid > 0 ? `+${unpaid} ödenmedi` : undefined}
            />
          );
        })}
        {listed.length > 5 && (
          <Pressable onPress={() => setAllProducts(!allProducts)} accessibilityRole="button" style={{ paddingTop: 10 }}>
            <Text style={{ color: colors.accent, fontWeight: '800', fontSize: 13 }}>
              {allProducts ? 'Daha az göster' : `Tümünü göster (${listed.length})`}
            </Text>
          </Pressable>
        )}
      </Box>

      {products.categories.length > 0 && (
        <Box title="Kategoriler" note="Cironun kategorilere dağılımı (sepet indirimi düşülmeden)">
          <View style={{ flexDirection: 'row', height: 14, borderRadius: 8, overflow: 'hidden', gap: 2 }}>
            {products.categories.map((c, i) => (
              <View key={c.name} style={{ flex: Math.max(c.revenue, 1) / catTotal, backgroundColor: shades[i % shades.length] }} />
            ))}
          </View>
          {products.categories.map((c, i) => (
            <View key={c.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line }}>
              <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: shades[i % shades.length] }} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontWeight: '700', color: colors.text }}>{c.name}</Text>
                <Text style={styles.rowSub}>
                  {c.quantity} adet · %{Math.round((c.revenue / catTotal) * 100)}
                </Text>
              </View>
              <Text style={{ fontSize: 14, fontWeight: '800', color: colors.text }}>{formatTL(c.revenue)}</Text>
            </View>
          ))}
        </Box>
      )}

      <Box title="Cirodan düşenler">
        <Line left="İndirim" sub="%10, %15 ve elle yazılan sepet indirimleri" right={formatTL(totals.discount)} />
        <VoidRows cur={cur} catalog={catalog} total={totals.void} />
        <Line left="İade" sub="Ödendikten sonra geri verilen para" right={formatTL(totals.refunds)} />
        <Line left="Fiyatı değiştirilen" sub="Kasada menü fiyatının altında satılan" right={formatTL(totals.priceChange)} />
        {totals.comp > 0 && <Line left="İkram" sub="Eski kayıtlar" right={formatTL(totals.comp)} />}
      </Box>

      {/* Rapor dökümü (2026-11-23): this period as a PDF to share. */}
      <Pressable
        onPress={() => {
          const st = periodStatement({
            title: p.title,
            prevLabel: p.prevLabel,
            before: hasPrev ? before : null,
            cur,
            catalog,
            account: {
              products: account.products.map((u) => ({ productId: u.productId, name: productNames.get(u.productId) ?? u.name, quantity: u.quantity })),
              open: account.open.tabs.map((r) => ({ label: tabLabel(r.tab, catalog.tables), quantity: r.quantity, amount: r.amount })),
              later: account.later.tabs.map((r) => ({
                label: tabLabel(r.tab, catalog.tables),
                quantity: r.quantity,
                amount: r.amount,
                paid: r.tab.closed_at ? formatShortDay(istanbulDay(r.tab.closed_at)) : undefined,
              })),
            },
            split: {
              fresh: split.fresh,
              carried: split.carried,
              ownLabel: ownOrdersLabel(p),
              tabs: split.tabs.map((x) => ({ label: tabLabel(x.tab, catalog.tables), amount: x.amount })),
            },
            now: new Date().toISOString(),
            from: p.from,
            to: p.to,
          });
          setExporting('busy');
          sharePdf(st.html, st.fileName).then(
            () => setExporting(null),
            (e: unknown) => setExporting(e instanceof Error ? e.message : String(e)),
          );
        }}
        disabled={exporting === 'busy'}
        accessibilityRole="button"
        testID="report-export"
        style={{
          height: 50,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.panel,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: exporting === 'busy' ? 0.5 : 1,
        }}
      >
        <Text style={{ fontSize: 15, fontWeight: '800', color: colors.text }}>Bu raporu paylaş (PDF)</Text>
      </Pressable>
      {exporting && exporting !== 'busy' && <Text style={styles.error}>Rapor hazırlanamadı: {exporting}</Text>}
    </>
  );
}

/**
 * Kullanıcı 2026-12-18: what was given out on account in this period and is
 * not in its ciro (tab still open, or paid on a later day).
 */
/**
 * Ciro ayrımı (kullanıcı 2026-12-30): an old tab paid in this period made the
 * ciro look bigger. The money for the period's own orders and the money for
 * tabs carried over from before, each on its own row.
 */
function ownOrdersLabel(p: Period): string {
  if (p.grain === 'day' || p.from === p.to) return p.from === todayIstanbul() ? 'Bugün alınan siparişler' : 'Bu gün alınan siparişler';
  return p.grain === 'week' ? 'Bu hafta alınan siparişler' : p.grain === 'month' ? 'Bu ay alınan siparişler' : 'Bu aralıkta alınan siparişler';
}

function CiroSplitRows({ p, split, catalog }: { p: Period; split: CiroSplit; catalog: Catalog }) {
  const own = ownOrdersLabel(p);
  const row = { flexDirection: 'row', justifyContent: 'space-between', gap: 8 } as const;
  const label = { flex: 1, fontSize: 13, fontWeight: '700', color: colors.forestMuted } as const;
  const value = { fontSize: 14, fontWeight: '800', color: '#fff' } as const;
  // One line; the tabs open on tap (kullanıcı 2027-01-02: a month can list many).
  const [open, setOpen] = useState(false);
  return (
    <View style={{ marginTop: 12, gap: 6 }} testID="ciro-split">
      <View style={row}>
        <Text style={label}>{own}</Text>
        <Text style={value} testID="ciro-fresh">{formatTL(split.fresh)}</Text>
      </View>
      <Pressable style={row} onPress={() => setOpen(!open)} accessibilityRole="button" testID="ciro-carried-toggle">
        <Text style={label}>
          Önceden açık kalan hesaplardan
          <Text style={{ fontWeight: '600' }}>{` · ${split.tabs.length} hesap ${open ? '˄' : '˅'}`}</Text>
        </Text>
        <Text style={value} testID="ciro-carried">{formatTL(split.carried)}</Text>
      </Pressable>
      {open && split.tabs.map((t) => (
        <Pressable
          key={t.tab.id}
          onPress={() => router.push(t.tab.status === 'open' ? `/tab/${t.tab.id}` : `/sale/${t.tab.id}`)}
          accessibilityRole="button"
          style={[row, { paddingLeft: 12 }]}
        >
          <Text style={[label, { fontWeight: '600' }]}>
            {tabLabel(t.tab, catalog.tables)} · ilk sipariş {formatShortDay(t.since)}
          </Text>
          <Text style={[label, { flex: 0 }]}>{formatTL(t.amount)}  ›</Text>
        </Pressable>
      ))}
    </View>
  );
}

/**
 * İptal ayrıntısı (kullanıcı 2026-12-30): tap İptal to see which tab, what,
 * how many and when; a big number can be explained from the phone.
 */
function VoidRows({ cur, catalog, total }: { cur: ReportData; catalog: Catalog; total: Kurus }) {
  const [open, setOpen] = useState(false);
  const detail = open ? voidDetails(cur) : null;
  return (
    <>
      <Pressable onPress={() => total > 0 && setOpen(!open)} accessibilityRole="button" testID="void-toggle">
        <Line
          left="İptal"
          sub={total > 0 ? `Masadan çıkarılan ürün ve iptal edilen hesap · ${open ? 'gizle' : 'ayrıntı için dokun'}` : 'Masadan çıkarılan ürün ve iptal edilen hesap'}
          right={`${formatTL(total)}${total > 0 ? (open ? '  ˄' : '  ˅') : ''}`}
        />
      </Pressable>
      {detail?.entries.map((e) => (
        <View key={e.tab.id} style={{ paddingLeft: 12, paddingBottom: 6 }} testID="void-entry">
          <SubLine
            left={`${tabLabel(e.tab, catalog.tables)} · ${e.cancelled ? 'hesap iptal edildi' : 'ürün çıkarıldı'}`}
            sub={`${formatShortDay(istanbulDay(e.lines[0]!.at))} ${formatTime(e.lines[0]!.at)}`}
            right={formatTL(e.amount)}
            onPress={() => router.push(`/sale/${e.tab.id}`)}
          />
          {e.lines.map((l, i) => (
            <Text key={i} style={[styles.rowSub, { paddingLeft: 24 }]} testID="void-line">
              {l.quantity} × {l.name} · {formatTL(l.amount)}
              {e.cancelled ? '' : ` · ${formatTime(l.at)}`}
              {l.reason ? ` · ${l.reason}` : ''}
            </Text>
          ))}
        </View>
      ))}
    </>
  );
}

function OnAccountBox({ p, account, catalog }: { p: Period; account: OnAccount; catalog: Catalog }) {
  const word = p.grain === 'day' || p.from === p.to ? 'gün' : 'dönemde';
  const total = account.open.amount + account.later.amount;
  return (
    <Box
      title="Ödemesi alınmayan satışlar"
      note={`Bu ${word} hesaplara eklenen ama parası bu ${word === 'gün' ? 'günün' : 'dönemin'} cirosunda olmayan ürünler (sepet indirimi öncesi). Ciroya ödendiği gün girer.`}
      testID="on-account"
    >
      {total === 0 ? (
        <Empty text={`Bu ${word} hesaba yazılıp ödenmeyen ürün yok.`} />
      ) : (
        <>
          <Line left="Hâlâ açık hesapta" sub={`${account.open.tabs.length} hesap · ${account.open.quantity} ürün`} right={formatTL(account.open.amount)} tone={account.open.amount > 0 ? colors.unpaid : undefined} />
          {account.open.tabs.map((r) => (
            <SubLine key={r.tab.id} left={tabLabel(r.tab, catalog.tables)} sub={`${r.quantity} ürün`} right={formatTL(r.amount)} onPress={() => router.push(`/tab/${r.tab.id}`)} />
          ))}
          {account.later.tabs.length > 0 && (
            <>
              <Line left="Sonradan ödendi" sub={`${account.later.tabs.length} hesap · ${account.later.quantity} ürün · ödendiği günün cirosunda`} right={formatTL(account.later.amount)} />
              {account.later.tabs.map((r) => (
                <SubLine
                  key={r.tab.id}
                  left={tabLabel(r.tab, catalog.tables)}
                  sub={`${r.quantity} ürün · ${r.tab.closed_at ? formatShortDay(istanbulDay(r.tab.closed_at)) : ''} ödendi`}
                  right={formatTL(r.amount)}
                  onPress={() => router.push(`/sale/${r.tab.id}`)}
                />
              ))}
            </>
          )}
        </>
      )}
    </Box>
  );
}

function SubLine({ left, sub, right, onPress }: { left: string; sub: string; right: string; onPress(): void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, paddingLeft: 12, gap: 8 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>{left}</Text>
        <Text style={styles.rowSub}>{sub}</Text>
      </View>
      <Text style={{ fontSize: 13, fontWeight: '700', color: colors.text }}>{right}  ›</Text>
    </Pressable>
  );
}

function HourChart({ p, cur, prev, hasPrev }: { p: Period; cur: ReportData; prev: ReportData; hasPrev: boolean }) {
  const hours = hourlyRevenue(cur, p.from);
  const before = hourlyRevenue(prev, p.prev.from);
  const used = [...hours.keys()].filter((h) => hours[h]! > 0 || (hasPrev && before[h]! > 0));
  if (used.length === 0) return null;
  const from = Math.min(...used);
  const to = Math.max(...used, from + 5);
  const range = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const peak = range.reduce((best, h) => (hours[h]! > hours[best]! ? h : best), range[0]!);
  return (
    <Box
      title="Saat saat siparişler"
      note={`Siparişin alındığı saate göre, ödenmeyenler dahil; önceki günlerden kalan hesaplar yok.${hasPrev ? ` Çubuk bu gün, kesikli çizgi ${p.prevLabel.split(',')[0]!.toLocaleLowerCase('tr')}.` : ''}`}
    >
      <Columns
        values={range.map((h) => hours[h]!)}
        compare={hasPrev ? range.map((h) => before[h]!) : undefined}
        labels={range.map((h, i) => (i % 2 === 0 ? hh(h) : ''))}
        highlight={range.indexOf(peak)}
        height={130}
      />
      {hours[peak]! > 0 && (
        <View style={{ marginTop: 12, backgroundColor: colors.accentSoft, borderRadius: 10, padding: 10 }}>
          <Text style={{ fontSize: 13, fontWeight: '800', color: colors.forest }}>
            En yoğun saat {hh(peak)}:00–{hh(peak + 1)}:00 · {formatTL(hours[peak]!)}
          </Text>
        </View>
      )}
    </Box>
  );
}

function dayRevenue(data: ReportData): Map<Day, Kurus> {
  return new Map(revenueSeries(data, 'day').map((pt) => [pt.key, pt.totals.revenue]));
}

function BestWorst({ best, worst }: { best: string; worst: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
      <View style={{ flex: 1, backgroundColor: colors.accentSoft, borderRadius: 10, padding: 10 }}>
        <Text style={styles.label}>En iyi gün</Text>
        <Text style={{ fontSize: 13, fontWeight: '800', color: colors.forest }}>{best}</Text>
      </View>
      <View style={{ flex: 1, backgroundColor: colors.greySoft, borderRadius: 10, padding: 10 }}>
        <Text style={styles.label}>En sakin gün</Text>
        <Text style={{ fontSize: 13, fontWeight: '800', color: colors.text }}>{worst}</Text>
      </View>
    </View>
  );
}

function bestWorst(days: [Day, Kurus][], label: (d: Day) => string) {
  const open = days.filter(([, v]) => v > 0);
  if (open.length < 2) return null;
  const sorted = [...open].sort((a, b) => b[1] - a[1]);
  const [b, w] = [sorted[0]!, sorted.at(-1)!];
  return { best: `${label(b[0])} · ${formatTL(b[1])}`, worst: `${label(w[0])} · ${formatTL(w[1])}` };
}

function WeekChart({ p, cur, prev, go }: { p: Period; cur: ReportData; prev: ReportData; go(g: Grain, d: Day): void }) {
  const now = dayRevenue(cur);
  const before = dayRevenue(prev);
  const days = daysBetween(p.from, p.end);
  const bw = bestWorst(
    days.map((d) => [d, now.get(d) ?? 0]),
    (d) => WEEKDAYS[weekdayIndex(d)]!,
  );
  return (
    <Box title="Gün gün" note="Koyu bu hafta, açık geçen hafta. Bir güne dokun, o günün raporu açılır.">
      <Columns
        mode="bar"
        values={days.map((d) => now.get(d) ?? 0)}
        compare={days.map((d) => before.get(addDays(d, -7)) ?? 0)}
        labels={[...WEEKDAYS_SHORT]}
        height={130}
      />
      {bw && <BestWorst {...bw} />}
      <View style={{ marginTop: 8 }}>
        {days
          .filter((d) => d <= p.to)
          .map((d) => (
            <Row
              key={d}
              left={`${WEEKDAYS[weekdayIndex(d)]} · ${shortDate(d)}`}
              right={now.has(d) ? formatTL(now.get(d)!) : 'kapalı'}
              onPress={() => go('day', d)}
              testID="week-day-row"
            />
          ))}
      </View>
    </Box>
  );
}

function MonthChart({ p, cur, go }: { p: Period; cur: ReportData; go(g: Grain, d: Day): void }) {
  const now = dayRevenue(cur);
  const days = daysBetween(p.from, p.end);
  const bw = bestWorst(
    days.map((d) => [d, now.get(d) ?? 0]),
    (d) => `${shortDate(d)} ${WEEKDAYS_SHORT[weekdayIndex(d)]}`,
  );
  // Weeks (Monday–Sunday) that touch this month, only the days inside it.
  const weeks: { start: Day; from: Day; to: Day; revenue: Kurus; open: number }[] = [];
  for (let w = weekStart(p.from); w <= p.to; w = addDays(w, 7)) {
    const from = w < p.from ? p.from : w;
    const to = minDay(addDays(w, 6), p.to);
    const inWeek = daysBetween(from, to).filter((d) => now.has(d));
    weeks.push({ start: w, from, to, revenue: inWeek.reduce((a, d) => a + now.get(d)!, 0), open: inWeek.length });
  }
  const maxWeek = Math.max(1, ...weeks.map((w) => w.revenue));
  return (
    <>
      <Box title="Hafta hafta" note="Bir haftaya dokun, o haftanın raporu açılır.">
        {weeks.map((w, i) => (
          <Pressable key={w.start} onPress={() => go('week', w.start)} accessibilityRole="button" testID="month-week-row">
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line, gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontWeight: '700', color: colors.text }}>{rangeText(w.from, w.to)}</Text>
                <Text style={styles.rowSub}>
                  {w.open} gün açık
                  {i > 0 && weeks[i - 1]!.revenue > 0 && w.revenue > 0 ? ` · önceki haftaya göre ` : ''}
                  {i > 0 && weeks[i - 1]!.revenue > 0 && w.revenue > 0 ? <Diff cur={w.revenue} prev={weeks[i - 1]!.revenue} money /> : null}
                </Text>
              </View>
              <View style={{ width: 70, height: 8, backgroundColor: colors.line, borderRadius: 4 }}>
                <View style={{ width: `${(w.revenue / maxWeek) * 100}%`, height: 8, backgroundColor: colors.accent, borderRadius: 4 }} />
              </View>
              <Text style={{ width: 84, textAlign: 'right', fontSize: 14, fontWeight: '800', color: colors.text }}>{formatTL(w.revenue)}</Text>
            </View>
          </Pressable>
        ))}
      </Box>
      <Box title="Gün gün" note="Her çubuk bir gün, boşluk kapalı gün.">
        <Columns
          mode="line"
          values={days.map((d) => now.get(d) ?? 0)}
          labels={days.map((d, i) => (i % 7 === 0 ? String(dayNum(d)) : ''))}
          height={110}
        />
        {bw && <BestWorst {...bw} />}
      </Box>
    </>
  );
}

function RangeDays({ p, cur, prev, go }: { p: Period; cur: ReportData; prev: ReportData; go(g: Grain, d: Day): void }) {
  const now = dayRevenue(cur);
  const before = dayRevenue(prev);
  const days = daysBetween(p.from, p.to);
  const prevDays = daysBetween(p.prev.from, p.prev.to);
  const bw = bestWorst(
    days.map((d) => [d, now.get(d) ?? 0]),
    (d) => `${shortDate(d)} ${WEEKDAYS_SHORT[weekdayIndex(d)]}`,
  );
  return (
    <Box title="Gün gün" note={`Koyu bu aralık, açık ${p.prevShort} (aynı sıradaki gün). Bir güne dokun, o günün raporu açılır.`}>
      <Columns
        mode="bar"
        values={days.map((d) => now.get(d) ?? 0)}
        compare={prevDays.map((d) => before.get(d) ?? 0)}
        labels={days.map((d) => String(dayNum(d)))}
        height={130}
      />
      {bw && <BestWorst {...bw} />}
      <View style={{ marginTop: 8 }}>
        {days.map((d) => (
          <Row
            key={d}
            left={`${WEEKDAYS[weekdayIndex(d)]} · ${shortDate(d)}`}
            right={now.has(d) ? formatTL(now.get(d)!) : 'kapalı'}
            onPress={() => go('day', d)}
            testID="range-day-row"
          />
        ))}
      </View>
    </Box>
  );
}

function BusyHours({ p, cur }: { p: Period; cur: ReportData }) {
  const map = heatmap(cur, cur.shifts, p.from, p.to, new Date().toISOString());
  const hours = Array.from({ length: map.toHour - map.fromHour + 1 }, (_, i) => map.fromHour + i);
  const max = Math.max(1, ...map.cells.flat().map((c) => c?.revenue ?? 0));
  if (!map.cells.some((row) => row.some(Boolean))) return null;
  const slot = (s: NonNullable<typeof map.busiest>) => `${WEEKDAYS[s.weekday]} ${hh(s.hour)}:00–${hh(s.hour + 2)}:00`;
  return (
    <Box
      title="Ne zaman yoğunuz?"
      note={
        p.grain === 'week'
          ? 'Her saatte ne kadar sipariş alındı. Koyu çok, açık az, boş kutu o saatte kapalıydı.'
          : 'Her hafta günü ve saatte ortalama ne kadar sipariş alındı. Koyu çok, açık az, boş kutu kapalı.'
      }
      testID="busy-hours"
    >
      <HeatGrid rowLabels={[...WEEKDAYS_SHORT]} hours={hours} rows={map.cells.map((row) => hours.map((h) => (row[h] ? row[h]!.revenue / max : null)))} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
        <Text style={styles.axis}>Az</Text>
        <View style={{ flexDirection: 'row', gap: 2 }}>
          {heat.map((c) => (
            <View key={c} style={{ width: 14, height: 10, borderRadius: 3, backgroundColor: c }} />
          ))}
        </View>
        <Text style={styles.axis}>Çok</Text>
      </View>
      {map.busiest && map.quietest && (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
          <View style={{ flex: 1, backgroundColor: colors.accentSoft, borderRadius: 10, padding: 10 }}>
            <Text style={styles.label}>En yoğun iki saat</Text>
            <Text style={{ fontSize: 13, fontWeight: '800', color: colors.forest }}>{slot(map.busiest)}</Text>
          </View>
          <View style={{ flex: 1, backgroundColor: colors.greySoft, borderRadius: 10, padding: 10 }}>
            <Text style={styles.label}>En sakin iki saat</Text>
            <Text style={{ fontSize: 13, fontWeight: '800', color: colors.text }}>{slot(map.quietest)}</Text>
          </View>
        </View>
      )}
    </Box>
  );
}

/** Ay görünümünde aylar listesi (eski "Ay ay satışlar"): the last 12 months, newest first. */
/** This system's months (ciro, sales) plus the Narpos months, oldest first. */
function useMonthRows() {
  // Only ciro and sales counts: no lines (a year of tab_items made this slow,
  // 2026-12-27). The past months are final and read once per session.
  const { data } = useLive(
    async () => {
      const today = todayIstanbul();
      const thisMonth = monthStart(today);
      const [past, current] = await Promise.all([
        loadReportData(monthStart(addDays(thisMonth, -335)), addDays(thisMonth, -1), { items: false }),
        loadReportData(thisMonth, today, { items: false }),
      ]);
      return {
        shifts: [...past.shifts, ...current.shifts],
        tabs: [...past.tabs, ...current.tabs],
        items: [],
        payments: [...past.payments, ...current.payments],
        refunds: [...past.refunds, ...current.refunds],
      };
    },
    [],
    { key: 'months' },
  );
  // Narpos dönemi (2027-01-02): the old app's months too.
  return allMonths(data ? revenueSeries(data, 'month').map((m) => ({ key: m.key, revenue: m.totals.revenue, sales: m.totals.salesCount })) : []);
}

const MONTHS_SHORT = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
/** "478 bin ₺" for the month grid. */
const compactTL = (k: Kurus) => (k >= 1_000_00 ? `${Math.round(k / 100_000).toLocaleString('tr-TR')} bin ₺` : formatTL(k));

/** Ay başlığına dokununca (kullanıcı 2027-01-02): every month of every year with its ciro. */
function MonthSheet({ current, onClose, onPick }: { current: Day; onClose(): void; onPick(m: Day): void }) {
  const months = useMonthRows();
  const today = todayIstanbul();
  const [year, setYear] = useState(Number(current.slice(0, 4)));
  const first = months.length ? Number(months[0]!.month.slice(0, 4)) : year;
  const last = Number(today.slice(0, 4));
  const byMonth = new Map(months.map((m) => [m.month, m]));
  const total = months.filter((m) => m.month.startsWith(`${year}-`)).reduce((a, m) => a + m.revenue, 0);
  const arrow = { width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: 'center' as const, justifyContent: 'center' as const };
  return (
    <Sheet title="Ay seç" onClose={onClose}>
      <Text style={sheetStyles.sheetTitle}>Ay seç</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Pressable onPress={() => year > first && setYear(year - 1)} disabled={year <= first} accessibilityRole="button" accessibilityLabel="Önceki yıl" style={[arrow, year <= first && { opacity: 0.35 }]}>
          <Text style={{ fontSize: 22, fontWeight: '700', color: colors.text }}>‹</Text>
        </Pressable>
        <View style={{ alignItems: 'center' }}>
          <Text style={{ fontSize: 18, fontWeight: '800', color: colors.text }} testID="month-sheet-year">{year}</Text>
          <Text style={styles.rowSub}>{total > 0 ? `Yıl toplamı ${formatTL(total)}` : ' '}</Text>
        </View>
        <Pressable onPress={() => year < last && setYear(year + 1)} disabled={year >= last} accessibilityRole="button" accessibilityLabel="Sonraki yıl" style={[arrow, year >= last && { opacity: 0.35 }]}>
          <Text style={{ fontSize: 22, fontWeight: '700', color: colors.text }}>›</Text>
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {MONTHS_SHORT.map((name, i) => {
          const key = `${year}-${String(i + 1).padStart(2, '0')}-01` as Day;
          const row = byMonth.get(key);
          const future = key > today;
          const selected = key === current;
          return (
            <Pressable
              key={key}
              disabled={future}
              onPress={() => onPick(key)}
              accessibilityRole="button"
              testID="month-cell"
              style={{
                width: '31%',
                flexGrow: 1,
                paddingVertical: 10,
                paddingHorizontal: 8,
                borderRadius: 12,
                backgroundColor: selected ? colors.accent : colors.panel,
                opacity: future ? 0.35 : 1,
              }}
            >
              <Text style={{ fontSize: 14, fontWeight: '800', color: selected ? '#fff' : colors.text }}>{name}</Text>
              <Text style={{ fontSize: 12, fontWeight: '700', color: selected ? '#fff' : row ? colors.text : colors.muted, marginTop: 2 }} numberOfLines={1} adjustsFontSizeToFit>
                {row ? compactTL(row.revenue) : future ? ' ' : '—'}
              </Text>
              <Text style={{ fontSize: 10, fontWeight: '700', color: selected ? '#fff' : colors.muted }}>{row?.source === 'narpos' ? 'Narpos' : key === monthStart(today) ? 'süren ay' : ' '}</Text>
            </Pressable>
          );
        })}
      </View>
    </Sheet>
  );
}

function MonthList({ current, onPick }: { current: Day; onPick(m: Day): void }) {
  const months = useMonthRows();
  const years = yearTotals(months);
  return (
    <>
      <Section title="Yıllar">
        <Label>Her yıl, önceki yılın aynı aylarıyla kıyaslanır.</Label>
        {[...years].reverse().map((y) => (
          <View
            key={y.year}
            testID="year-row"
            style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 12, borderRadius: 12, backgroundColor: colors.panel, marginTop: 6 }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '800', color: colors.text }}>{y.year}</Text>
              <Text style={styles.rowSub}>
                {y.months} ay · ortalama {formatTL(Math.round(y.revenue / Math.max(1, y.months)))}
                {y.change !== null && y.compared === y.months && String(y.year) !== todayIstanbul().slice(0, 4) ? ` · önceki yıla göre ${y.change >= 0 ? '+' : '−'}%${Math.abs(y.change)}` : ''}
              </Text>
            </View>
            <Text style={{ fontSize: 15, fontWeight: '800', color: colors.text }}>{formatTL(y.revenue)}</Text>
          </View>
        ))}
      </Section>
      <Section title="Aylar">
        <Label>Bir aya dokun, o ayın raporu açılır. "Narpos" yazanlar eski kasadan.</Label>
        {[...months].reverse().map((m, idx, list) => {
          // The running month is not compared with whole months.
          const running = m.month === monthStart(todayIstanbul());
          const prev = running ? null : (list[idx + 1]?.revenue ?? null);
          const lastYear = running ? undefined : months.find((x) => x.month === `${Number(m.month.slice(0, 4)) - 1}${m.month.slice(4)}`);
          return (
            <Pressable key={m.month} onPress={() => onPick(m.month)} accessibilityRole="button" testID="month-row">
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingVertical: 10,
                  paddingHorizontal: 12,
                  borderRadius: 12,
                  backgroundColor: m.month === current ? colors.accentSoft : colors.panel,
                  marginTop: 6,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, fontWeight: '800', color: colors.text }}>{monthTitle(m.month)}</Text>
                  <Text style={styles.rowSub}>
                    {m.source === 'narpos' ? 'Narpos' : `${m.sales} satış`}
                    {prev !== null && prev > 0 ? ' · önceki ay ' : ''}
                    {prev !== null && prev > 0 ? <Diff cur={m.revenue} prev={prev} money /> : null}
                    {lastYear ? ` · geçen yıl ${lastYear.revenue <= m.revenue ? '+' : '−'}%${Math.abs(percentChange(m.revenue, lastYear.revenue) ?? 0)}` : ''}
                  </Text>
                </View>
                <Text style={{ fontSize: 15, fontWeight: '800', color: colors.text }}>{formatTL(m.revenue)}</Text>
              </View>
            </Pressable>
          );
        })}
      </Section>
    </>
  );
}
