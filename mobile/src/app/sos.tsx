import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import * as Location from 'expo-location';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import {
  emergencyNumbers as bundled,
  needsConfirmation,
  telHref,
} from '../../../shared/emergencyNumbers';
import { Button, Card, Notice, Screen, T } from '../components';
import { vientianeToday } from '../dates';
import { loadNumbers, savedNumbers, type NumbersLoad } from '../emergencyNumbers';
import { useI18n } from '../i18n';
import {
  HOLD_MS,
  currentTrip,
  locationProblemText,
  readLocation,
  sosMessage,
  type Locator,
  type ShareState,
} from '../sos';
import { rememberedTrips } from '../trips';
import { colors, space } from '../theme';

/** The phone's location service: permission asked only when the traveller asks to share. */
const phoneLocator: Locator = {
  requestPermission: async () =>
    (await Location.requestForegroundPermissionsAsync()).status === 'granted',
  currentPosition: async () => {
    const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    return {
      latitude: p.coords.latitude,
      longitude: p.coords.longitude,
      accuracy: p.coords.accuracy,
    };
  },
};

/** Hold (or confirm), one location read, then a prepared SMS. Nothing is sent by eTravel. */
function ShareLocation({ reference }: { reference: string | null }) {
  const { t, lang } = useI18n();
  const [share, setShare] = useState<ShareState>({ step: 'idle' });
  const [hint, setHint] = useState('');
  const locate = async () => {
    setShare({ step: 'locating' });
    setShare(await readLocation(phoneLocator));
  };
  const message = sosMessage(share, reference, lang);
  return (
    <Card>
      <T bold accessibilityRole="header">
        {t('Share my location by SMS')}
      </T>
      <T>
        {t(
          'Your phone reads your location once and writes a text message. You choose who to send it to in your messages app. eTravel does not send or receive it.',
        )}
      </T>
      {share.step === 'ready' && message ? (
        <View style={styles.stack}>
          {share.problem ? (
            <Notice>
              {`${t(locationProblemText[share.problem])} ${t('You can still send a message without your location.')}`}
            </Notice>
          ) : (
            <T accessibilityLiveRegion="polite">
              {t('Location found. Check the message, then open it.')}
            </T>
          )}
          <View
            style={styles.preview}
            accessible
            accessibilityLabel={`${t('Message preview')}: ${message.body}`}
          >
            <T style={styles.previewText}>{message.body}</T>
          </View>
          <Button
            label={t('Open messages app')}
            onPress={() => void Linking.openURL(message.href)}
          />
          <Button
            variant="secondary"
            label={t('Try location again')}
            onPress={() => void locate()}
          />
          <Button
            variant="secondary"
            label={t('Start again')}
            onPress={() => setShare({ step: 'idle' })}
          />
        </View>
      ) : share.step === 'confirm' ? (
        <View style={styles.stack}>
          <T>{t('Read your location now and prepare a text message? Nothing is sent yet.')}</T>
          <Button label={t('Get my location')} onPress={() => void locate()} />
          <Button
            variant="secondary"
            label={t('Cancel')}
            onPress={() => setShare({ step: 'idle' })}
          />
        </View>
      ) : (
        <View style={styles.stack}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              share.step === 'locating' ? t('Finding your location…') : t('Hold to share')
            }
            accessibilityHint={t('Press and hold for about 2 seconds.')}
            accessibilityState={{
              disabled: share.step === 'locating',
              busy: share.step === 'locating',
            }}
            disabled={share.step === 'locating'}
            delayLongPress={HOLD_MS}
            onLongPress={() => {
              setHint('');
              void locate();
            }}
            onPress={() =>
              setHint(t('Keep holding for about 2 seconds, or use “Share without holding”.'))
            }
            style={({ pressed }) => [styles.hold, pressed && styles.holdPressed]}
          >
            <T bold style={styles.holdText}>
              {share.step === 'locating' ? t('Finding your location…') : t('Hold to share')}
            </T>
          </Pressable>
          <T style={styles.muted}>{t('Press and hold for about 2 seconds.')}</T>
          {hint ? (
            <T style={styles.muted} accessibilityLiveRegion="polite">
              {hint}
            </T>
          ) : null}
          <Button
            variant="secondary"
            label={t('Share without holding')}
            disabled={share.step === 'locating'}
            onPress={() => setShare({ step: 'confirm' })}
          />
        </View>
      )}
    </Card>
  );
}

// SOS (ADR-030; ADR-043 flags `sos.desk` and `sos.live_alert` off): the same screen as the web
// traveller SOS. It never promises a response and never says an alert was sent: there is no
// alert button while the live alert is off. Emergency numbers first, one tap to call.
export default function SosScreen() {
  const { t, lang } = useI18n();
  const [list, setList] = useState<NumbersLoad>({ numbers: bundled, source: 'bundled' });
  useEffect(() => {
    let active = true;
    void savedNumbers().then(
      (saved) => active && setList((now) => (now.source === 'live' ? now : saved)),
    );
    void loadNumbers().then((loaded) => active && setList(loaded));
    return () => {
      active = false;
    };
  }, []);
  const trip = currentTrip(rememberedTrips(), vientianeToday());
  return (
    <Screen title="SOS">
      <View style={styles.warning} accessibilityRole="alert">
        <T bold style={styles.warningText}>
          {t('This is not a monitored emergency service.')}
        </T>
        <T style={styles.warningText}>{t('Call emergency services first.')}</T>
      </View>
      <T bold accessibilityRole="header">
        {t('Emergency numbers in Laos')}
      </T>
      {list.numbers.map((n) => (
        <View key={n.id} style={styles.stackTight}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t('Call')} ${n.label[lang]} ${n.number}`}
            onPress={() => void Linking.openURL(telHref(n))}
            style={({ pressed }) => [styles.call, pressed && { opacity: 0.85 }]}
          >
            <T bold style={styles.callLabel}>
              {n.label[lang]}
            </T>
            <T bold style={styles.callNumber}>
              {n.number}
            </T>
          </Pressable>
          {needsConfirmation(n) ? (
            <T style={styles.pending}>{t('Pending Ministry confirmation')}</T>
          ) : null}
        </View>
      ))}
      <T style={styles.muted}>
        {t(
          'These numbers are commonly published. The Ministry of Public Security has not confirmed them for this app yet.',
        )}
      </T>
      {trip?.kind === 'group' ? (
        <Card>
          <T bold accessibilityRole="header">
            {t('Call your tour operator')}
          </T>
          <T>
            {t(
              'You are on group trip {reference}. Call your tour operator or guide on the number they gave you.',
            ).replace('{reference}', trip.reference)}
          </T>
          <T style={styles.muted}>
            {t(
              'Your agency is not notified automatically. Tell them yourself after you have called emergency services.',
            )}
          </T>
        </Card>
      ) : null}
      <ShareLocation reference={trip?.reference ?? null} />
      <Button
        variant="secondary"
        label={t('Find a hospital or clinic')}
        onPress={() => router.push('/hospitals')}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  pending: { color: colors.noticeColor, fontSize: 13 },
  stack: { gap: space.sm },
  stackTight: { gap: 2 },
  warning: {
    backgroundColor: colors.dangerBackground,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: 8,
    padding: space.md,
    gap: space.xs,
  },
  warningText: { color: colors.danger },
  call: {
    minHeight: 64,
    borderRadius: 12,
    backgroundColor: colors.danger,
    paddingHorizontal: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  callLabel: { color: colors.surface, flex: 1 },
  callNumber: { color: colors.surface, fontSize: 26, lineHeight: 32 },
  hold: {
    minHeight: 72,
    borderRadius: 36,
    borderWidth: 2,
    borderColor: colors.danger,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  holdPressed: { backgroundColor: colors.dangerBackground },
  holdText: { color: colors.danger, fontSize: 18 },
  preview: {
    backgroundColor: colors.canvas,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 8,
    padding: space.md,
  },
  previewText: { fontSize: 14, lineHeight: 20 },
});
