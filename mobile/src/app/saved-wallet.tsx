import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Button, Card, Loading, Notice, Screen, T } from '../components';
import { formatDateTime } from '../dates';
import { useI18n } from '../i18n';
import { PolicyCard } from '../PolicyCard';
import { readWalletCache, type WalletCache } from '../walletCache';
import { colors } from '../theme';

// The wallet saved on this phone, readable without a session (owner decision, 10 Dec 2026):
// after the 30-day sign-in expires, or with no network to sign in again, the traveller can
// still show their demonstration ePolicy until each trip ends. Read-only; it refreshes only
// after signing in. Signing out deletes it. Never coverage (ADR-011).
export default function SavedWalletScreen() {
  const { t, lang } = useI18n();
  const [cache, setCache] = useState<WalletCache | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    void readWalletCache().then((value) => {
      if (active) setCache(value);
    });
    return () => {
      active = false;
    };
  }, []);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/sign-in'));
  return (
    <Screen title={t('Saved ePolicies')}>
      <Notice title={t('Saved copy on this phone')}>
        {t('You are signed out. Sign in to refresh. Saved cards are removed when each trip ends.')}
      </Notice>
      {cache?.savedAt ? (
        <T style={styles.updated} accessibilityLiveRegion="polite">
          {t('Last updated {time}').replace('{time}', formatDateTime(cache.savedAt, lang))}
        </T>
      ) : null}
      {cache === undefined ? <Loading label={t('Loading…')} /> : null}
      {cache !== undefined && !cache?.cards.length ? (
        <Card>
          <T style={{ color: colors.muted }}>{t('Nothing saved on this phone.')}</T>
        </Card>
      ) : null}
      {cache?.cards.map((card) => (
        <PolicyCard key={card.caseId} card={card} />
      ))}
      <Button label={t('Sign in')} variant="secondary" onPress={back} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  updated: { color: colors.muted, fontSize: 14, lineHeight: 20 },
});
