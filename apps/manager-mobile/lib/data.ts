// Read-only queries for the manager app. Reports are computed on the phone
// with @crumble/shared (same rules as the POS); a "day" is the opening day of
// a shift (plan §4).
import {
  addDays,
  type CarriedData,
  carriedTabIds,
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
  todayIstanbul,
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
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += CHUNK) chunks.push(ids.slice(i, i + CHUNK));
  // A few chunks at a time instead of one after another (2026-12-27: a month
  // of tab_items was 15+ requests in a row).
  const results = await pool(chunks, PARALLEL, (chunk) =>
    all<T>(() => supabase.from(table).select('*').in(column, chunk).order(order).order('id')),
  );
  return results.flat();
}

const PARALLEL = 4;

async function pool<I, O>(inputs: readonly I[], size: number, run: (input: I) => Promise<O>): Promise<O[]> {
  const out: O[] = new Array(inputs.length);
  let next = 0;
  const worker = async () => {
    while (next < inputs.length) {
      const i = next++;
      out[i] = await run(inputs[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, inputs.length) }, worker));
  return out;
}

/** The same request asked twice at once (two boxes, poll + realtime) goes out once. */
const inFlight = new Map<string, Promise<unknown>>();
function once<T>(key: string, run: () => Promise<T>): Promise<T> {
  const running = inFlight.get(key) as Promise<T> | undefined;
  if (running) return running;
  const promise = run().finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

/**
 * Finished periods do not change (2026-12-27): a range that ends before today
 * whose shifts are all closed is final (closed shifts and their tabs are
 * frozen, and only today's shift can be reopened), so it is fetched once per
 * app session. Months already seen open at once.
 */
const finished = new Map<string, ReportData>();

/**
 * Everything needed for reports of shifts opened between two Istanbul days
 * (inclusive): the shifts, their payments and refunds (ciro, 2026-11-23) and
 * the tabs closed in them with all their lines (sales, products).
 */
export function loadReportData(from: Day, to: Day, opts: { items?: boolean } = {}): Promise<ReportData> {
  const withItems = opts.items ?? true;
  const key = `${from}|${to}|${withItems ? 'items' : 'no-items'}`;
  const done = finished.get(key) ?? (withItems ? undefined : finished.get(`${from}|${to}|items`));
  if (done) return Promise.resolve(done);
  // A range reaching today: the days before today are read (and kept) apart,
  // so a live screen (Bugün, this month) re-reads only today's shifts.
  const today = todayIstanbul();
  if (from < today && to >= today) {
    return Promise.all([loadReportData(from, addDays(today, -1), opts), loadReportData(today, to, opts)]).then(([a, b]) => ({
      shifts: [...a.shifts, ...b.shifts],
      tabs: [...a.tabs, ...b.tabs],
      items: [...a.items, ...b.items],
      payments: [...a.payments, ...b.payments],
      refunds: [...a.refunds, ...b.refunds],
    }));
  }
  return once(key, async () => {
    const data = await fetchReportData(from, to, withItems);
    if (to < today && data.shifts.every((s) => s.closed_at)) finished.set(key, data);
    return data;
  });
}

async function fetchReportData(from: Day, to: Day, withItems: boolean): Promise<ReportData> {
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
  // Ciro and sales counts need no lines (Raporlar' aylar listesi).
  const items = withItems ? await byIds<TabItem>('tab_items', 'tab_id', tabs.map((t) => t.id)) : [];
  return { shifts, tabs, items, payments, refunds };
}

/**
 * Raporlar' "Hesaba yazılan, ödenmeyen" (2026-12-18): lines added while these
 * shifts were open, with their tabs (see `onAccount`).
 */
export async function loadOnAccount(shifts: readonly Shift[]): Promise<OnAccountData> {
  const now = new Date().toISOString();
  if (shifts.length === 0) return { account: onAccount([], [], [], now), tabs: [], items: [] };
  const start = shifts.reduce((a, s) => (s.opened_at < a ? s.opened_at : a), shifts[0]!.opened_at);
  const end = shifts.some((s) => !s.closed_at) ? now : shifts.reduce((a, s) => (s.closed_at! > a ? s.closed_at! : a), start);
  // Only tabs that can count (2026-12-27; before, every line of the period was
  // read): opened before the period ended and still open, or paid after it.
  // A tab paid within the period was paid in one of its shifts, so it never counts.
  const [open, paidAfter] = await Promise.all([
    all<Tab>(() => supabase.from('tabs').select('*').eq('status', 'open').lt('opened_at', end).order('opened_at').order('id')),
    all<Tab>(() => supabase.from('tabs').select('*').lt('opened_at', end).gt('closed_at', end).order('opened_at').order('id')),
  ]);
  const tabs = [...open, ...paidAfter];
  const items = await byIds<TabItem>('tab_items', 'tab_id', tabs.map((t) => t.id));
  return { account: onAccount(shifts, tabs, items, now), tabs, items };
}

export interface OnAccountData {
  account: OnAccount;
  /** The tabs and lines read: ordered in the period but not paid in it (hour charts). */
  tabs: Tab[];
  items: TabItem[];
}

/**
 * Ciro ayrımı (2026-12-30): the tabs paid on in the period that were opened
 * before it, with all their lines and payments (see `ciroSplit`).
 */
export async function loadCarried(data: ReportData): Promise<CarriedData> {
  const start = data.shifts.reduce((a, s) => (s.opened_at < a ? s.opened_at : a), data.shifts[0]?.opened_at ?? '');
  const ids = carriedTabIds(data);
  if (ids.length === 0) return { tabs: [], items: [], payments: [] };
  const known = new Map(data.tabs.map((t) => [t.id, t]));
  const missing = ids.filter((id) => !known.has(id));
  const fetched = missing.length ? await byIds<Tab>('tabs', 'id', missing, 'opened_at') : [];
  const tabs = [...ids.flatMap((id) => (known.has(id) ? [known.get(id)!] : [])), ...fetched].filter(
    (t) => Date.parse(t.opened_at) < Date.parse(start),
  );
  if (tabs.length === 0) return { tabs: [], items: [], payments: [] };
  const tabIds = tabs.map((t) => t.id);
  const [items, payments] = await Promise.all([
    byIds<TabItem>('tab_items', 'tab_id', tabIds),
    byIds<Payment>('payments', 'tab_id', tabIds, 'paid_at'),
  ]);
  return { tabs, items, payments };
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

let catalogCache: { at: number; value: Catalog } | null = null;
const CATALOG_FRESH_MS = 30_000;

/** The menu changes rarely: kept 30 s, so the boxes of one screen share one read. */
export function loadCatalog(): Promise<Catalog> {
  if (catalogCache && Date.now() - catalogCache.at < CATALOG_FRESH_MS) return Promise.resolve(catalogCache.value);
  return once('catalog', async () => {
    const [products, categories, tables, floorPlans] = await Promise.all([
      all<Product>(() => supabase.from('products').select('*').order('sort_order').order('id')),
      all<Category>(() => supabase.from('categories').select('*').order('sort_order').order('id')),
      all<FloorTable>(() => supabase.from('tables').select('*').order('label').order('id')),
      all<FloorPlan>(() => supabase.from('floor_plans').select('*').order('sort_order').order('id')),
    ]);
    const value = { products, categories, tables, floorPlans };
    catalogCache = { at: Date.now(), value };
    return value;
  });
}

/** After a menu change on the phone: read the menu again at once. */
export function forgetCatalog(): void {
  catalogCache = null;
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
  if (fn.startsWith('menu_')) forgetCatalog();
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
