import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { ApiError, isNetworkFailure, listTrips } from '../../api';
import { listInbox } from '../../notifications';
import { Button, Card, Loading, Notice, Screen, T } from '../../components';
import { formatDate } from '../../dates';
import { useI18n } from '../../i18n';
import { rememberTrips, statusWord, toTrips, type Trip } from '../../trips';
import { colors, space } from '../../theme';

type Load = { trips: Trip[] | null; error: 'offline' | 'failed' | null };

// My trips: the signed-in traveller's cases from GET /api/v1/cases, the list the web traveller
// app shows. "Insure a trip" opens the buy flow (ADR-099, synthetic payment only).
export default function TripsScreen() {
  const { t, lang } = useI18n();
  const router = useRouter();
  const [load, setLoad] = useState<Load>({ trips: null, error: null });
  const [refreshing, setRefreshing] = useState(false);
  const [unread, setUnread] = useState<number | null>(null);
  const abort = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    try {
      // The unread count is a hint only; a failure leaves the inbox link without a number.
      void listInbox(undefined, { signal: controller.signal })
        .then((page) => !controller.signal.aborted && setUnread(page.unread))
        .catch(() => undefined);
      const trips = toTrips(await listTrips({ signal: controller.signal }));
      rememberTrips(trips);
      if (!controller.signal.aborted) setLoad({ trips, error: null });
    } catch (error) {
      if (controller.signal.aborted) return;
      // A 401 ends the session (api.ts) and the gate opens the sign-in screen.
      if (error instanceof ApiError && error.status === 401) return;
      setLoad((previous) => ({
        trips: previous.trips,
        error: isNetworkFailure(error) ? 'offline' : 'failed',
      }));
    }
  }, []);

  // On every visit, so a trip bought in the app shows when the traveller comes back.
  useFocusEffect(
    useCallback(() => {
      void refresh();
      return () => abort.current?.abort();
    }, [refresh]),
  );

  const onPull = async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  };

  const travellers = (n: number) =>
    (n === 1 ? t('1 traveller') : t('{count} travellers')).replace('{count}', String(n));

  return (
    <Screen
      title={t('My trips')}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void onPull()}
          tintColor={colors.primary}
          colors={[colors.primary]}
          accessibilityLabel={t('Pull to refresh')}
        />
      }
    >
      <Button
        label={t('Insure a trip')}
        accessibilityHint={t('Starts a demonstration quote and payment')}
        onPress={() => router.push('/buy')}
      />
      <Button
        variant="secondary"
        label={
          unread
            ? t('Notifications ({count} unread)').replace('{count}', String(unread))
            : t('Notifications')
        }
        accessibilityHint={t('Opens your notifications')}
        onPress={() => router.push('/inbox')}
      />
      {load.error ? (
        <Notice tone="error">
          {load.error === 'offline'
            ? t('Cannot reach the eTravel server. Check your connection and try again.')
            : t('Your trips could not be loaded. Try again.')}
        </Notice>
      ) : null}
      {load.error && !load.trips ? (
        <Button variant="secondary" label={t('Try again')} onPress={() => void refresh()} />
      ) : null}
      {!load.trips && !load.error ? <Loading label={t('Loading…')} /> : null}
      {load.trips && load.trips.length === 0 ? (
        <Card>
          <T bold>{t('No trips yet')}</T>
          <T style={{ color: colors.muted }}>
            {t('Trips you insure in the app or on the eTravel website appear here.')}
          </T>
        </Card>
      ) : null}
      {load.trips?.map((trip) => {
        const destination = trip.destination || t('Destination not set');
        const dates = `${formatDate(trip.startDate, lang)} – ${formatDate(trip.endDate, lang)}`;
        const status = t(statusWord(trip.statusCode));
        return (
          <Pressable
            key={trip.id}
            accessibilityRole="button"
            accessibilityLabel={`${destination}, ${trip.reference}, ${dates}, ${status}`}
            accessibilityHint={t('Opens the trip')}
            onPress={() => router.push({ pathname: '/trip/[id]', params: { id: trip.id } })}
            style={({ pressed }) => [styles.row, pressed && { opacity: 0.8 }]}
          >
            <View style={styles.rowText}>
              <T bold>{destination}</T>
              <T style={styles.meta}>
                {trip.reference} · {trip.kind === 'group' ? t('Group tour') : t('Individual trip')}
              </T>
              <T style={styles.meta}>
                {dates} · {travellers(trip.travellerCount)}
              </T>
            </View>
            <View style={styles.chip}>
              <T style={styles.chipText}>{status}</T>
            </View>
          </Pressable>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 64,
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 12,
    padding: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  rowText: { flex: 1, gap: 2 },
  meta: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  chip: {
    maxWidth: '40%',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.badgeDemoOutline,
    backgroundColor: colors.badgeDemoBackground,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
  },
  chipText: { color: colors.badgeDemoColor, fontSize: 13, lineHeight: 18, textAlign: 'center' },
});
