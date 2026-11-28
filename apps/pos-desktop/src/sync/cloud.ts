// Cloud connection setup (plan §5.6 "Bulut bağlantısı kurulumu", §7): a
// partner enters the Supabase URL, anon key and the device user once. Only the
// URL, key and email are stored; the password is used to sign in and then
// forgotten. The Supabase session is kept in settings, encrypted when the OS
// offers it (Electron safeStorage / Windows DPAPI).
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Context } from '../db/database';
import type { SyncService } from './service';
import { restoreFromCloud, type RestoreResult } from './restore';
import { type CloudShift, openConflict, reopenConflict } from './shiftGuard';
import { type CloudConfig, createCloudClient, type KeyValueStorage, signInDevice, supabaseTransport } from './supabase';
import { type HelpCallStatus, SyncError } from './transport';

const CONFIG_KEY = 'cloud_config';

/** Rejects with an offline SyncError when the promise takes longer than `ms`. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SyncError('Zaman aşımı', true)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
const AUTH_PREFIX = 'supabase_auth:';

export interface SecretBox {
  encrypt(plain: string): string;
  decrypt(stored: string): string;
}

export const plainBox: SecretBox = { encrypt: (s) => s, decrypt: (s) => s };

function getSetting(ctx: Context, key: string): string | null {
  return (ctx.db.prepare('select value from settings where key = ?').pluck().get(key) as string | undefined) ?? null;
}

function setSetting(ctx: Context, key: string, value: string | null): void {
  if (value === null) ctx.db.prepare('delete from settings where key = ?').run(key);
  else
    ctx.db
      .prepare('insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value')
      .run(key, value);
}

function settingsStorage(ctx: Context, box: SecretBox): KeyValueStorage {
  return {
    getItem: (key) => {
      const stored = getSetting(ctx, AUTH_PREFIX + key);
      if (stored === null) return null;
      try {
        return box.decrypt(stored);
      } catch {
        return null;
      }
    },
    setItem: (key, value) => setSetting(ctx, AUTH_PREFIX + key, box.encrypt(value)),
    removeItem: (key) => setSetting(ctx, AUTH_PREFIX + key, null),
  };
}

export interface CloudInfo {
  configured: boolean;
  url: string | null;
  email: string | null;
}

export interface ConnectInput extends CloudConfig {
  password: string;
}

export function validateCloudConfig(input: CloudConfig): CloudConfig {
  // Also accept the API address as copied from the dashboard (".../rest/v1/").
  const url = input.url.trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url)) {
    throw new Error('Supabase adresi https://<proje>.supabase.co biçiminde olmalı.');
  }
  if (!input.anonKey.trim()) throw new Error('Publishable (anon) key gerekli.');
  if (!input.email.trim()) throw new Error('Cihaz e-postası gerekli.');
  return { url, anonKey: input.anonKey.trim(), email: input.email.trim() };
}

/** Owns the Supabase client and wires it into the sync service. */
export class CloudManager {
  private client: SupabaseClient | null = null;

  constructor(
    private readonly ctx: Context,
    private readonly sync: SyncService,
    private readonly box: SecretBox = plainBox,
  ) {}

  info(): CloudInfo {
    const config = this.config();
    return { configured: config !== null, url: config?.url ?? null, email: config?.email ?? null };
  }

  private config(): CloudConfig | null {
    const raw = getSetting(this.ctx, CONFIG_KEY);
    return raw ? (JSON.parse(raw) as CloudConfig) : null;
  }

  /** On app start: resume syncing with the stored session, if any. */
  async start(): Promise<void> {
    const config = this.config();
    if (!config) return;
    this.client = createCloudClient(config, settingsStorage(this.ctx, this.box));
    const { data } = await this.client.auth.getSession();
    this.sync.setTransport(data.session ? supabaseTransport(this.client) : null);
  }

  async connect(input: ConnectInput): Promise<CloudInfo> {
    const config = validateCloudConfig(input);
    const client = createCloudClient(config, settingsStorage(this.ctx, this.box));
    await signInDevice(client, config.email, input.password);
    setSetting(this.ctx, CONFIG_KEY, JSON.stringify(config));
    this.client = client;
    this.sync.setTransport(supabaseTransport(client));
    return this.info();
  }

  async disconnect(): Promise<CloudInfo> {
    this.sync.setTransport(null);
    try {
      await this.client?.auth.signOut();
    } catch {
      // Offline: the local session is dropped below anyway.
    }
    this.client = null;
    for (const key of this.ctx.db.prepare('select key from settings where key like ?').pluck().all(`${AUTH_PREFIX}%`) as string[]) {
      setSetting(this.ctx, key, null);
    }
    setSetting(this.ctx, CONFIG_KEY, null);
    return this.info();
  }

  /** The cloud's latest shifts, or null when there is no connection or it does not answer in time (offline-first). */
  private async cloudShifts(): Promise<CloudShift[] | null> {
    if (!this.client) return null;
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000));
    try {
      return await Promise.race([supabaseTransport(this.client).readShifts(), timeout]);
    } catch {
      return null;
    }
  }

  private localShiftIds(): Set<string> {
    return new Set(this.ctx.db.prepare('select id from shifts').pluck().all() as string[]);
  }

  /** Before opening a shift: refuse if another POS has one open in the cloud. */
  async checkBeforeOpen(): Promise<void> {
    const shifts = await this.cloudShifts();
    const conflict = shifts && openConflict(shifts, this.localShiftIds());
    if (conflict) throw new Error(conflict);
  }

  /** Before continuing today's shift: refuse when the cloud would reject it. */
  async checkBeforeReopen(shift: { id: string; opened_at: string }): Promise<void> {
    const shifts = await this.cloudShifts();
    const conflict = shifts && reopenConflict(shifts, shift, this.localShiftIds());
    if (conflict) throw new Error(conflict);
  }

  /**
   * Yardım çağrısı (2026-11-28): straight to the cloud, not the outbox. Throws
   * a message for the cashier when it does not get there in time; the POS then
   * shows "Gönderilemedi" and the cashier phones instead. Retrying with the
   * same id never sends a second push.
   */
  async callHelp(id: string = randomUUID()): Promise<string> {
    if (!this.client) throw new Error('Bulut bağlantısı kurulmamış, yardım çağrılamıyor.');
    try {
      await withTimeout(supabaseTransport(this.client).callHelp(id), 8000);
    } catch (e) {
      const offline = e instanceof SyncError ? e.offline : true;
      throw new Error(offline ? 'Yardım çağrısı gönderilemedi: internet yok.' : `Yardım çağrısı gönderilemedi: ${(e as Error).message}`);
    }
    return id;
  }

  /** Who answered the call; null while there is no connection or the cloud does not answer. */
  async helpCall(id: string): Promise<HelpCallStatus | null> {
    if (!this.client) return null;
    try {
      return await withTimeout(supabaseTransport(this.client).readHelpCall(id), 5000);
    } catch {
      return null;
    }
  }

  async restore(allowOpenShift = false): Promise<RestoreResult> {
    if (!this.client) throw new Error('Önce bulut bağlantısını kurun.');
    return restoreFromCloud(this.ctx, supabaseTransport(this.client), { allowOpenShift });
  }
}
