// Expo app config for the eTravel traveller app (ADR-079, milestone M0 skeleton).
// PENDING owner choice: publisher, store accounts and the final bundle id / package name.
// `la.etravel.traveller.dev` is a development placeholder only; no EAS project is linked.
import type { ExpoConfig } from 'expo/config';

// API base URL, read at build/start time and exposed to the app as `extra.apiUrl`
// (see src/api.ts). Default: the local synthetic API from `npm run dev` at the repo root.
const apiUrl = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4180';
// Web app origin for the traveller QR verify link (`<webUrl>/#verify/<token>`), as the web
// wallet draws it. Default: the local web app from `npm run dev`.
const webUrl = process.env.EXPO_PUBLIC_WEB_URL ?? 'http://localhost:5180';
// EAS project id for Expo push tokens (ADR-096). Unset until the store accounts and an EAS
// project exist (PENDING); without it the Profile switch says notifications are unavailable.
const easProjectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim();

const config: ExpoConfig = {
  name: 'eTravel (dev)',
  slug: 'etravel-traveller',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  scheme: 'etravel-dev',
  userInterfaceStyle: 'light',
  ios: {
    supportsTablet: false,
    bundleIdentifier: 'la.etravel.traveller.dev',
  },
  android: {
    package: 'la.etravel.traveller.dev',
    adaptiveIcon: {
      backgroundColor: '#073e3b',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    // No Android Auto Backup (M2): the app keeps nothing worth restoring, and the offline
    // wallet (names, QR tokens) must not leave the phone in a Google Drive backup.
    allowBackup: false,
  },
  plugins: [
    'expo-router',
    'expo-status-bar',
    'expo-font',
    // Session token storage (ADR-080): no Face ID prompt; Android Auto Backup excludes the store.
    ['expo-secure-store', { faceIDPermission: false, configureAndroidBackup: true }],
    // Phone notifications (ADR-096): permission is asked only when the traveller turns them on.
    'expo-notifications',
    // SOS location share (ADR-030, as on the web): asked only when the traveller holds or
    // confirms "Share my location by SMS"; one foreground read, never in the background.
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'Your location is read once, only when you ask SOS to write a text message with it. eTravel does not receive it.',
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
      },
    ],
  ],
  experiments: { typedRoutes: true },
  extra: {
    apiUrl,
    webUrl,
    // Synthetic runtime only (ADR-011): nothing this build shows is real coverage.
    demonstration: true,
    ...(easProjectId ? { eas: { projectId: easProjectId } } : {}),
  },
};

export default config;
