import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import {
  emergencyNumbers as bundled,
  needsConfirmation,
  telHref,
} from '../../../../shared/emergencyNumbers';
import { loadNumbers, savedNumbers, type NumbersLoad } from '../../emergencyNumbers';
import { Button, Card, Screen, T } from '../../components';
import { useI18n } from '../../i18n';
import { colors } from '../../theme';

// Help and SOS. The numbers come from admin Settings through the same public API the web
// uses (N5, 12 Dec 2026), saved for offline; the bundled list only stands in on a first run
// with no network. Each stays "Pending Ministry confirmation" until MoPS confirms.
export default function HelpScreen() {
  const { t, lang } = useI18n();
  const [list, setList] = useState<NumbersLoad>({ numbers: bundled, source: 'bundled' });
  useEffect(() => {
    let active = true;
    // The saved copy first (instant, offline), then Settings' current list.
    void savedNumbers().then(
      (saved) => active && setList((now) => (now.source === 'live' ? now : saved)),
    );
    void loadNumbers().then((loaded) => active && setList(loaded));
    return () => {
      active = false;
    };
  }, []);
  const emergencyNumbers = list.numbers;
  return (
    <Screen title={t('Help & SOS')}>
      <T style={{ color: colors.muted }}>
        {t('Call directly from your phone. eTravel is not a monitored emergency service.')}
      </T>
      <T bold>{t('Emergency numbers')}</T>
      {emergencyNumbers.map((entry) => (
        <Card key={entry.id}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${entry.label[lang]} ${entry.number}`}
            onPress={() => void Linking.openURL(telHref(entry))}
            style={styles.row}
          >
            <T bold>{entry.label[lang]}</T>
            <T bold style={styles.number}>
              {entry.number}
            </T>
          </Pressable>
          {needsConfirmation(entry) ? (
            <View>
              <T style={styles.pending}>{t('Pending Ministry confirmation')}</T>
            </View>
          ) : null}
        </Card>
      ))}
      <T bold>{t('Hospitals and clinics')}</T>
      <Button
        variant="secondary"
        label={t('Find a hospital or clinic')}
        onPress={() => router.push('/hospitals')}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 44,
    alignItems: 'center',
  },
  number: { color: colors.primary, fontSize: 20 },
  pending: { color: colors.noticeColor, fontSize: 13 },
});
