import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { apiBaseUrl } from '../../api';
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
  return (
    <Screen title={t('Profile')}>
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
