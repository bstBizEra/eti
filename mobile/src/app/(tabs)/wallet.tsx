import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { RefreshControl, StyleSheet } from 'react-native';
import { ApiError } from '../../api';
import { PolicyCard } from '../../PolicyCard';
import { Card, Loading, Notice, Screen, T } from '../../components';
import { formatDateTime } from '../../dates';
import { useI18n } from '../../i18n';
import { loadWallet, readWalletCache, type WalletLoad } from '../../walletCache';
import { colors } from '../../theme';

// Offline ePolicy wallet (ADR-028): GET /api/v1/wallet, saved on the phone after every
// successful load and shown from that copy when there is no network. Every card is a
// demonstration with no insurance coverage (ADR-011).
export default function WalletScreen() {
  const { t, lang } = useI18n();
  const [state, setState] = useState<WalletLoad | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    const result = await loadWallet();
    // A 401 ends the session: the gate opens the sign-in screen, nothing to show here.
    if (result.error instanceof ApiError && result.error.status === 401) return;
    setState(result);
  }, []);

  useEffect(() => {
    let active = true;
    // Show the saved copy at once; the focus effect below refreshes it from the server.
    void readWalletCache().then((cache) => {
      if (active && cache) setState((now) => now ?? { cache, offline: false, error: null });
    });
    return () => {
      active = false;
    };
  }, []);
  // On every visit, so a trip just paid in the app appears without a pull to refresh.
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const onPull = async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  };

  const cache = state?.cache ?? null;
  return (
    <Screen
      title={t('Wallet')}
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
      {state?.offline ? (
        <Notice title={t('Offline')}>
          {cache
            ? t('Showing the copy saved on this phone.')
            : t('Offline · nothing saved on this phone yet')}
        </Notice>
      ) : null}
      {state?.error ? (
        <Notice tone="error">{t('Your policies could not be refreshed. Try again.')}</Notice>
      ) : null}
      {cache?.savedAt ? (
        <T style={styles.updated} accessibilityLiveRegion="polite">
          {t('Last updated {time}').replace('{time}', formatDateTime(cache.savedAt, lang))}
        </T>
      ) : null}
      {!state ? <Loading label={t('Loading…')} /> : null}
      {state && cache && cache.cards.length === 0 ? (
        <Card>
          <T style={{ color: colors.muted }}>
            {t(
              'No policies yet. A trip appears here after its demonstration payment or insurer response.',
            )}
          </T>
        </Card>
      ) : null}
      {cache?.cards.map((card) => (
        <PolicyCard key={card.caseId} card={card} />
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  updated: { color: colors.muted, fontSize: 14, lineHeight: 20 },
});
