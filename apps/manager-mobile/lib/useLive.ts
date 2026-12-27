// Loads data and keeps it fresh: Supabase Realtime pushes changes within
// seconds (plan Faz 6 kabul); a 15 s poll covers networks where the realtime
// socket cannot connect.
//
// Background reloads (poll, realtime) are silent: only a pull-to-refresh shows
// the spinner. They also never overlap: a reload asked for while one is
// running waits for it instead of starting another (2026-11-04: the spinner
// flashing on every poll made the screens jump and feel stuck).
//
// Hız (2026-12-27, kullanıcı: "bazen çok uzun sürüyor, bazen hiç yüklemiyor,
// özellikle raporlarda ayları gezerken"):
// - Only the screen in front reloads. The tabs stay mounted, so before every
//   tab (and every box on it) fetched everything every 15 s, also unseen.
//   Coming back to a screen reloads it at once.
// - One realtime channel for the whole app instead of one per box.
// - When `deps` change (another month) the new load starts at once; it no
//   longer waits for the old one, whose late answer is thrown away.
// - With `key`, the last answer for that key is kept for the session and shown
//   at once when the key comes back (stale-while-revalidate).
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { requireSession, supabase } from './supabase';

const POLL_MS = Number(process.env.EXPO_PUBLIC_POLL_MS) || 15_000;
// help_calls is not here: one missing table (migration not applied yet) fails the
// whole channel; the help screens poll and the answer also comes as a push.
const LIVE_TABLES = ['tabs', 'tab_items', 'payments', 'refunds', 'shifts', 'device_status', 'tab_requests'];

// --- one shared realtime channel ------------------------------------------
const listeners = new Set<() => void>();
let channel: ReturnType<typeof supabase.channel> | null = null;

function onLiveChange(listener: () => void): () => void {
  listeners.add(listener);
  if (!channel) {
    channel = supabase.channel('live');
    for (const table of LIVE_TABLES) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
        for (const l of [...listeners]) l();
      });
    }
    channel.subscribe();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && channel) {
      void supabase.removeChannel(channel);
      channel = null;
    }
  };
}

// --- last answers by key ---------------------------------------------------
const cache = new Map<string, unknown>();
const CACHE_MAX = 40;

function remember(key: string, value: unknown) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
}

export function useLive<T>(load: () => Promise<T>, deps: unknown[] = [], opts: { key?: string } = {}) {
  const key = opts.key;
  const [data, setData] = useState<T | undefined>(() => (key ? (cache.get(key) as T | undefined) : undefined));
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(false);
  const focused = useIsFocused();
  const loadRef = useRef(load);
  loadRef.current = load;
  const keyRef = useRef(key);
  keyRef.current = key;
  /** Bumped when deps change: answers of an older generation are dropped. */
  const generation = useRef(0);
  const running = useRef<{ gen: number; promise: Promise<void> } | null>(null);
  const again = useRef(false);
  const alive = useRef(true);
  const lastLoaded = useRef(0);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fetchNow = useCallback(async (): Promise<void> => {
    const gen = generation.current;
    if (running.current && running.current.gen === gen) {
      again.current = true; // one more round after the current one, with the newest data
      return running.current.promise;
    }
    const promise = (async () => {
      do {
        again.current = false;
        if (alive.current) setLoading(true);
        try {
          // Never show an empty answer from a lapsed session as real data:
          // keep the last data and say what is wrong instead (2026-11-23).
          await requireSession();
          const k = keyRef.current;
          const next = await loadRef.current();
          if (!alive.current || gen !== generation.current) return;
          if (k) remember(k, next);
          lastLoaded.current = Date.now();
          setData(next);
          setError(null);
        } catch (e) {
          if (alive.current && gen === generation.current) setError(e instanceof Error ? e.message : String(e));
        }
      } while (again.current && alive.current && gen === generation.current);
    })();
    const entry = { gen, promise };
    running.current = entry;
    try {
      await promise;
    } finally {
      if (running.current === entry) running.current = null;
      if (alive.current && gen === generation.current) setLoading(false);
    }
  }, deps);

  /** Pull to refresh: shows the spinner until fresh data is in. */
  const reload = useCallback(async () => {
    setRefreshing(true);
    try {
      // Keep the spinner up a moment even when the data is back at once, so the
      // reload is visible (2026-11-04).
      await Promise.all([fetchNow(), new Promise((r) => setTimeout(r, 700))]);
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }, [fetchNow]);

  // New deps (another period): show what we had for it, if anything, and load.
  useEffect(() => {
    alive.current = true;
    generation.current += 1;
    again.current = false;
    setData(key ? (cache.get(key) as T | undefined) : undefined);
    setError(null);
    lastLoaded.current = 0;
    void fetchNow();
    return () => {
      alive.current = false;
    };
  }, [fetchNow]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live only while this screen is in front.
  useEffect(() => {
    if (!focused) return;
    // Back to this screen: refresh unless it was loaded just now.
    if (lastLoaded.current && Date.now() - lastLoaded.current > 3_000) void fetchNow();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void fetchNow(), 500);
    };
    const stop = onLiveChange(soon);
    const poll = setInterval(() => {
      if (AppState.currentState === 'active') void fetchNow();
    }, POLL_MS);
    // Back in front after sleeping: the poll and the socket were paused, so
    // fetch at once instead of showing what was there hours ago.
    const wake = AppState.addEventListener('change', (state) => {
      if (state === 'active') void fetchNow();
    });
    return () => {
      wake.remove();
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      stop();
    };
  }, [focused, fetchNow]);

  return { data, error, refreshing, reload, loading };
}
