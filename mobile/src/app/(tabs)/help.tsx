import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import {
  emergencyNumbers as bundled,
  needsConfirmation,
  telHref,
} from '../../../../shared/emergencyNumbers';
import { loadNumbers, savedNumbers, type NumbersLoad } from '../../emergencyNumbers';
import {
  hasContacts,
  hoursText,
  loadContacts,
  mailLink,
  savedContacts,
  telLink,
  type ContactsLoad,
} from '../../contacts';
import { Button, Card, Screen, T } from '../../components';
import { useI18n } from '../../i18n';
import { colors, space } from '../../theme';

/** One tappable contact row: label, value, and the action a screen reader announces. */
function ContactRow({
  label,
  value,
  href,
  hint,
}: {
  label: string;
  value: string;
  href: string;
  hint: string;
}) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${label} ${value}`}
      accessibilityHint={hint}
      onPress={() => void Linking.openURL(href)}
      style={({ pressed }) => [styles.contact, pressed && { opacity: 0.8 }]}
    >
      <T style={styles.muted}>{label}</T>
      <T bold style={styles.link}>
        {value}
      </T>
    </Pressable>
  );
}

// Help & SOS. SOS opens first (emergency numbers, location by SMS). The numbers come from admin
// Settings through the same public API the web uses (N5, 12 Dec 2026), saved for offline; the
// bundled list only stands in on a first run with no network. Each stays "Pending Ministry
// confirmation" until MoPS confirms. Support contacts come from Settings (ADR-060) and show
// only once an approved version sets them. The help centre answers are the web's own.
export default function HelpScreen() {
  const { t, lang } = useI18n();
  const [list, setList] = useState<NumbersLoad>({ numbers: bundled, source: 'bundled' });
  const [contacts, setContacts] = useState<ContactsLoad | null>(null);
  useEffect(() => {
    let active = true;
    // The saved copies first (instant, offline), then Settings' current values.
    void savedNumbers().then(
      (saved) => active && setList((now) => (now.source === 'live' ? now : saved)),
    );
    void loadNumbers().then((loaded) => active && setList(loaded));
    void savedContacts().then(
      (saved) => active && setContacts((now) => (now?.source === 'live' ? now : saved)),
    );
    void loadContacts().then((loaded) => active && setContacts(loaded));
    return () => {
      active = false;
    };
  }, []);
  const emergencyNumbers = list.numbers;
  const c = contacts?.contacts;
  const hours = c ? hoursText(c, lang) : null;
  return (
    <Screen title={t('Help & SOS')}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('Open SOS')}
        accessibilityHint={t('Emergency numbers and sharing your location by text message')}
        onPress={() => router.push('/sos')}
        style={({ pressed }) => [styles.sos, pressed && { opacity: 0.85 }]}
      >
        <T bold style={styles.sosText}>
          SOS
        </T>
        <T style={styles.sosSub}>{t('This is not a monitored emergency service.')}</T>
      </Pressable>
      <T style={{ color: colors.muted }}>
        {t('Call directly from your phone. eTravel is not a monitored emergency service.')}
      </T>
      <T bold accessibilityRole="header">
        {t('Emergency numbers')}
      </T>
      {emergencyNumbers.map((entry) => (
        <Card key={entry.id}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t('Call')} ${entry.label[lang]} ${entry.number}`}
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

      <T bold accessibilityRole="header">
        {t('Contact eTravel')}
      </T>
      <Card>
        {c && hasContacts(c) ? (
          <>
            {c.supportHotline ? (
              <ContactRow
                label={t('Support hotline')}
                value={c.supportHotline}
                href={telLink(c.supportHotline)}
                hint={t('Calls this number')}
              />
            ) : null}
            {hours ? <T style={styles.muted}>{`${t('Hotline hours')}: ${hours}`}</T> : null}
            {c.messagingNumber ? (
              <ContactRow
                label={t('Messaging number (WhatsApp, LINE)')}
                value={c.messagingNumber}
                href={telLink(c.messagingNumber)}
                hint={t('Calls this number')}
              />
            ) : null}
            {c.supportEmail ? (
              <ContactRow
                label={t('Support email')}
                value={c.supportEmail}
                href={mailLink(c.supportEmail)}
                hint={t('Opens your email app')}
              />
            ) : null}
            {c.website ? (
              <ContactRow
                label={t('Website')}
                value={c.website}
                href={c.website}
                hint={t('Opens the website')}
              />
            ) : null}
            <T style={styles.muted}>
              {t('This is not an emergency line. In an emergency, call the numbers above.')}
            </T>
          </>
        ) : (
          <T style={styles.muted}>
            {contacts === null
              ? t('Loading…')
              : t('Support contact details are not published yet.')}
          </T>
        )}
      </Card>

      <T bold accessibilityRole="header">
        {t('Help')}
      </T>
      <Button
        variant="secondary"
        label={t('Questions and answers')}
        accessibilityHint={t('Opens the help centre')}
        onPress={() => router.push('/help-centre')}
      />
      <T bold accessibilityRole="header">
        {t('Hospitals and clinics')}
      </T>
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
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  link: { color: colors.primary },
  contact: { minHeight: 44, justifyContent: 'center', gap: 2 },
  sos: {
    backgroundColor: colors.danger,
    borderRadius: 12,
    padding: space.lg,
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
  },
  sosText: { color: colors.surface, fontSize: 28, lineHeight: 34 },
  sosSub: { color: colors.surface, fontSize: 14, lineHeight: 20, textAlign: 'center' },
});
