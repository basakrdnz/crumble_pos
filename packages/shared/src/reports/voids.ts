// İptal ayrıntısı (kullanıcı 2026-12-30: bir günde 24.880 ₺ iptal görünüyordu,
// neyin iptal edildiği telefondan görülsün). Same rules as the shift summary's
// voidTotal (calc/shiftSummary.ts): on table/named tabs closed in the period,
// removed lines, and every line of a cancelled tab. Quick sales are out
// (removing from the cart or emptying it is not a cancellation, 2026-11-05).
import { sumKurus, type Kurus } from '../money';
import type { Tab, TabItem } from '../types';
import type { ReportData } from './reports';

export interface VoidLine {
  name: string;
  quantity: number;
  /** unit_price × quantity, as in voidTotal. */
  amount: Kurus;
  /** When it was removed (the tab's close for a cancelled tab). */
  at: string;
  reason: string | null;
}

export interface VoidEntry {
  tab: Tab;
  /** The whole tab was cancelled (else: lines removed from it). */
  cancelled: boolean;
  amount: Kurus;
  lines: VoidLine[];
}

export function voidDetails(data: Pick<ReportData, 'shifts' | 'tabs' | 'items'>): { total: Kurus; entries: VoidEntry[] } {
  const ids = new Set(data.shifts.map((s) => s.id));
  const byTab = new Map<string, TabItem[]>();
  for (const item of data.items) byTab.set(item.tab_id, [...(byTab.get(item.tab_id) ?? []), item]);
  const entries: VoidEntry[] = [];
  for (const tab of data.tabs) {
    if (tab.kind === 'quick' || tab.status === 'open' || !tab.closed_shift_id || !ids.has(tab.closed_shift_id)) continue;
    const cancelled = tab.status === 'void';
    const items = (byTab.get(tab.id) ?? []).filter((i) => cancelled || i.voided_at);
    if (items.length === 0) continue;
    const lines = items
      .map((i) => ({
        name: i.name_snapshot,
        quantity: i.quantity,
        amount: i.unit_price * i.quantity,
        at: i.voided_at ?? tab.closed_at ?? tab.opened_at,
        reason: i.void_reason,
      }))
      .sort((a, b) => b.amount - a.amount);
    entries.push({ tab, cancelled, amount: sumKurus(lines.map((l) => l.amount)), lines });
  }
  entries.sort((a, b) => b.amount - a.amount);
  return { total: sumKurus(entries.map((e) => e.amount)), entries };
}
