import { formatTL, istanbulDay, periodStart, sumKurus, todayIstanbul } from '@crumble/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { DayPicker } from '../../components/pickers';
import { Badge, type BadgeTone, Card, Empty, Label, Row, Screen, styles } from '../../components/ui';
import { loadCatalog, loadReportData } from '../../lib/data';
import { formatShortDay, formatTime, tabLabel } from '../../lib/format';
import { useLive } from '../../lib/useLive';

/** Satışlar (plan §6.2): sales of a day, newest first, with how they were paid. */
export default function Sales() {
  const [day, setDay] = useState(todayIstanbul());
  const { data, error, refreshing, reload } = useLive(
    async () => Promise.all([loadReportData(day, day), loadCatalog()]),
    [day],
  );

  const rows = data
    ? [...data[0].tabs]
        // Tabs closed that day. An emptied quick-sale cart is not a sale (2026-11-04).
        .filter((t) => t.status !== 'open' && !(t.status === 'void' && t.kind === 'quick'))
        .filter((t) => data[0].shifts.some((sh) => sh.id === t.closed_shift_id))
        .sort((a, b) => (b.closed_at ?? '').localeCompare(a.closed_at ?? ''))
        .map((tab) => {
          const pays = data[0].payments.filter((p) => p.tab_id === tab.id);
          const refunded = sumKurus(data[0].refunds.filter((r) => r.tab_id === tab.id).map((r) => r.amount));
          const methods = [...new Set(pays.map((p) => (p.method === 'cash' ? 'Nakit' : 'Kart')))].join(' + ');
          const [tone, status]: [BadgeTone, string] =
            tab.status === 'void'
              ? ['danger', 'İptal']
              : refunded > 0
                ? ['grey', `İade ${formatTL(refunded)}`]
                : [methods.includes('+') ? 'info' : 'ok', methods || 'Ödemesiz'];
          return { tab, label: tabLabel(tab, data[1].tables), tone, status };
        })
    : [];
  // Tabs opened before this day and paid on it are not the day's own sales
  // (kullanıcı 2026-12-30): listed apart, out of the count and the total.
  const start = data ? periodStart(data[0].shifts) : Infinity;
  const isOld = (r: (typeof rows)[number]) => Date.parse(r.tab.opened_at) < start;
  const own = rows.filter((r) => !isOld(r));
  const old = rows.filter(isOld);
  const paid = own.filter((r) => r.tab.status === 'paid');
  const row = ({ tab, label, tone, status }: (typeof rows)[number], carried = false) => (
    <Row
      key={tab.id}
      left={`${formatTime(tab.closed_at!)} · ${label}`}
      sub={carried ? `${formatShortDay(istanbulDay(tab.opened_at))} açıldı` : undefined}
      right={tab.status === 'void' ? '—' : formatTL(tab.total ?? 0)}
      badge={<Badge tone={tone}>{status}</Badge>}
      onPress={() => router.push(`/sale/${tab.id}`)}
      testID={carried ? 'sale-row-old' : 'sale-row'}
    />
  );

  return (
    <Screen title="Satışlar" refreshing={refreshing} onRefresh={() => void reload()} error={error}>
      <DayPicker day={day} onChange={setDay} />
      <Card style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12 }}>
        <Label>{paid.length} satış</Label>
        <Text style={styles.rowRight} testID="sales-total">
          {formatTL(sumKurus(paid.map((r) => r.tab.total ?? 0)))}
        </Text>
      </Card>
      <Card style={{ paddingVertical: 4 }}>
        {own.map((r) => row(r))}
        {data && own.length === 0 && (
          <View>
            <Empty text="Bu gün satış yok." />
          </View>
        )}
      </Card>
      {old.length > 0 && (
        <>
          <Label>Önceden açık kalan, bu gün kapanan hesaplar</Label>
          <Card style={{ paddingVertical: 4 }}>
            {old.map((r) => row(r, true))}
          </Card>
        </>
      )}
    </Screen>
  );
}
