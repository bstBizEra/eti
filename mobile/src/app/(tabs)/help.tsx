import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { emergencyNumbers, needsConfirmation, telHref } from '../../../../shared/emergencyNumbers';
import { Card, Screen, T } from '../../components';
import { useI18n } from '../../i18n';
import { colors } from '../../theme';

// Help and SOS. The numbers come from shared/emergencyNumbers.ts, the one list the web
// wallet and SOS screen use; each stays "Pending Ministry confirmation" until MoPS confirms.
export default function HelpScreen() {
  const { t, lang } = useI18n();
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
