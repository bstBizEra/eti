import { useState } from 'react';
import { ePolicyStatus, insurerStatusCode } from '../../shared/insurerStatus';
import { Pressable, StyleSheet, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { webBaseUrl } from './api';
import { T } from './components';
import { formatDate } from './dates';
import { useI18n } from './i18n';
import { statusWord } from './trips';
import type { CachedCard } from './walletCache';
import { colors, space } from './theme';

// One demonstration ePolicy card with its traveller QR, shared by the Wallet tab and the
// saved copy shown after the session ends. Never coverage (ADR-011).
export function PolicyCard({ card }: { card: CachedCard }) {
  const { t, lang } = useI18n();
  const [selected, setSelected] = useState(0);
  const traveller = card.travellers[selected] ?? card.travellers[0];
  const delegated = card.bindAuthority === 'delegated_demo';
  // One status after a delegated issue (D1, 12 Dec 2026): "insurer review pending" until the
  // insurer accepts; a card saved before the review field existed reads as pending.
  const insurerCode = insurerStatusCode(card.insurerStatus, card.bindAuthority, card.insurerReview);
  const policyCode = ePolicyStatus(card.insurerStatus, card.bindAuthority, card.insurerReview);
  const rows: [string, string][] = [
    [t('Travel dates'), `${formatDate(card.startDate, lang)} – ${formatDate(card.endDate, lang)}`],
    [t('Package'), card.packageName ?? t('Package not recorded')],
    [t('Insurer'), card.insurerName ?? t('Not recorded')],
    [t('Payment'), card.paymentStatus ? t(statusWord(card.paymentStatus)) : t('Not recorded')],
    [
      t('Insurer response'),
      insurerCode ? t(statusWord(insurerCode)) : t('Paid · awaiting insurer'),
    ],
    [t('ePolicy'), t(statusWord(policyCode))],
  ];
  return (
    <View style={styles.card}>
      <View
        style={styles.badge}
        accessible
        accessibilityLabel={`${t('Demonstration · no coverage')}. ${t(
          'This is not an insurance policy. No insurer covers this trip.',
        )}`}
      >
        <T bold style={styles.badgeText}>
          {t('Demonstration · no coverage')}
        </T>
      </View>
      <T style={styles.notice}>
        {t('This is not an insurance policy. No insurer covers this trip.')}
      </T>
      <T style={styles.eyebrow}>{card.reference}</T>
      <T bold style={styles.title} accessibilityRole="header">
        {card.destination || t('Destination not set')}
      </T>
      {rows.map(([label, value]) => (
        <View key={label} style={styles.row} accessible accessibilityLabel={`${label}: ${value}`}>
          <T style={styles.label}>{label}</T>
          <T style={styles.value}>{value}</T>
        </View>
      ))}
      {card.insurerStatus ? (
        <View style={styles.authority}>
          <T bold style={styles.authorityTitle}>
            {delegated && card.insurerReview === 'DECLINED'
              ? t('Cancelled · refund under review')
              : delegated
                ? card.kind === 'group'
                  ? t('ePolicy issued after TeleTour approval (demo)')
                  : t('ePolicy issued after payment (demo)')
                : t(statusWord(card.insurerStatus))}
          </T>
          <T style={styles.authorityText}>
            {delegated && card.insurerReview === 'DECLINED'
              ? t(
                  'The insurer declined after issue, so the demonstration ePolicy is cancelled. A refund is under review.',
                )
              : delegated
                ? card.kind === 'group'
                  ? t(
                      'Issued when the paid group’s TeleTour plan was approved by both ministries, under delegated insurer authority. The insurer reviews it afterwards. Demonstration only: no insurance coverage until a signed delegation agreement exists.',
                    )
                  : t(
                      'Issued right after the successful payment under delegated insurer authority. The insurer reviews it afterwards. Demonstration only: no insurance coverage until a signed delegation agreement exists.',
                    )
                : t(
                    'Simulation results provide no insurance coverage. A real policy requires authoritative insurer confirmation.',
                  )}
          </T>
        </View>
      ) : null}
      {card.travellers.length > 1 ? (
        <View
          style={styles.chips}
          accessibilityRole="radiogroup"
          accessibilityLabel={t('Show QR for')}
        >
          {card.travellers.map((row, index) => (
            <Pressable
              key={index}
              accessibilityRole="radio"
              accessibilityState={{ checked: index === selected }}
              accessibilityLabel={row.name}
              onPress={() => setSelected(index)}
              style={[styles.chip, index === selected && styles.chipSelected]}
            >
              <T style={{ color: index === selected ? colors.deepTeal : colors.heroText }}>
                {row.name}
              </T>
            </Pressable>
          ))}
        </View>
      ) : null}
      {traveller?.token ? (
        <View
          style={styles.qr}
          accessible
          accessibilityLabel={`${t('Demonstration verification QR for {name}').replace(
            '{name}',
            traveller.name,
          )}. ${t('Demonstration QR · not proof of insurance')}${
            traveller.shortRef ? `. ${t('Short reference')} ${traveller.shortRef}` : ''
          }`}
        >
          <QRCode
            value={`${webBaseUrl()}/#verify/${traveller.token}`}
            size={216}
            quietZone={8}
            color={colors.deepTeal}
            backgroundColor={colors.surface}
            ecl="M"
          />
          <T style={styles.qrNote}>{t('Demonstration QR · not proof of insurance')}</T>
          {traveller.shortRef ? (
            <>
              <T style={styles.qrLabel}>{t('Short reference')}</T>
              <T bold style={styles.ref}>
                {traveller.shortRef}
              </T>
            </>
          ) : null}
          <T style={styles.qrLabel}>{traveller.name}</T>
        </View>
      ) : (
        <T style={styles.notice}>
          {t('The traveller QR appears after the demonstration insurer response.')}
        </T>
      )}
      <T style={styles.notice}>
        {card.insurerHotline
          ? t('Insurer hotline: {number}').replace('{number}', card.insurerHotline)
          : t('Insurer hotline: not yet provided')}
      </T>
    </View>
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
  eyebrow: { color: colors.heroMuted, fontSize: 13, letterSpacing: 1 },
  title: { color: colors.heroText, fontSize: 22, lineHeight: 30 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  label: { color: colors.heroMuted, fontSize: 14, lineHeight: 20 },
  value: { color: colors.heroText, fontSize: 15, flexShrink: 1, textAlign: 'right' },
  authority: {
    backgroundColor: colors.noticeBackground,
    borderColor: colors.noticeBorder,
    borderWidth: 1,
    borderRadius: 8,
    padding: space.md,
    gap: space.xs,
  },
  authorityTitle: { color: colors.noticeColor },
  authorityText: { color: colors.noticeColor, fontSize: 14, lineHeight: 20 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.heroMuted,
  },
  chipSelected: { backgroundColor: colors.heroText, borderColor: colors.heroText },
  qr: {
    marginTop: space.sm,
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: space.lg,
    alignItems: 'center',
    gap: space.xs,
  },
  qrNote: { color: colors.badgeDemoColor, fontSize: 13, textAlign: 'center' },
  qrLabel: { color: colors.muted, fontSize: 14 },
  ref: { color: colors.deepTeal, fontSize: 22, letterSpacing: 2 },
});
