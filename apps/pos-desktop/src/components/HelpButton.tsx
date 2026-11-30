import { useState, useSyncExternalStore } from 'react';
import { api } from '../api/client';
import { ConfirmDialog } from './ConfirmDialog';
import { useToast } from './Toast';

/**
 * Yardım çağır (2026-11-28, Design artifact "Kasa Yardım Çağrısı"
 * https://claude.ai/artifact/NatwDEiAxjDcJEu2gC5E8F): in a rush the cashier
 * calls for help from the quick sale. The call goes straight to the cloud
 * (supabase migration 0017), the partners' phones ring with their own sound,
 * one picks who is coming and the POS shows "Başak geliyor".
 *
 * The state lives here, outside React, so leaving the sale screen does not
 * lose it and the poll keeps going.
 */
export type HelpState =
  | { kind: 'idle' }
  | { kind: 'sending'; id?: string }
  | { kind: 'sent'; id: string; at: number }
  | { kind: 'coming'; id: string; name: string; at: number }
  | { kind: 'failed'; id?: string; error: string };

/** A call nobody answered, and "X geliyor", go back to the plain button after this. */
export const HELP_SHOWN_MS = 15 * 60_000;
const POLL_MS = 3000;

let state: HelpState = { kind: 'idle' };
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

function set(next: HelpState) {
  state = next;
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function schedule(fn: () => void, ms: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(fn, ms);
}

/** Two short soft tones on the POS when someone answers. */
function chime() {
  try {
    const audio = new AudioContext();
    [660, 880].forEach((freq, i) => {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = freq;
      const start = audio.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.35);
      osc.connect(gain).connect(audio.destination);
      osc.start(start);
      osc.stop(start + 0.4);
    });
    setTimeout(() => void audio.close(), 1500);
  } catch {
    // No sound device: the label is enough.
  }
}

async function poll() {
  const current = state;
  if (current.kind !== 'sent') return;
  if (Date.now() - current.at > HELP_SHOWN_MS) return set({ kind: 'idle' });
  const status = await api.getHelpCall(current.id).catch(() => null);
  if (state !== current) return;
  if (status?.responder) {
    const at = status.responded_at ? Date.parse(status.responded_at) : Date.now();
    set({ kind: 'coming', id: current.id, name: status.responder, at });
    chime();
    schedule(() => set({ kind: 'idle' }), Math.max(0, at + HELP_SHOWN_MS - Date.now()));
    return;
  }
  schedule(() => void poll(), POLL_MS);
}

/** Sends a call; `id` retries one that may or may not have arrived. */
export async function sendHelp(id?: string): Promise<void> {
  set({ kind: 'sending', id });
  try {
    const sent = await api.callHelp(id);
    set({ kind: 'sent', id: sent, at: Date.now() });
    schedule(() => void poll(), POLL_MS);
  } catch (e) {
    set({ kind: 'failed', id, error: e instanceof Error ? e.message : String(e) });
  }
}

export function useHelpState(): HelpState {
  return useSyncExternalStore(subscribe, () => state);
}

/** "14:32" in Istanbul (fixed UTC+3, like the reports). */
function hhmm(ms: number): string {
  const d = new Date(ms + 3 * 3600_000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

const BELL = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
    <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
    <path d="M3 9.5a9 9 0 0 1 2-4.5M21 9.5a9 9 0 0 0-2-4.5" />
  </svg>
);

export function HelpButton() {
  const help = useHelpState();
  const toast = useToast();
  const [asking, setAsking] = useState(false);

  const confirm = (
    <ConfirmDialog
      title="Yardım çağrılsın mı?"
      text="Hemen haber gider."
      confirmLabel="Evet, çağır"
      danger
      onClose={() => setAsking(false)}
      onConfirm={() => {
        setAsking(false);
        void sendHelp().then(() => {
          if (state.kind === 'sent') toast.info('Yardım çağrıldı.');
          if (state.kind === 'failed') toast.error(state.error);
        });
      }}
    />
  );

  let body;
  if (help.kind === 'sending') {
    body = (
      <button type="button" className="help-btn" disabled>
        Çağrılıyor…
      </button>
    );
  } else if (help.kind === 'sent') {
    body = (
      <>
        <span className="help-state sent" data-testid="help-state">
          Yardım çağrıldı · {hhmm(help.at)}
        </span>
        {/* Nobody answered: call again right away (kullanıcı 2026-11-30, no automatic repeat). */}
        <button type="button" className="help-again" onClick={() => setAsking(true)}>
          Tekrar çağır
        </button>
      </>
    );
  } else if (help.kind === 'coming') {
    body = (
      <>
        <span className="help-state coming" data-testid="help-state">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12l5 5 9-10" />
          </svg>
          {help.name} geliyor · {hhmm(help.at)}
        </span>
        <button type="button" className="help-again" onClick={() => setAsking(true)}>
          Tekrar çağır
        </button>
      </>
    );
  } else if (help.kind === 'failed') {
    body = (
      <button
        type="button"
        className="help-btn failed"
        title={help.error}
        onClick={() =>
          void sendHelp(help.id).then(() => {
            if (state.kind === 'sent') toast.info('Yardım çağrıldı.');
            if (state.kind === 'failed') toast.error(state.error);
          })
        }
      >
        Gönderilemedi · Tekrar dene
      </button>
    );
  } else {
    body = (
      <button type="button" className="help-btn" onClick={() => setAsking(true)}>
        {BELL}
        Yardım çağır
      </button>
    );
  }

  return (
    <div className="help">
      {body}
      {asking && confirm}
    </div>
  );
}
