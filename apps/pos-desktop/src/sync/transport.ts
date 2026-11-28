import type { SyncedTable } from '../db/database';

/**
 * insert-ignore: ON CONFLICT (id) DO NOTHING — for insert-only tables.
 * upsert: ON CONFLICT (id) DO UPDATE — the row state from the POS wins.
 */
export type PushMode = 'insert-ignore' | 'upsert';

export const INSERT_ONLY: readonly SyncedTable[] = ['payments', 'refunds', 'catalog_changes'];

export function pushMode(table: SyncedTable): PushMode {
  return INSERT_ONLY.includes(table) ? 'insert-ignore' : 'upsert';
}

export class SyncError extends Error {
  constructor(
    message: string,
    /** True when the cloud could not be reached (retry later); false when it refused the data. */
    readonly offline: boolean,
  ) {
    super(message);
    this.name = 'SyncError';
  }
}

export interface DeviceHeartbeat {
  last_sync_at: string;
  pending: number;
}

/** Where the outbox goes. Supabase in the app, a real Postgres in tests. */
export interface SyncTransport {
  push(table: SyncedTable, rows: Record<string, unknown>[], mode: PushMode): Promise<void>;
  heartbeat(status: DeviceHeartbeat): Promise<void>;
}

/** The cloud's shifts (id, opened_at, closed_at), for the two-POS checks (shiftGuard). */
export interface CloudShiftReader {
  readShifts(): Promise<{ id: string; opened_at: string; closed_at: string | null }[]>;
}

/** Reads the cloud copy back (new install / restore). */
export interface CloudReader {
  readAll(table: SyncedTable): Promise<Record<string, unknown>[]>;
}

/** Yardım çağrısı (2026-11-28, supabase migration 0017): who answered a call, if anyone. */
export interface HelpCallStatus {
  id: string;
  created_at: string;
  responder: string | null;
  responded_at: string | null;
}

/** Help calls go straight to the cloud, never through the outbox (a late call is useless). */
export interface HelpChannel {
  callHelp(id: string): Promise<void>;
  readHelpCall(id: string): Promise<HelpCallStatus | null>;
}

/**
 * Catalog changes made on the phone (2026-10-30): products changed after
 * `since` and the phone's catalog_changes rows created after `since`.
 */
export interface CatalogPuller {
  pullProducts(since: string): Promise<Record<string, unknown>[]>;
  pullMobileChanges(since: string): Promise<Record<string, unknown>[]>;
}
