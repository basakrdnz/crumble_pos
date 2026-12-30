import {
  addDays,
  busyness,
  BUSY_WINDOW_MINUTES,
  ciroSplit,
  compareSoFar,
  dayBounds,
  formatTL,
  heatmap,
  hourlyRevenue,
  monthStart,
  periodSales,
  periodTotals,
  type ReportData,
  sumKurus,
  todayIstanbul,
  weekdayIndex,
  unpaidSince,
  WEEKDAYS_SHORT,
} from '@crumble/shared';
import { router, useFocusEffect } from 'expo-router';
import { setStatusBarStyle } from 'expo-status-bar';
import { useCallback, useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, fonts } from '../../components/theme';
import { Card, Columns, Delta, Fact, Label, LastSync, Screen, StatusCard, useNarrow } from '../../components/ui';
import { loadCarried, loadCatalog, loadItemsSince, loadOpenShift, loadOpenTabTotals, loadRecentHelpCall, loadReportData } from '../../lib/data';
import { formatDay, formatTime, tabLabel } from '../../lib/format';
import { helpPreference } from '../../lib/push';
import { useLive } from '../../lib/useLive';
import { pushWidget } from '../../lib/widget';

const WEEKDAY_LONG = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

function onlyDay(data: ReportData, day: string): ReportData {
  const shifts = data.shifts.filter((s) => s.opened_at && formatDayKey(s.opened_at) === day);
  const ids = new Set(shifts.map((s) => s.id));
  return {
    shifts,
    // All tabs: ciro takes the lines added in the day's shift, whenever the tab closes.
    tabs: data.tabs,
    items: data.items,
    payments: data.payments.filter((p) => ids.has(p.shift_id)),
    refunds: data.refunds.filter((r) => ids.has(r.shift_id)),
  };
}
const formatDayKey = (iso: string) => new Date(Date.parse(iso) + 3 * 3_600_000).toISOString().slice(0, 10);

/** Bugün (B1, 2026-10-30): live takings with "so far" comparisons and the hour chart. */
export default function Today() {
  // The forest-green hero needs white status bar text; the other tabs are light.
  useFocusEffect(
    useCallback(() => {
      setStatusBarStyle('light');
      return () => setStatusBarStyle('dark');
    }, []),
  );
  const narrow = useNarrow();
  const { data, error, refreshing, reload } = useLive(async () => {
    const today = todayIstanbul();
    const from = [addDays(today, -7), monthStart(today)].sort()[0]!;
    const now = new Date().toISOString();
    const since = new Date(Date.parse(now) - BUSY_WINDOW_MINUTES * 60_000).toISOString();
    const [report, open, catalog, openShift, recent, help] = await Promise.all([
      loadReportData(from, today),
      loadOpenTabTotals(),
      loadCatalog(),
      loadOpenShift(),
      loadItemsSince(since),
      // Not on a phone that turned help calls off (Ayarlar).
      helpPreference().then((on) => (on ? loadRecentHelpCall(Date.parse(now)) : null)),
    ]);
    // Ciro ayrımı (2026-12-30): today's money for tabs carried over from before.
    const carried = await loadCarried(onlyDay(report, today));
    return { today, report, open, catalog, openShift, recent, help, now, carried };
  });
  // The home screen widget shows the same numbers (2026-12-15).
  useEffect(() => {
    if (data) void pushWidget(data);
  }, [data]);

  if (!data) return <Screen title="Bugün" refreshing={refreshing} onRefresh={() => void reload()} error={error}>{null}</Screen>;

  const { today, report, catalog, now } = data;
  const open = data.open.rows;
  // Taken today on tabs still open: not ciro until paid (kullanıcı 2026-12-13).
  const unpaid = unpaidSince(open.map((o) => o.tab), data.open.items, dayBounds(today).start);
  const todayData = onlyDay(report, today);
  const totals = periodTotals(todayData);
  const split = ciroSplit(todayData, data.carried);
  // Today's own sales: a tab carried over from before is not one (2026-12-30).
  const sold = periodSales(todayData);
  const cmp = compareSoFar(report, now);
  const weekday = weekdayIndex(today);
  const currentHour = Number(formatTime(now).slice(0, 2));

  // Today's hours against this month's average for the same weekday (before today).
  const avg = today > monthStart(today) ? heatmap(report, report.shifts, monthStart(today), addDays(today, -1), now).cells[weekday]! : [];
  // What was ordered each hour, open tabs too; old orders are not today's (2026-12-30).
  const hours = hourlyRevenue({ ...report, extraTabs: open.map((o) => o.tab), extraItems: data.open.items }, today);
  const openHours = [...hours.keys()].filter((h) => hours[h]! > 0 || avg[h]);
  const from = Math.min(...(openHours.length ? openHours : [8]), currentHour);
  const to = Math.max(...(openHours.length ? openHours : [20]), currentHour);
  const range = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const peak = range.reduce((best, h) => (hours[h]! > (hours[best] ?? 0) ? h : best), range[0]!);
  const hasAvg = avg.some((c) => c);

  const seated = open.filter((o) => o.tab.kind !== 'quick');
  const oldest = [...seated].sort((a, b) => a.tab.opened_at.localeCompare(b.tab.opened_at))[0]?.tab;
  const openTotal = sumKurus(seated.map((o) => o.total));
  const busy = busyness(data.recent, catalog, [...report.tabs, ...open.map((o) => o.tab)], now);
  const minutes = oldest ? Math.round((Date.parse(now) - Date.parse(oldest.opened_at)) / 60_000) : 0;

  const hero = (
    <View style={[s.hero, { paddingTop: 16 }]}>
      <View style={s.heroTop}>
        <Text style={s.brand}>CRUMBLE</Text>
        <LastSync onDark />
      </View>
      <Text style={s.heroLabel}>
        Bugün · {formatDay(today)} · {formatTime(now)}
      </Text>
      <Text style={[s.heroBig, narrow && { fontSize: 34 }]} testID="today-revenue" numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.15}>
        {formatTL(totals.revenue)}
      </Text>
      {split.carried > 0 && (
        <View style={s.split} testID="today-split">
          <View style={s.splitRow}>
            <Text style={s.splitLabel}>Bugün alınan siparişler</Text>
            <Text style={s.splitValue} testID="today-fresh">{formatTL(split.fresh)}</Text>
          </View>
          <View style={s.splitRow}>
            <Text style={s.splitLabel} numberOfLines={2}>
              Önceden açık kalan hesaplardan
              {split.tabs.length <= 2 ? ` (${split.tabs.map((t) => tabLabel(t.tab, catalog.tables)).join(', ')})` : ` (${split.tabs.length} hesap)`}
            </Text>
            <Text style={s.splitValue} testID="today-carried">{formatTL(split.carried)}</Text>
          </View>
        </View>
      )}
      {unpaid.amount > 0 && (
        // Not in the ciro above: it counts when paid (kullanıcı 2026-12-13).
        <Pressable onPress={() => router.push('/open-tabs')} accessibilityRole="button" testID="today-unpaid">
          <Text style={s.unpaid} numberOfLines={2} maxFontSizeMultiplier={1.15}>
            <Text style={s.unpaidValue}>+{formatTL(unpaid.amount)}</Text> açık hesaplarda · bugün {unpaid.items} ürün, ödenince ciroya girer  ›
          </Text>
        </Pressable>
      )}
      <View style={s.compare}>
        <View style={s.compareRow}>
          <Text style={s.compareLabel}>Dün bu saatte</Text>
          <Text style={s.compareValue}>{formatTL(cmp.yesterday.revenue)}</Text>
          <View style={s.comparePct}>
            <Delta value={cmp.vsYesterday} onDark size={14} />
          </View>
        </View>
        <View style={[s.compareRow, s.compareRule]}>
          <Text style={s.compareLabel}>Geçen {WEEKDAY_LONG[weekday]}</Text>
          <Text style={s.compareValue}>{formatTL(cmp.lastWeek.revenue)}</Text>
          <View style={s.comparePct}>
            <Delta value={cmp.vsLastWeek} onDark size={14} />
          </View>
        </View>
      </View>
      <StatusCard busy={busy} openedAt={data.openShift?.opened_at ?? null} />
      <View style={s.heroGrid}>
        <View style={s.heroCell}>
          <Text style={s.heroCellLabel}>Nakit</Text>
          <Text style={[s.heroCellValue, narrow && { fontSize: 13 }]} testID="today-cash" numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.15}>
            {formatTL(totals.cash)}
          </Text>
        </View>
        <View style={s.heroCell}>
          <Text style={s.heroCellLabel}>Kart</Text>
          <Text style={[s.heroCellValue, narrow && { fontSize: 13 }]} testID="today-card" numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.15}>
            {formatTL(totals.card)}
          </Text>
        </View>
        <Pressable style={s.heroCell} onPress={() => router.navigate('/sales')} accessibilityRole="button" testID="today-sales-link">
          <Text style={s.heroCellLabel}>Satış</Text>
          <Text style={[s.heroCellValue, narrow && { fontSize: 13 }]} testID="today-count" numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.15}>
            {sold.sales}
          </Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <Screen hero={hero} refreshing={refreshing} onRefresh={() => void reload()} error={error}>
      {data.help && (
        // Yardım çağrısı (2026-11-28): also here, in case the push was missed.
        <Pressable
          style={[s.help, data.help.responder ? s.helpDone : null]}
          onPress={() => router.push(`/help/${data.help!.id}`)}
          accessibilityRole="button"
          testID="today-help"
        >
          <Text style={s.helpTitle}>{data.help.responder ? `${data.help.responder} geliyor` : 'Kasada yardım lazım'}</Text>
          <Text style={s.helpSub}>
            Çağrı {formatTime(data.help.created_at)} · {data.help.responder ? 'cevaplandı' : 'kim geliyor? dokun ve seç'}
          </Text>
        </Pressable>
      )}
      <Card>
        <Label>
          Saat saat siparişler · bugün{hasAvg ? ` ve bu ayın ${WEEKDAY_LONG[weekday]} ortalaması` : ''}
        </Label>
        <View style={{ marginTop: 10 }}>
          <Columns
            values={range.map((h) => hours[h]!)}
            compare={hasAvg ? range.map((h) => avg[h]?.revenue ?? null) : undefined}
            labels={range.map((h, i) => (i % 3 === 0 ? String(h).padStart(2, '0') : ''))}
            highlight={hours[peak]! > 0 ? range.indexOf(peak) : undefined}
          />
        </View>
        <View style={s.legend}>
          <Text style={s.legendText}>■ Bugün</Text>
          {hasAvg && <Text style={s.legendText}>- - Ortalama</Text>}
        </View>
      </Card>
      <Card style={{ paddingVertical: 4 }}>
        {hours[peak]! > 0 && (
          <Fact tone="up">
            En yoğun saat {String(peak).padStart(2, '0')}:00–{String(peak + 1).padStart(2, '0')}:00 · {formatTL(hours[peak]!)}
          </Fact>
        )}
        <Pressable onPress={() => router.push('/open-tabs')} accessibilityRole="button" testID="today-open-tabs">
          <Fact tone="info">
            Açık hesap {seated.length} · {formatTL(openTotal)}
            {oldest ? ` · en eskisi ${tabLabel(oldest, catalog.tables)}, ${Math.floor(minutes / 60)} sa ${minutes % 60} dk` : ''}  ›
          </Fact>
        </Pressable>
        <Fact tone="down">
          İndirim {formatTL(totals.discount)} · İptal {formatTL(totals.void)} · İade {formatTL(totals.refunds)}
        </Fact>
      </Card>
      <Text style={s.foot} testID="today-basket">
        {WEEKDAYS_SHORT[weekday]} · ortalama sepet {formatTL(sold.sales ? Math.round(sold.salesTotal / sold.sales) : 0)}
      </Text>
    </Screen>
  );
}

const s = StyleSheet.create({
  help: { backgroundColor: colors.danger, borderRadius: 16, padding: 16, marginBottom: 12 },
  helpDone: { backgroundColor: colors.accent },
  helpTitle: { fontFamily: fonts.heavy, fontSize: 18, color: '#FFFFFF' },
  helpSub: { marginTop: 4, fontFamily: fonts.semibold, fontSize: 14, color: 'rgba(255,255,255,0.88)' },
  hero: { backgroundColor: colors.forest, paddingHorizontal: 20, paddingBottom: 22, borderBottomLeftRadius: 28, borderBottomRightRadius: 28 },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { fontFamily: fonts.brand, color: '#fff', fontSize: 14, letterSpacing: 2.5 },
  heroLabel: { marginTop: 16, fontSize: 13, fontFamily: fonts.bold, color: colors.forestMuted },
  heroBig: { fontSize: 42, fontFamily: fonts.heavy, color: '#fff', marginTop: 2 },
  unpaid: { marginTop: 2, fontSize: 13, fontFamily: fonts.semibold, color: colors.forestMuted },
  unpaidValue: { fontFamily: fonts.heavy, color: '#fff' },
  split: { marginTop: 4, gap: 2 },
  splitRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  splitLabel: { flex: 1, fontSize: 13, fontFamily: fonts.semibold, color: colors.forestMuted },
  splitValue: { fontSize: 13, fontFamily: fonts.heavy, color: '#fff' },
  // Tasarım D (2026-11-04): the comparisons as a two-row list, larger than the old pills.
  compare: { marginTop: 10, backgroundColor: colors.forestChip, borderRadius: 14, overflow: 'hidden' },
  compareRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8 },
  compareRule: { borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.08)' },
  compareLabel: { flex: 1, fontSize: 14, fontFamily: fonts.bold, color: colors.forestMuted },
  compareValue: { fontSize: 14, fontFamily: fonts.heavy, color: '#fff' },
  comparePct: { minWidth: 52, alignItems: 'flex-end' },
  heroGrid: { flexDirection: 'row', gap: 8, marginTop: 14 },
  heroCell: { flex: 1, backgroundColor: colors.forestChip, borderRadius: 14, padding: 10 },
  heroCellLabel: { fontSize: 11, fontFamily: fonts.bold, color: colors.forestMuted },
  heroCellValue: { fontSize: 16, fontFamily: fonts.heavy, color: '#fff', marginTop: 2 },
  legend: { flexDirection: 'row', gap: 14, marginTop: 8 },
  legendText: { fontSize: 11, fontFamily: fonts.bold, color: colors.muted },
  foot: { fontSize: 12, fontFamily: fonts.semibold, color: colors.muted, textAlign: 'center' },
});
