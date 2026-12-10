import { StyleSheet, View } from 'react-native';
import { Screen, T } from '../../components';
import { sampleDemoPolicy } from '../../demoPolicy';
import { useI18n } from '../../i18n';
import { colors, space } from '../../theme';

// ePolicy wallet placeholder. The real wallet keeps the traveller's cards and QR on the phone
// for offline use (ADR-028); this M0 screen shows one synthetic sample card only.
export default function WalletScreen() {
  const { t } = useI18n();
  const card = sampleDemoPolicy();
  const rows: [string, string][] = [
    [t('Traveller'), card.traveller],
    [t('Insurer'), card.insurer],
    [t('Destination'), card.destination],
    [t('Valid from'), card.validFrom],
    [t('Valid until'), card.validUntil],
    [t('Total'), card.premiumText],
  ];
  return (
    <Screen title={t('Wallet')}>
      <View
        style={styles.card}
        accessible
        accessibilityLabel={`${t('Sample card')}. ${t('Demonstration · no coverage')}`}
      >
        <View style={styles.badge}>
          <T bold style={styles.badgeText}>
            {t('Demonstration · no coverage')}
          </T>
        </View>
        <T style={styles.notice}>
          {t('This is not an insurance policy. No insurer covers this trip.')}
        </T>
        {rows.map(([label, value]) => (
          <View key={label} style={styles.row}>
            <T style={styles.label}>{label}</T>
            <T style={styles.value}>{value}</T>
          </View>
        ))}
        <View style={styles.qr}>
          <T style={styles.qrNote}>{t('Demonstration QR · not proof of insurance')}</T>
          <T style={styles.label}>{t('Short reference')}</T>
          <T bold style={styles.ref}>
            {card.shortRefText}
          </T>
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.deepTeal,
    borderRadius: 16,
    padding: space.lg,
    gap: space.sm,
  },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: colors.badgeDemoBackground,
    borderColor: colors.badgeDemoOutline,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  badgeText: { color: colors.badgeDemoColor, fontSize: 13, lineHeight: 20 },
  notice: { color: colors.heroMuted, fontSize: 14, lineHeight: 20 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  label: { color: colors.heroMuted, fontSize: 14 },
  value: { color: colors.heroText, fontSize: 15, flexShrink: 1, textAlign: 'right' },
  qr: {
    marginTop: space.sm,
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: space.lg,
    alignItems: 'center',
    gap: space.xs,
  },
  qrNote: { color: colors.badgeDemoColor, fontSize: 13, textAlign: 'center' },
  ref: { color: colors.deepTeal, fontSize: 22, letterSpacing: 2 },
});
