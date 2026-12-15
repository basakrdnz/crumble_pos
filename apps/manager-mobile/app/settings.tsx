import { useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { colors } from '../components/theme';
import { Card, Row, Screen, styles } from '../components/ui';
import { useAuth } from '../lib/auth';
import { helpPreference, pushPreference, pushSupported, setHelpPush, setPush } from '../lib/push';
import { refreshWidget, setWidgetHidePreference, widgetHidePreference, widgetSupported } from '../lib/widget';

/** Ayarlar (plan §6.7): sign out, notifications, the widget's hidden mode. */
export default function Settings() {
  const { session, signOut } = useAuth();
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [help, setHelp] = useState(true);
  const [hideWidget, setHideWidget] = useState(true);
  useEffect(() => {
    void pushPreference().then((on) => setNotify(pushSupported && on));
    void helpPreference().then(setHelp);
    void widgetHidePreference().then(setHideWidget);
  }, []);
  const toggleHelp = async (on: boolean) => {
    setBusy(true);
    setMessage(null);
    const result = await setHelpPush(on);
    setHelp(result.enabled);
    setMessage(result.error ?? null);
    setBusy(false);
  };
  const toggleWidget = async (hide: boolean) => {
    setHideWidget(hide);
    await setWidgetHidePreference(hide);
    void refreshWidget().catch(() => undefined);
  };
  const toggle = async (on: boolean) => {
    setBusy(true);
    setMessage(null);
    const result = await setPush(on);
    setNotify(result.enabled);
    setMessage(result.error ?? null);
    setBusy(false);
  };
  return (
    <Screen underHeader title="Ayarlar">
      <Card>
        <Row left="Hesap" right={session?.user.email ?? ''} />
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowLeft}>Bildirimler</Text>
            <Text style={styles.rowSub}>Gün açıldı, gün sonu, ortalamanın üstü ve ayın rekoru. Her biri günde en çok bir kez.</Text>
          </View>
          <Switch value={notify} disabled={busy || !pushSupported} onValueChange={(v) => void toggle(v)} accessibilityLabel="Bildirimler" />
        </View>
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowLeft}>Yardım çağrıları</Text>
            <Text style={styles.rowSub}>Kasadan yardım çağrılınca bu telefon kesik bip sesiyle çalar ve "Kim geliyor?" sorulur. Kafede çalışmayanlar kapatabilir.</Text>
          </View>
          <Switch value={help} disabled={busy} onValueChange={(v) => void toggleHelp(v)} accessibilityLabel="Yardım çağrıları" testID="help-switch" />
        </View>
        {widgetSupported && (
          <View style={[styles.row, { justifyContent: 'space-between' }]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowLeft}>Widget'ta tutarları gizle</Text>
              <Text style={styles.rowSub}>Ana ekrandaki Crumble widget'ında ₺ tutarlar yıldızlı başlar, göz düğmesine basınca görünür.</Text>
            </View>
            <Switch value={hideWidget} onValueChange={(v) => void toggleWidget(v)} accessibilityLabel="Widget'ta tutarları gizle" />
          </View>
        )}
        {message && <Text style={[styles.rowSub, { color: colors.danger }]}>{message}</Text>}
      </Card>
      <Pressable
        onPress={() => void signOut()}
        style={{ marginTop: 16, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: colors.danger, alignItems: 'center' }}
        accessibilityRole="button"
      >
        <Text style={{ color: colors.danger, fontWeight: '700' }}>Çıkış yap</Text>
      </Pressable>
    </Screen>
  );
}
