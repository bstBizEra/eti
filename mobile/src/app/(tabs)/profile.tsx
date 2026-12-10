import { Pressable, StyleSheet, View } from 'react-native';
import { apiBaseUrl } from '../../api';
import { Card, Screen, T } from '../../components';
import { useI18n, type Lang } from '../../i18n';
import { colors, fonts, space } from '../../theme';

const LANGS: { lang: Lang; label: string; font?: string }[] = [
  { lang: 'en', label: 'English' },
  { lang: 'lo', label: 'ພາສາລາວ', font: fonts.lao },
];

export default function ProfileScreen() {
  const { t, lang, setLang } = useI18n();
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
        <T style={{ color: colors.muted }}>{t('Sign-in arrives in a later milestone.')}</T>
        <T style={{ color: colors.muted, fontSize: 13 }}>
          {t('API server')}: {apiBaseUrl()}
        </T>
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
