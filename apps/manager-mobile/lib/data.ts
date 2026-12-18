// Read-only queries for the manager app. Reports are computed on the phone
// with @crumble/shared (same rules as the POS); a "day" is the opening day of
// a shift (plan §4).
import {
  type CatalogChange,
  type Category,
  type Day,
  dayBounds,
  type FloorPlan,
  type FloorTable,
  onAccount,
  type OnAccount,
  type Payment,
  type Product,
  type Refund,
  type ReportData,
  type Shift,
  type Tab,
  type TabItem,
  tabTotals,
} from '@crumble/shared';
import { supabase } from './supabase';

const PAGE = 1000;
const CHUNK = 100;

async function all<T>(build: () => any): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data as T[]));
    if (!data || data.length < PAGE) return rows;
  }
}

async function byIds<T>(table: string, column: string, ids: readonly string[], order = 'created_at'): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    out.push(...(await all<T>(() => supabase.from(table).select('*').in(column, chunk).order(order).order('id'))));
  }
  return out;
}

/**
 * Everything needed for reports of shifts opened between two Istanbul days
 * (inclusive): the shifts, their payments and refunds (ciro, 2026-11-23) and
 * the tabs closed in them with all their lines (sales, products).
 */
export async function loadReportData(from: Day, to: Day): Promise<ReportData> {
  const shifts = await all<Shift>(() =>
    supabase
      .from('shifts')
      .select('*')
      .gte('opened_at', dayBounds(from).start)
      .lt('opened_at', dayBounds(to).end)
      .order('opened_at')
      .order('id'),
  );
  const ids = shifts.map((s) => s.id);
  if (ids.length === 0) return { shifts, tabs: [], items: [], payments: [], refunds: [] };
  const [tabs, payments, refunds] = await Promise.all([
    byIds<Tab>('tabs', 'closed_shift_id', ids),
    byIds<Payment>('payments', 'shift_id', ids),
    byIds<Refund>('refunds', 'shift_id', ids),
  ]);
  const items = await byIds<TabItem>('tab_items', 'tab_id', tabs.map((t) => t.id));
  return { shifts, tabs, items, payments, refunds };
}

/**
 * Raporlar' "Hesaba yazılan, ödenmeyen" (2026-12-18): lines added while these
 * shifts were open, with their tabs (see `onAccount`).
 */
export async function loadOnAccount(shifts: readonly Shift[]): Promise<OnAccount> {
  const now = new Date().toISOString();
  if (shifts.length === 0) return onAccount([], [], [], now);
  const start = shifts.reduce((a, s) => (s.opened_at < a ? s.opened_at : a), shifts[0]!.opened_at);
  const end = shifts.some((s) => !s.closed_at) ? now : shifts.reduce((a, s) => (s.closed_at! > a ? s.closed_at! : a), start);
  const items = await all<TabItem>(() =>
    supabase.from('tab_items').select('*').gte('created_at', start).lte('created_at', end).order('created_at').order('id'),
  );
  const tabs = await byIds<Tab>('tabs', 'id', [...new Set(items.map((i) => i.tab_id))]);
  return onAccount(shifts, tabs, items, now);
}

export async function loadOpenTabs(): Promise<Tab[]> {
  return all<Tab>(() => supabase.from('tabs').select('*').eq('status', 'open').order('opened_at').order('id'));
}

/** Open tabs with their running total (tabs.total is only set at close). */
export async function loadOpenTabTotals(): Promise<{ rows: { tab: Tab; total: number }[]; items: TabItem[] }> {
  const tabs = await loadOpenTabs();
  const items = await byIds<TabItem>('tab_items', 'tab_id', tabs.map((t) => t.id));
  return { rows: tabs.map((tab) => ({ tab, total: tabTotals(items.filter((i) => i.tab_id === tab.id), tab.discount_percent).total })), items };
}

/** Lines added since a moment (Bugün's yoğunluk: the last 30 minutes). */
export async function loadItemsSince(since: string): Promise<TabItem[]> {
  return all<TabItem>(() => supabase.from('tab_items').select('*').gte('created_at', since).order('created_at').order('id'));
}

export interface DeviceStatus {
  last_sync_at: string;
  pending: number;
}

export async function loadDeviceStatus(): Promise<DeviceStatus | null> {
  const { data, error } = await supabase.from('device_status').select('last_sync_at, pending').eq('id', 'pos').limit(1);
  if (error) throw new Error(error.message);
  return (data?.[0] as DeviceStatus | undefined) ?? null;
}

export interface Catalog {
  products: Product[];
  categories: Category[];
  tables: FloorTable[];
  floorPlans: FloorPlan[];
}

export async function loadCatalog(): Promise<Catalog> {
  const [products, categories, tables, floorPlans] = await Promise.all([
    all<Product>(() => supabase.from('products').select('*').order('sort_order').order('id')),
    all<Category>(() => supabase.from('categories').select('*').order('sort_order').order('id')),
    all<FloorTable>(() => supabase.from('tables').select('*').order('label').order('id')),
    all<FloorPlan>(() => supabase.from('floor_plans').select('*').order('sort_order').order('id')),
  ]);
  return { products, categories, tables, floorPlans };
}

export async function loadShifts(limit = 60): Promise<Shift[]> {
  const { data, error } = await supabase.from('shifts').select('*').order('opened_at', { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  return data as Shift[];
}

export async function loadChanges(limit = 300): Promise<CatalogChange[]> {
  const { data, error } = await supabase
    .from('catalog_changes')
    .select('*')
    .order('changed_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return data as CatalogChange[];
}

/** A sent push (push_log). Marker rows (ay rekoru also counts as ortalama) have an empty body. */
export interface SentPush {
  id: number;
  kind: 'day_open' | 'day_end' | 'above_average' | 'month_record' | 'help_call' | 'help_coming';
  title: string;
  body: string;
  recipients: number;
  sent_at: string;
}

export async function loadPushLog(limit = 100): Promise<SentPush[]> {
  const { data, error } = await supabase
    .from('push_log')
    .select('id, kind, title, body, recipients, sent_at')
    .neq('body', '')
    .order('sent_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return data as SentPush[];
}

export interface SaleDetail {
  tab: Tab;
  items: TabItem[];
  payments: Payment[];
  refunds: Refund[];
}

export async function loadSale(tabId: string): Promise<SaleDetail | null> {
  const { data, error } = await supabase.from('tabs').select('*').eq('id', tabId).limit(1);
  if (error) throw new Error(error.message);
  const tab = data?.[0] as Tab | undefined;
  if (!tab) return null;
  const [items, payments, refunds] = await Promise.all([
    byIds<TabItem>('tab_items', 'tab_id', [tabId]),
    byIds<Payment>('payments', 'tab_id', [tabId]),
    byIds<Refund>('refunds', 'tab_id', [tabId]),
  ]);
  return { tab, items, payments, refunds };
}

// ---------------------------------------------------------------------------
// Telefondan menü (2026-10-30): the only writes. They go through the menu_*
// database functions (partners only), which also log the change as "mobile".
// The POS pulls them within about 20 seconds when it is online.
// ---------------------------------------------------------------------------

async function rpc(fn: string, args: Record<string, unknown>): Promise<void> {
  const { error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
}

export const setProductPrice = (productId: string, price: number) =>
  rpc('menu_set_price', { p_product: productId, p_price: price });

export const addMenuProduct = (id: string, categoryId: string, name: string, price: number) =>
  rpc('menu_add_product', { p_id: id, p_category: categoryId, p_name: name, p_price: price });

export const deleteMenuProduct = (productId: string) => rpc('menu_delete_product', { p_product: productId });

// ---------------------------------------------------------------------------
// Yardım çağrısı (2026-11-28): the POS calls for help, the phones get a push
// with their own sound, one picks who is coming
// (supabase/migrations/20261128000017_help_calls.sql).
// ---------------------------------------------------------------------------

export const HELP_NAMES = ['Nalan', 'Başak', 'Sevinç'] as const;
/** A call (or its answer) is shown on Bugün for this long. */
export const HELP_SHOWN_MS = 15 * 60_000;

export interface HelpCall {
  id: string;
  created_at: string;
  responder: string | null;
  responded_at: string | null;
}

export async function loadHelpCall(id: string): Promise<HelpCall | null> {
  const { data, error } = await supabase.from('help_calls').select('*').eq('id', id).limit(1);
  if (error) throw new Error(error.message);
  return (data?.[0] as HelpCall | undefined) ?? null;
}

/**
 * The latest call of the last 15 minutes, answered or not. Never fails Bugün:
 * without the table (migration 0017 not applied yet) it is just no call.
 */
export async function loadRecentHelpCall(now = Date.now()): Promise<HelpCall | null> {
  const { data, error } = await supabase
    .from('help_calls')
    .select('*')
    .gt('created_at', new Date(now - HELP_SHOWN_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) return null;
  return (data?.[0] as HelpCall | undefined) ?? null;
}

/** "Başak geliyor"; returns who is coming (someone may have answered first). */
export async function respondHelp(id: string, name: string, token: string | null): Promise<string> {
  const { data, error } = await supabase.rpc('help_respond', { p_id: id, p_name: name, p_token: token });
  if (error) throw new Error(error.message);
  return data as string;
}

// ---------------------------------------------------------------------------
// Açık hesaplar telefondan (2026-11-04): the phone reads open tabs in detail and
// leaves requests (payment, rename, cancel) through tab_request(); the POS
// applies them into its open shift and marks them done or rejected
// (supabase/migrations/20261104000012_tab_requests.sql).
// ---------------------------------------------------------------------------

export interface TabRequest {
  id: string;
  tab_id: string;
  kind: 'pay' | 'rename' | 'void';
  amount: number | null;
  method: 'cash' | 'card' | null;
  customer_name: string | null;
  status: 'pending' | 'done' | 'rejected';
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface OpenTabRow {
  tab: Tab;
  total: number;
  paid: number;
  remaining: number;
  itemCount: number;
  /** Latest line added (or the opening), for "son ekleme". */
  lastActivity: string;
  pending: number;
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** Open tabs with running totals, what was paid so far and pending phone requests. */
export async function loadOpenTabRows(): Promise<OpenTabRow[]> {
  const tabs = await loadOpenTabs();
  const ids = tabs.map((t) => t.id);
  const [items, payments, requests] = await Promise.all([
    byIds<TabItem>('tab_items', 'tab_id', ids),
    byIds<Payment>('payments', 'tab_id', ids),
    byIds<TabRequest>('tab_requests', 'tab_id', ids),
  ]);
  return tabs.map((tab) => {
    const mine = items.filter((i) => i.tab_id === tab.id);
    const totals = tabTotals(mine, tab.discount_percent);
    const paid = sum(payments.filter((p) => p.tab_id === tab.id).map((p) => p.amount));
    const lastActivity = mine.reduce((max, i) => (i.created_at > max ? i.created_at : max), tab.opened_at);
    return {
      tab,
      total: totals.total,
      paid,
      remaining: totals.total - paid,
      itemCount: totals.itemCount,
      lastActivity,
      pending: requests.filter((r) => r.tab_id === tab.id && r.status === 'pending').length,
    };
  });
}

export interface TabDetail extends SaleDetail {
  requests: TabRequest[];
}

export async function loadTabDetail(tabId: string): Promise<TabDetail | null> {
  const sale = await loadSale(tabId);
  if (!sale) return null;
  const requests = await byIds<TabRequest>('tab_requests', 'tab_id', [tabId]);
  return { ...sale, requests };
}

export const requestTabPayment = (id: string, tabId: string, amount: number, method: 'cash' | 'card') =>
  rpc('tab_request', { p_id: id, p_tab: tabId, p_kind: 'pay', p_amount: amount, p_method: method });

export const requestTabRename = (id: string, tabId: string, name: string) =>
  rpc('tab_request', { p_id: id, p_tab: tabId, p_kind: 'rename', p_name: name });

export const requestTabVoid = (id: string, tabId: string) => rpc('tab_request', { p_id: id, p_tab: tabId, p_kind: 'void' });

/** The POS's open shift, if any (Bugün's vardiya göstergesi). */
export async function loadOpenShift(): Promise<Shift | null> {
  const { data, error } = await supabase.from('shifts').select('*').is('closed_at', null).order('opened_at', { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  return (data?.[0] as Shift | undefined) ?? null;
}
