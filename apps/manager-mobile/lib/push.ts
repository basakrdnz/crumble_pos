import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { HELP_SHOWN_MS } from './data';
import { supabase } from './supabase';

/**
 * Push notifications (2026-11-03). The phone registers its Expo push token
 * with set_push_token(); the database sends gün açıldı, gün sonu, ortalama
 * üstü and ay rekoru (supabase/migrations/20261103000011_push_notifications.sql).
 */
const NOTIFY_KEY = 'crumble.notifications';

export const pushSupported = Platform.OS === 'ios' || Platform.OS === 'android';

if (pushSupported) {
  // Show the banner also while the app is open.
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

export async function pushPreference(): Promise<boolean> {
  return (await AsyncStorage.getItem(NOTIFY_KEY)) !== '0';
}

async function pushToken(ask: boolean): Promise<string | null> {
  // Android 13+ shows the permission prompt only once a channel exists.
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', { name: 'Crumble', importance: Notifications.AndroidImportance.HIGH });
  }
  const permission = await Notifications.getPermissionsAsync();
  let granted = permission.granted;
  if (!granted && ask && permission.canAskAgain) granted = (await Notifications.requestPermissionsAsync()).granted;
  if (!granted) return null;
  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
  return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
}

/** Turns pushes on or off for this phone; returns the resulting state. */
export async function setPush(enabled: boolean): Promise<{ enabled: boolean; error?: string }> {
  if (!pushSupported) return { enabled: false, error: 'Bildirimler sadece telefonda çalışır.' };
  try {
    const token = await pushToken(enabled);
    if (!token) {
      if (!enabled) {
        await AsyncStorage.setItem(NOTIFY_KEY, '0');
        return { enabled: false };
      }
      return { enabled: false, error: `Bildirim izni yok. Telefonun ${Platform.OS === 'ios' ? 'Ayarlar → Crumble Yönetim → Bildirimler' : 'Ayarlar → Uygulamalar → Crumble Yönetim → Bildirimler'} bölümünden açabilirsin.` };
    }
    const { error } = await supabase.rpc('set_push_token', { p_token: token, p_enabled: enabled });
    if (error) throw new Error(error.message);
    await AsyncStorage.setItem(NOTIFY_KEY, enabled ? '1' : '0');
    // A new token starts with help calls on: carry this phone's choice over.
    if (enabled && !(await helpPreference())) {
      await supabase.rpc('set_help_push', { p_token: token, p_enabled: false });
    }
    return { enabled };
  } catch (e) {
    return { enabled: !enabled, error: `Bildirim ayarlanamadı: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** After sign-in: on by default (iOS asks once); the token is refreshed each time. */
export async function syncPushAfterSignIn(): Promise<void> {
  if (!pushSupported || !(await pushPreference())) return;
  await setPush(true);
}

// Yardım çağrıları bu telefonda (2026-11-30, kullanıcı): someone who is not
// one of Nalan, Başak, Sevinç turns them off; the other notifications stay.
const HELP_KEY = 'crumble.helpCalls';

export async function helpPreference(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(HELP_KEY)) !== '0';
  } catch {
    return true;
  }
}

/** Turns help calls on or off for this phone. Kept on the phone too, so a new token keeps it. */
export async function setHelpPush(enabled: boolean): Promise<{ enabled: boolean; error?: string }> {
  await AsyncStorage.setItem(HELP_KEY, enabled ? '1' : '0');
  if (!pushSupported) return { enabled };
  try {
    const token = await pushToken(false);
    // No token yet (notifications off): the choice is applied when they are turned on.
    if (!token || !(await pushPreference())) return { enabled };
    const { error } = await supabase.rpc('set_help_push', { p_token: token, p_enabled: enabled });
    if (error) throw new Error(error.message);
    return { enabled };
  } catch (e) {
    await AsyncStorage.setItem(HELP_KEY, enabled ? '0' : '1');
    return { enabled: !enabled, error: `Ayarlanamadı: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** This phone's token without asking for permission (left out of the "geliyor" push), or null. */
export async function currentPushToken(): Promise<string | null> {
  if (!pushSupported) return null;
  try {
    return await pushToken(false);
  } catch {
    return null;
  }
}

let lastHelpId: string | null = null;

/**
 * Yardım çağrısı (2026-11-28): tapping the push, or getting it while the app is
 * open, shows the red "Kim geliyor?" screen.
 */
export function useHelpNotificationRoute(signedIn: boolean): void {
  useEffect(() => {
    if (!pushSupported || !signedIn) return;
    const open = (content: Notifications.NotificationContent | undefined) => {
      const data = content?.data as { type?: string; id?: string } | undefined;
      // Once per call: the tap after a foreground banner does not open it twice.
      if (data?.type === 'help_call' && data.id && data.id !== lastHelpId) {
        lastHelpId = data.id;
        router.push(`/help/${data.id}`);
      }
    };
    let handled: string | null = null;
    const respond = (r: Notifications.NotificationResponse | null) => {
      if (!r || r.notification.request.identifier === handled) return;
      // The last response survives restarts: an old call must not reopen.
      if (Date.now() - r.notification.date > HELP_SHOWN_MS) return;
      handled = r.notification.request.identifier;
      open(r.notification.request.content);
    };
    void Notifications.getLastNotificationResponseAsync().then(respond).catch(() => {});
    const tapped = Notifications.addNotificationResponseReceivedListener(respond);
    const received = Notifications.addNotificationReceivedListener((n) => open(n.request.content));
    return () => {
      tapped.remove();
      received.remove();
    };
  }, [signedIn]);
}

/** Before sign-out, so a signed-out phone gets nothing. Keeps the preference. */
export async function mutePushForSignOut(): Promise<void> {
  if (!pushSupported) return;
  try {
    const token = await pushToken(false);
    if (token) await supabase.rpc('set_push_token', { p_token: token, p_enabled: false });
  } catch {
    // Signing out must not fail because of this.
  }
}
