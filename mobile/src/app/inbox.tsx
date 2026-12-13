import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { ApiError, isNetworkFailure } from '../api';
import { Button, Card, Loading, Notice, Screen, T } from '../components';
import { formatDateTime } from '../dates';
import { useI18n } from '../i18n';
import {
  listInbox,
  markInboxAllRead,
  markInboxRead,
  notificationTitle,
  type InboxItem,
} from '../notifications';
import { colors, space } from '../theme';

type Load = {
  items: InboxItem[] | null;
  next: string | null;
  unread: number;
  error: 'offline' | 'failed' | null;
};

// Notifications (ADR-022, ADR-096): the account's in-app inbox, the same list the web shows.
// Opened from the Trips screen or by tapping a phone notification. Informational only.
export default function InboxScreen() {
  const { t, lang } = useI18n();
  const [load, setLoad] = useState<Load>({ items: null, next: null, unread: 0, error: null });
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    try {
      const page = await listInbox(undefined, { signal: controller.signal });
      if (!controller.signal.aborted)
        setLoad({ items: page.items, next: page.nextCursor, unread: page.unread, error: null });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) return;
      setLoad((previous) => ({
        ...previous,
        error: isNetworkFailure(error) ? 'offline' : 'failed',
      }));
    }
  }, []);
  useEffect(() => {
    void refresh();
    return () => abort.current?.abort();
  }, [refresh]);

  const more = async () => {
    if (!load.next) return;
    setBusy(true);
    try {
      const page = await listInbox(load.next);
      setLoad((previous) => ({
        items: [...(previous.items ?? []), ...page.items],
        next: page.nextCursor,
        unread: page.unread,
        error: null,
      }));
    } catch (error) {
      setLoad((previous) => ({
        ...previous,
        error: isNetworkFailure(error) ? 'offline' : 'failed',
      }));
    } finally {
      setBusy(false);
    }
  };
  const markOne = async (item: InboxItem) => {
    if (item.read) return;
    try {
      await markInboxRead(item.id);
      setLoad((previous) => ({
        ...previous,
        unread: Math.max(0, previous.unread - 1),
        items: previous.items?.map((i) => (i.id === item.id ? { ...i, read: true } : i)) ?? null,
      }));
    } catch {
      // Stays unread; the next refresh shows the server's state.
    }
  };
  const markAll = async () => {
    setBusy(true);
    try {
      await markInboxAllRead();
      setLoad((previous) => ({
        ...previous,
        unread: 0,
        items: previous.items?.map((i) => ({ ...i, read: true })) ?? null,
      }));
    } catch (error) {
      setLoad((previous) => ({
        ...previous,
        error: isNetworkFailure(error) ? 'offline' : 'failed',
      }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      title={t('Notifications')}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void refresh().finally(() => setRefreshing(false));
          }}
          tintColor={colors.primary}
          colors={[colors.primary]}
          accessibilityLabel={t('Pull to refresh')}
        />
      }
    >
      <T style={{ color: colors.muted }}>
        {t('Updates on your trips. A notification never confirms cover or a payment.')}
      </T>
      {load.error ? (
        <Notice tone="error">
          {load.error === 'offline'
            ? t('Cannot reach the eTravel server. Check your connection and try again.')
            : t('Notifications could not be loaded. Try again.')}
        </Notice>
      ) : null}
      {load.items === null && !load.error ? <Loading label={t('Loading…')} /> : null}
      {load.items && load.items.length === 0 ? (
        <Card>
          <T>{t('No notifications yet.')}</T>
        </Card>
      ) : null}
      {load.unread > 0 ? (
        <Button
          variant="secondary"
          label={t('Mark all as read')}
          busy={busy}
          onPress={() => void markAll()}
        />
      ) : null}
      {load.items?.map((item) => {
        const title = t(notificationTitle(item.titleKey));
        const when = formatDateTime(item.createdAt, lang);
        return (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={`${item.read ? '' : `${t('Unread')}. `}${title}${item.reference ? `, ${item.reference}` : ''}, ${when}`}
            accessibilityHint={item.read ? undefined : t('Marks it as read')}
            onPress={() => void markOne(item)}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          >
            <View style={[styles.dot, item.read && styles.dotRead]} />
            <View style={styles.body}>
              <T bold={!item.read}>{title}</T>
              <T style={styles.meta}>
                {item.reference ? `${item.reference} · ` : ''}
                {when}
              </T>
            </View>
          </Pressable>
        );
      })}
      {load.next ? (
        <Button variant="link" label={t('Show older')} busy={busy} onPress={() => void more()} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: space.sm,
    alignItems: 'flex-start',
    minHeight: 44,
    padding: space.md,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  pressed: { opacity: 0.8 },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 7, backgroundColor: colors.primary },
  dotRead: { backgroundColor: 'transparent' },
  body: { flex: 1, gap: 2 },
  meta: { color: colors.muted, fontSize: 14, lineHeight: 20 },
});
