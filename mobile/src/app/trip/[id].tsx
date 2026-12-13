import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { listTrips } from '../../api';
import { useAuth } from '../../auth';
import { Button, Card, Loading, Notice, Screen, T } from '../../components';
import { formatDate } from '../../dates';
import { useI18n } from '../../i18n';
import {
  canContinueBuying,
  rememberTrips,
  rememberedTrip,
  statusWord,
  toTrips,
  type StepState,
  type Trip,
} from '../../trips';
import { colors, space } from '../../theme';

const STEP_MARK: Record<StepState, string> = {
  done: '✓',
  demo: '◇',
  current: '●',
  todo: '○',
  blocked: '✕',
};
const STEP_WORD: Record<StepState, string> = {
  done: 'Done',
  demo: 'Demonstration only',
  current: 'In progress',
  todo: 'Not started',
  blocked: 'Stopped',
};

// A trip's detail (M1, read-only): reference, dates, destination and its progress steps, from
// the list already loaded (or GET /api/v1/cases again after a restart). No personal data
// beyond what the list shows is fetched.
export default function TripScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang } = useI18n();
  const { status } = useAuth();
  const router = useRouter();
  const [trip, setTrip] = useState<Trip | null | undefined>(
    () => rememberedTrip(String(id)) ?? undefined,
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (trip !== undefined) return;
    const controller = new AbortController();
    listTrips({ signal: controller.signal })
      .then((body) => {
        const trips = toTrips(body);
        rememberTrips(trips);
        setTrip(trips.find((row) => row.id === id) ?? null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [id, trip]);

  if (status === 'signedOut') return <Redirect href="/sign-in" />;
  if (failed)
    return (
      <Screen title={t('Trip')}>
        <Notice tone="error">{t('Your trips could not be loaded. Try again.')}</Notice>
      </Screen>
    );
  if (trip === undefined)
    return (
      <Screen title={t('Trip')}>
        <Loading label={t('Loading…')} />
      </Screen>
    );
  if (trip === null)
    return (
      <Screen title={t('Trip')}>
        <Notice tone="error">{t('This trip was not found.')}</Notice>
      </Screen>
    );

  const rows: [string, string][] = [
    [t('Reference'), trip.reference],
    [t('Destination'), trip.destination || t('Destination not set')],
    [t('Travel dates'), `${formatDate(trip.startDate, lang)} – ${formatDate(trip.endDate, lang)}`],
    [t('Travellers'), String(trip.travellerCount)],
    [t('Status'), t(statusWord(trip.statusCode))],
  ];
  return (
    <Screen title={trip.destination || t('Destination not set')}>
      <Card>
        {rows.map(([label, value]) => (
          <View key={label} style={styles.row} accessible accessibilityLabel={`${label}: ${value}`}>
            <T style={styles.label}>{label}</T>
            <T bold style={styles.value}>
              {value}
            </T>
          </View>
        ))}
      </Card>
      <Card>
        <T bold accessibilityRole="header">
          {t('Progress')}
        </T>
        {trip.steps.map((step) => (
          <View
            key={step.label}
            style={styles.step}
            accessible
            accessibilityLabel={`${t(step.label)}: ${t(STEP_WORD[step.state])}`}
          >
            <T
              bold
              style={[
                styles.mark,
                step.state === 'done' && { color: colors.primary },
                step.state === 'blocked' && { color: colors.danger },
              ]}
            >
              {STEP_MARK[step.state]}
            </T>
            <View style={{ flex: 1 }}>
              <T>{t(step.label)}</T>
              <T style={styles.label}>{t(STEP_WORD[step.state])}</T>
            </View>
          </View>
        ))}
      </Card>
      {canContinueBuying(trip) ? (
        <Button
          label={t('Continue')}
          accessibilityHint={t('Continues insuring this trip')}
          onPress={() => router.push({ pathname: '/buy', params: { id: trip.id } })}
        />
      ) : null}
      <Notice>
        {t(
          'Payment, review, and insurer confirmation each have their own status. Coverage begins only after authoritative insurer confirmation.',
        )}
      </Notice>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md, minHeight: 32 },
  label: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  value: { flexShrink: 1, textAlign: 'right' },
  step: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start', minHeight: 44 },
  mark: { width: 24, fontSize: 18, color: colors.muted, textAlign: 'center' },
});
