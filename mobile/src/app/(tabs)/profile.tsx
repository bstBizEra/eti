import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { apiBaseUrl, isNetworkFailure } from '../../api';
import { disablePush, enablePush, pushState, type PushState } from '../../push';
import { useAuth } from '../../auth';
import { Button, Card, Screen, T } from '../../components';
import { useI18n, type Lang } from '../../i18n';
import { colors, fonts, space } from '../../theme';

const LANGS: { lang: Lang; label: string; font?: string }[] = [
  { lang: 'en', label: 'English' },
  { lang: 'lo', label: 'ພາສາລາວ', font: fonts.lao },
];

export default function ProfileScreen() {
  const { t, lang, setLang } = useI18n();
  const { signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  const [push, setPush] = useState<PushState | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  useEffect(() => {
    void pushState().then(setPush);
  }, []);
  const togglePush = async () => {
    setPushBusy(true);
    setPushError(null);
    try {
      setPush(push === 'on' ? await disablePush() : await enablePush());
    } catch (error) {
      setPushError(
        isNetworkFailure(error)
          ? t('Cannot reach the eTravel server. Check your connection and try again.')
          : t('Phone notifications could not be turned on. Try again.'),
      );
    } finally {
      setPushBusy(false);
    }
  };
  const pushNote: Partial<Record<PushState, string>> = {
    on: t('On. This phone shows a short notice when a trip has an update.'),
    off: t('Off. Updates still appear in Notifications in the app.'),
    denied: t('Notifications are blocked for eTravel in your phone settings.'),
    unavailable: t('Phone notifications are not available on this build yet.'),
  };
  return (
    <Screen title={t('Profile')}>
      <Card>
        <T bold>{t('Phone notifications')}</T>
        {push ? <T style={{ color: colors.muted }}>{pushNote[push]}</T> : null}
        <T style={{ color: colors.muted, fontSize: 14 }}>
          {t(
            'A notice only says that there is an update and its trip reference. Details stay in the app.',
          )}
        </T>
        {pushError ? <T style={{ color: colors.danger }}>{pushError}</T> : null}
        {push === 'unavailable' ? null : (
          <Button
            variant="secondary"
            label={
              push === 'on' ? t('Turn off phone notifications') : t('Turn on phone notifications')
            }
            busy={pushBusy || push === null}
            onPress={() => void togglePush()}
          />
        )}
      </Card>
      <Card>
        <T bold>{t('Language')}</T>
        <View style={styles.toggle} accessibilityRole="radiogroup">
          {LANGS.map((option) => {
            const selected = option.lang === lang;
            return (
              <Pressable
                key={option.lang}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                onPress={() => setLang(option.lang)}
                style={[styles.option, selected && styles.optionSelected]}
              >
                <T
                  bold={selected}
                  style={[
                    { color: selected ? colors.surface : colors.ink },
                    option.font ? { fontFamily: option.font } : null,
                  ]}
                >
                  {option.label}
                </T>
              </Pressable>
            );
          })}
        </View>
      </Card>
      <Card>
        <T style={{ color: colors.muted }}>
          {t('Signing out removes your saved policies from this phone.')}
        </T>
        <Button
          variant="secondary"
          label={t('Sign out')}
          busy={busy}
          onPress={() => {
            setBusy(true);
            // The session listener sends the app back to the sign-in screen.
            void signOut().finally(() => setBusy(false));
          }}
        />
        {/* Developer information only (N7, 12 Dec 2026): release builds never show it. */}
        {__DEV__ ? (
          <T style={{ color: colors.muted, fontSize: 13 }}>
            {t('API server')}: {apiBaseUrl()}
          </T>
        ) : null}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  toggle: { flexDirection: 'row', gap: space.sm },
  option: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  optionSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
});
