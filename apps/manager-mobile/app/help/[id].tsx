import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { colors, fonts } from '../../components/theme';
import { HELP_NAMES, loadHelpCall, respondHelp } from '../../lib/data';
import { formatTime } from '../../lib/format';
import { currentPushToken } from '../../lib/push';
import { useLive } from '../../lib/useLive';

function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes === 0) return 'şimdi';
  if (minutes < 60) return `${minutes} dakika önce`;
  return `${Math.floor(minutes / 60)} saat önce`;
}

function close() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/**
 * Yardım çağrısı (2026-11-28, Design artifact "Kasa Yardım Çağrısı"): the
 * POS asked for help; the one who goes picks their name. The POS then shows
 * "Başak geliyor" and the other phones get a push.
 */
export default function HelpScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { data, error, reload } = useLive(() => loadHelpCall(id), [id]);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [lost, setLost] = useState<string | null>(null);

  const answer = async (name: string) => {
    setBusy(name);
    setFailure(null);
    try {
      const coming = await respondHelp(id, name, await currentPushToken());
      if (coming !== name) setLost(coming);
      await reload();
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const answered = data?.responder ?? null;
  return (
    <View style={[s.screen, answered ? s.screenDone : null, { paddingTop: insets.top + 56, paddingBottom: insets.bottom + 28 }]} testID="help-screen">
      <View style={s.icon}>
        <Svg width={40} height={40} viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
          {answered ? (
            <Path d="M5 12l5 5 9-10" />
          ) : (
            <>
              <Path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
              <Path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
              <Path d="M3 9.5a9 9 0 0 1 2-4.5M21 9.5a9 9 0 0 0-2-4.5" />
            </>
          )}
        </Svg>
      </View>

      {data === undefined && !error && <ActivityIndicator color="#FFFFFF" style={{ marginTop: 32 }} />}
      {data === null && <Text style={s.title}>Yardım çağrısı bulunamadı</Text>}
      {data && (
        <>
          <Text style={s.title}>{answered ? `${answered} geliyor` : 'Kasada yardım lazım'}</Text>
          <Text style={s.sub}>
            Çağrı {formatTime(data.created_at)} · {ago(data.created_at)}
            {answered && data.responded_at ? `\nCevap ${formatTime(data.responded_at)}` : ''}
          </Text>
          {lost && <Text style={s.note}>{lost} senden önce seçti.</Text>}
        </>
      )}
      {(failure || error) && <Text style={s.note}>{failure ?? error}</Text>}

      <View style={{ flex: 1 }} />

      {data && !answered && (
        <>
          <Text style={s.ask}>Kim geliyor?</Text>
          {HELP_NAMES.map((name) => (
            <Pressable
              key={name}
              style={({ pressed }) => [s.name, pressed && { opacity: 0.85 }]}
              disabled={busy !== null}
              onPress={() => void answer(name)}
              accessibilityRole="button"
              testID={`help-${name}`}
            >
              {busy === name ? <ActivityIndicator color={colors.danger} /> : <Text style={s.nameText}>{name} geliyor</Text>}
            </Pressable>
          ))}
        </>
      )}
      <Pressable style={s.close} onPress={close} accessibilityRole="button">
        <Text style={s.closeText}>Kapat</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.danger, paddingHorizontal: 28 },
  screenDone: { backgroundColor: colors.forest },
  icon: { width: 76, height: 76, borderRadius: 38, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  title: { marginTop: 26, fontFamily: fonts.brand, fontSize: 40, lineHeight: 44, color: '#FFFFFF' },
  sub: { marginTop: 12, fontFamily: fonts.semibold, fontSize: 17, lineHeight: 24, color: 'rgba(255,255,255,0.85)' },
  note: { marginTop: 14, fontFamily: fonts.bold, fontSize: 15, color: '#FFFFFF' },
  ask: { fontFamily: fonts.heavy, fontSize: 15, color: '#FFFFFF', marginBottom: 12 },
  name: { height: 58, borderRadius: 16, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  nameText: { fontFamily: fonts.heavy, fontSize: 18, color: colors.danger },
  close: { marginTop: 4, height: 50, borderRadius: 16, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.7)', alignItems: 'center', justifyContent: 'center' },
  closeText: { fontFamily: fonts.bold, fontSize: 16, color: '#FFFFFF' },
});
