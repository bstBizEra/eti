// Phone notifications (ADR-096). Off until the traveller turns them on in Profile: the app then
// asks the system for permission, gets an Expo push token and registers it with the API for
// the signed-in account (POST /notifications/devices). Turning them off, or signing out,
// removes the device on the server and forgets the token here.
//
// A token needs an EAS project id (EXPO_PUBLIC_EAS_PROJECT_ID, app.config.ts). None is linked
// until the store accounts exist (owner decision PENDING), so until then the switch reports
// "not available on this build". Pushes carry only "there is an update on <reference>": the
// detail is read in the in-app inbox.
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { request } from './api';

export type PushState = 'on' | 'off' | 'denied' | 'unavailable';

/** What the app needs from the phone. Swappable so tests run without native modules. */
export interface PushPlatform {
  os: string;
  projectId(): string | null;
  requestPermission(): Promise<boolean>;
  token(projectId: string): Promise<string>;
}
/** Where the registered token is kept, so it can be removed later. */
export interface PushTokenStore {
  get(): Promise<string | null>;
  set(token: string): Promise<void>;
  clear(): Promise<void>;
}

const key = 'etravel.push.v1';
const options: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
export const securePushStore: PushTokenStore = {
  get: () => SecureStore.getItemAsync(key, options),
  set: (token) => SecureStore.setItemAsync(key, token, options),
  clear: () => SecureStore.deleteItemAsync(key, options),
};

export const nativePushPlatform: PushPlatform = {
  os: Platform.OS,
  projectId() {
    const extra = (Constants.expoConfig?.extra ?? {}) as { eas?: { projectId?: unknown } };
    const id = extra.eas?.projectId;
    return typeof id === 'string' && id.length > 0 ? id : null;
  },
  async requestPermission() {
    if (Platform.OS === 'android')
      await Notifications.setNotificationChannelAsync('default', {
        name: 'eTravel',
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    if (!current.canAskAgain) return false;
    return (await Notifications.requestPermissionsAsync()).granted;
  },
  async token(projectId) {
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  },
};

/** Turns phone notifications on for the signed-in account. */
export async function enablePush(
  platform: PushPlatform = nativePushPlatform,
  store: PushTokenStore = securePushStore,
): Promise<PushState> {
  if (platform.os !== 'ios' && platform.os !== 'android') return 'unavailable';
  const projectId = platform.projectId();
  if (!projectId) return 'unavailable';
  if (!(await platform.requestPermission())) return 'denied';
  const token = await platform.token(projectId);
  await request('/notifications/devices', {
    method: 'POST',
    body: { token, platform: platform.os },
  });
  await store.set(token);
  return 'on';
}

/**
 * Turns them off: removes the device on the server (best effort: offline or signed out, the
 * server forgets it when the provider reports it gone) and forgets the token here.
 */
export async function disablePush(store: PushTokenStore = securePushStore): Promise<PushState> {
  const token = await store.get().catch(() => null);
  if (token)
    try {
      await request('/notifications/devices/remove', { method: 'POST', body: { token } });
    } catch {
      // The local token is forgotten below either way.
    }
  await store.clear().catch(() => undefined);
  return 'off';
}

/** On when this phone registered a token for the account, else off. */
export async function pushState(store: PushTokenStore = securePushStore): Promise<PushState> {
  return (await store.get().catch(() => null)) ? 'on' : 'off';
}
