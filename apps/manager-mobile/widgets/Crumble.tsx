// Ana ekran ve kilit ekranı widget'ı (2026-12-15, kullanıcı; Design artifact
// https://claude.ai/artifact/KSbSNj5rX52oNrAWvYo6EB). The layout below runs
// in the widget's own runtime ('widget' directive): no imports at run time,
// no hooks, nothing declared outside the function. The app computes every
// number (widgetProps in @crumble/shared) and sends it with updateSnapshot.
//
// Gizli mod: ₺ amounts start as stars; the eye button flips them in the
// widget without opening the app; a tap anywhere else opens the app. The
// next snapshot from the app starts hidden again. The lock screen never shows
// amounts (it is in everyone's view).
import {
  Button,
  Chart,
  Gauge,
  HStack,
  Image,
  Spacer,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import {
  background,
  buttonStyle,
  containerBackground,
  font,
  foregroundStyle,
  frame,
  gaugeStyle,
  lineLimit,
  minimumScaleFactor,
  monospacedDigit,
  padding,
  shapes,
} from '@expo/ui/swift-ui/modifiers';
import type { WidgetProps } from '@crumble/shared';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';

const CrumbleWidget = (props: WidgetProps, environment: WidgetEnvironment) => {
  'widget';
  const forest = '#1E3A2B';
  const chip = '#284836';
  const white = '#FFFFFF';
  const muted = '#B9CFC0';
  const up = '#9FE0B0';
  const down = '#F2A79C';
  const busyColors = ['#4ADE80', '#F5CF3D', '#EE6A1F', '#F05252'];
  const family = environment.widgetFamily ?? 'systemSmall';
  const masked = props.hideAmounts && props.hidden;
  const money = (value: string, stars: string) => (masked ? stars : value);
  const dot = props.dayOpen ? '#4ADE80' : '#F87171';

  // Lock screen: no amounts.
  if (family === 'accessoryInline') {
    return <Text>{'Crumble · ' + props.sales + ' satış · ' + props.busyLabel}</Text>;
  }
  if (family === 'accessoryCircular') {
    return (
      <Gauge
        value={props.dayOpen ? (props.busyLevel + 1) / 4 : 0}
        min={0}
        max={1}
        currentValueLabel={<Text modifiers={[font({ size: 15, weight: 'bold' }), monospacedDigit()]}>{String(props.sales)}</Text>}
        modifiers={[gaugeStyle('circularCapacity'), containerBackground('#00000000', 'widget')]}
      />
    );
  }
  if (family === 'accessoryRectangular') {
    return (
      <VStack alignment="leading" spacing={1} modifiers={[containerBackground('#00000000', 'widget')]}>
        <Text modifiers={[font({ size: 13, weight: 'bold' })]}>Crumble · bugün</Text>
        <Text modifiers={[font({ size: 15, weight: 'heavy' })]}>{props.sales + ' satış'}</Text>
        <Text modifiers={[font({ size: 12, weight: 'medium' }), lineLimit(1)]}>
          {props.dayOpen ? props.busyLabel + ' · ' + props.at : props.status}
        </Text>
      </VStack>
    );
  }

  const eye = props.hideAmounts ? (
    <Button
      target="eye"
      onPress={() => Object.assign({}, props, { hidden: !props.hidden })}
      modifiers={[buttonStyle('plain')]}
    >
      <Image
        systemName={props.hidden ? 'eye.slash' : 'eye'}
        size={14}
        color={props.hidden ? white : forest}
        modifiers={[frame({ width: 30, height: 30 }), background(props.hidden ? '#FFFFFF29' : white, shapes.circle())]}
      />
    </Button>
  ) : null;

  const header = (
    <HStack spacing={6}>
      <Text modifiers={[font({ size: 16, design: 'serif' }), foregroundStyle(white)]}>Crumble</Text>
      <Image systemName="circle.fill" size={7} color={dot} />
      <Spacer />
      {eye}
    </HStack>
  );

  const label = (text: string) => (
    <Text modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle(muted), lineLimit(1)]}>{text}</Text>
  );

  const revenue = (size: number) => (
    <Text
      modifiers={[
        font({ size, weight: 'heavy' }),
        foregroundStyle(white),
        monospacedDigit(),
        lineLimit(1),
        minimumScaleFactor(0.6),
      ]}
    >
      {money(props.revenue, '••••• ₺')}
    </Text>
  );

  const compareRow = (name: string, value: string, isUp: boolean) => (
    <HStack>
      {label(name)}
      <Spacer />
      <Text modifiers={[font({ size: 11, weight: 'bold' }), foregroundStyle(value ? (isUp ? up : down) : muted)]}>
        {value || '–'}
      </Text>
    </HStack>
  );

  const footer = (
    <HStack>
      <Text modifiers={[font({ size: 10, weight: 'semibold' }), foregroundStyle(muted), lineLimit(1)]}>
        {props.dayOpen ? props.sales + ' satış · ' + props.busyLabel : props.note || props.status}
      </Text>
      <Spacer />
      <Text modifiers={[font({ size: 10, weight: 'semibold' }), foregroundStyle(muted)]}>{props.at}</Text>
    </HStack>
  );

  const box = (name: string, value: string, color: string) => (
    <VStack
      alignment="leading"
      spacing={1}
      modifiers={[padding({ horizontal: 10, vertical: 7 }), frame({ maxWidth: 1000, alignment: 'leading' }), background(chip, shapes.roundedRectangle({ cornerRadius: 12 }))]}
    >
      {label(name)}
      <Text modifiers={[font({ size: 15, weight: 'heavy' }), foregroundStyle(color), monospacedDigit(), lineLimit(1), minimumScaleFactor(0.6)]}>
        {value}
      </Text>
    </VStack>
  );

  const busyColor = props.dayOpen ? busyColors[props.busyLevel] ?? white : muted;
  const root = [containerBackground(forest, 'widget')];

  if (family === 'systemMedium') {
    return (
      <HStack spacing={14} modifiers={root}>
        <VStack alignment="leading" spacing={2}>
          {header}
          <Spacer />
          {label('Bugün ciro')}
          {revenue(30)}
          <Spacer />
          {compareRow('Dün bu saatte', props.vsYesterday, props.vsYesterdayUp)}
          {compareRow(props.lastWeekLabel, props.vsLastWeek, props.vsLastWeekUp)}
        </VStack>
        <VStack spacing={8}>
          <HStack spacing={8}>
            {box('Satış', String(props.sales), white)}
            {box('Hesap başı', money(props.perSale, '••• ₺'), white)}
          </HStack>
          <HStack spacing={8}>
            {box('Açık hesapta', props.unpaid ? money(props.unpaid, '•••• ₺') : '–', white)}
            {box('Şu an', props.busyLabel, busyColor)}
          </HStack>
          <Text modifiers={[font({ size: 10, weight: 'semibold' }), foregroundStyle(muted), lineLimit(1)]}>
            {props.dayOpen ? 'Güncellendi ' + props.at : props.status + ' · ' + props.at}
          </Text>
        </VStack>
      </HStack>
    );
  }

  if (family === 'systemLarge') {
    const top = props.top.length ? props.top : [{ name: 'Henüz satış yok', qty: 0 }];
    return (
      <VStack alignment="leading" spacing={8} modifiers={root}>
        {header}
        <HStack alignment="bottom">
          <VStack alignment="leading" spacing={1}>
            {label('Bugün ciro · ' + props.status)}
            {revenue(32)}
          </VStack>
          <Spacer />
          <VStack alignment="trailing" spacing={2}>
            <Text modifiers={[font({ size: 11, weight: 'bold' }), foregroundStyle(props.vsYesterdayUp ? up : down)]}>
              {props.vsYesterday ? props.vsYesterday + ' dün bu saatte' : 'dünle kıyas yok'}
            </Text>
            <Text modifiers={[font({ size: 11, weight: 'bold' }), foregroundStyle(props.vsLastWeekUp ? up : down)]}>
              {props.vsLastWeek ? props.vsLastWeek + ' geçen hafta' : 'geçen haftayla kıyas yok'}
            </Text>
          </VStack>
        </HStack>
        {label('Saat saat')}
        <Chart
          type="bar"
          data={props.hours.map((h) => ({ x: h.x, y: masked ? 0 : h.y, color: up }))}
          barStyle={{ cornerRadius: 3 }}
          showGrid={false}
          animate={false}
          modifiers={[frame({ height: 92 })]}
        />
        {label('En çok satanlar')}
        {top.map((p) => (
          <HStack key={p.name}>
            <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(white), lineLimit(1)]}>{p.name}</Text>
            <Spacer />
            <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(muted), monospacedDigit()]}>
              {p.qty ? String(p.qty) : ''}
            </Text>
          </HStack>
        ))}
        <Spacer />
        <HStack>
          <Text modifiers={[font({ size: 10, weight: 'semibold' }), foregroundStyle(muted), lineLimit(1)]}>
            {props.unpaid
              ? 'Açık hesaplarda ' + money(props.unpaid, '•••• ₺') + ' · ' + props.sales + ' satış · ' + props.busyLabel
              : props.sales + ' satış · ' + props.busyLabel}
          </Text>
          <Spacer />
          <Text modifiers={[font({ size: 10, weight: 'semibold' }), foregroundStyle(muted)]}>{props.at}</Text>
        </HStack>
      </VStack>
    );
  }

  // systemSmall
  return (
    <VStack alignment="leading" spacing={2} modifiers={root}>
      {header}
      <Spacer />
      {label('Bugün ciro')}
      {revenue(28)}
      <Text modifiers={[font({ size: 11, weight: 'bold' }), foregroundStyle(props.vsYesterdayUp ? up : down), lineLimit(1)]}>
        {props.vsYesterday ? props.vsYesterday + ' dün bu saate göre' : props.dayOpen ? 'dünle kıyas yok' : props.status}
      </Text>
      <Spacer />
      {footer}
    </VStack>
  );
};

/** Shown before the app sends the first numbers (e.g. right after install). */
export const EMPTY_WIDGET: WidgetProps = {
  hidden: true,
  hideAmounts: true,
  dayOpen: false,
  at: '--:--',
  status: 'Uygulamayı bir kez aç',
  revenue: '–',
  vsYesterday: '',
  vsYesterdayUp: true,
  vsLastWeek: '',
  vsLastWeekUp: true,
  lastWeekLabel: 'Geçen hafta',
  sales: 0,
  perSale: '–',
  unpaid: '',
  openTabs: 0,
  busyLabel: '–',
  busyLevel: 0,
  hours: [],
  top: [],
  note: '',
};

export default createWidget<WidgetProps>('Crumble', CrumbleWidget, EMPTY_WIDGET);
