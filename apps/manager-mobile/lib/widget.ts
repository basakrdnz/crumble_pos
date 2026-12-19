// Ana ekran widget'ı (2026-12-15): the app reads the numbers and hands them to
// the widget (widgets/Crumble.tsx), which cannot fetch anything itself. It is
// refreshed whenever Bugün loads (open app: every few seconds), when the app
// goes to the background, by an iOS background task when iOS allows it, and
// (2026-12-19) by a silent push the database sends when the POS's numbers
// change, at most every 5 minutes (supabase migration 0019). iOS may still
// skip silent pushes, so the widget shows the time of its numbers.
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  addDays,
  BUSY_WINDOW_MINUTES,
  monthStart,
  type ReportData,
  todayIstanbul,
  widgetProps,
  type WidgetInput,
  type WidgetProps,
} from '@crumble/shared';
import { Platform } from 'react-native';
import { type Catalog, loadCatalog, loadItemsSince, loadOpenShift, loadOpenTabTotals, loadReportData } from './data';
import { requireSession } from './supabase';

const HIDE_KEY = 'crumble.widget.hide';
const TASK = 'crumble-widget-refresh';
const PUSH_TASK = 'crumble-widget-push';

export const widgetSupported = Platform.OS === 'ios';

/** Ayarlar → "Widget'ta tutarları gizle" (default on). */
export async function widgetHidePreference(): Promise<boolean> {
  return (await AsyncStorage.getItem(HIDE_KEY)) !== '0';
}

export async function setWidgetHidePreference(hide: boolean): Promise<void> {
  await AsyncStorage.setItem(HIDE_KEY, hide ? '1' : '0');
  last = null; // send again with the new setting
}

type WidgetModule = { default: { updateSnapshot(props: WidgetProps): void } };
let widget: WidgetModule['default'] | null | undefined;
function crumbleWidget() {
  if (widget === undefined) {
    try {
      // Loaded only on iPhone: the widget module is native and iOS-only here.
      widget = widgetSupported ? (require('../widgets/Crumble') as WidgetModule).default : null;
    } catch {
      widget = null;
    }
  }
  return widget;
}

let last: string | null = null;

/** What Bugün already loaded, turned into the widget's numbers. */
export interface TodayData {
  report: ReportData;
  open: { rows: WidgetInput['openTabs']; items: WidgetInput['openItems'] };
  catalog: Catalog;
  openShift: WidgetInput['openShift'];
  recent: WidgetInput['recent'];
  now: string;
}

export async function pushWidget(data: TodayData): Promise<void> {
  const target = crumbleWidget();
  if (!target) return;
  const props = widgetProps({
    now: data.now,
    report: data.report,
    openTabs: data.open.rows,
    openItems: data.open.items,
    catalog: data.catalog,
    openShift: data.openShift,
    recent: data.recent,
    hideAmounts: await widgetHidePreference(),
  });
  // Bugün reloads every few seconds; a new snapshot also hides the amounts
  // again, so send only when something other than the clock changed.
  const key = JSON.stringify({ ...props, at: '' });
  if (key === last) return;
  last = key;
  try {
    target.updateSnapshot(props);
  } catch {
    // A widget problem must never break the app.
  }
}

/** Reads today's numbers (the same queries as Bugün) and refreshes the widget. */
export async function refreshWidget(): Promise<void> {
  if (!crumbleWidget()) return;
  await requireSession();
  const today = todayIstanbul();
  const from = [addDays(today, -7), monthStart(today)].sort()[0]!;
  const now = new Date().toISOString();
  const since = new Date(Date.parse(now) - BUSY_WINDOW_MINUTES * 60_000).toISOString();
  const [report, open, catalog, openShift, recent] = await Promise.all([
    loadReportData(from, today),
    loadOpenTabTotals(),
    loadCatalog(),
    loadOpenShift(),
    loadItemsSince(since),
  ]);
  last = null; // the background refresh always sends (and hides again)
  await pushWidget({ report, open, catalog, openShift, recent, now });
}

if (widgetSupported) {
  // The background task must be defined when the app starts, also when iOS
  // wakes it in the background only for the task.
  try {
    const TaskManager = require('expo-task-manager') as typeof import('expo-task-manager');
    const BackgroundTask = require('expo-background-task') as typeof import('expo-background-task');
    TaskManager.defineTask(TASK, async () => {
      try {
        await refreshWidget();
        return BackgroundTask.BackgroundTaskResult.Success;
      } catch {
        return BackgroundTask.BackgroundTaskResult.Failed;
      }
    });
    // Silent push ("widget_refresh"); other pushes refresh it too, harmlessly.
    const Notifications = require('expo-notifications') as typeof import('expo-notifications');
    TaskManager.defineTask(PUSH_TASK, async () => {
      try {
        await refreshWidget();
        return Notifications.BackgroundNotificationTaskResult.NewData;
      } catch {
        return Notifications.BackgroundNotificationTaskResult.Failed;
      }
    });
  } catch {
    // Without the native modules (old build) there is just no background refresh.
  }
}

/** After sign-in: ask iOS to run the refresh now and then (at least 15 min apart). */
export async function registerWidgetRefresh(): Promise<void> {
  if (!widgetSupported) return;
  try {
    const BackgroundTask = require('expo-background-task') as typeof import('expo-background-task');
    await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 15 });
  } catch {
    // Not available: the widget still updates whenever the app is opened.
  }
  try {
    const Notifications = require('expo-notifications') as typeof import('expo-notifications');
    await Notifications.registerTaskAsync(PUSH_TASK);
  } catch {
    // Old build without background pushes.
  }
}
