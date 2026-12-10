// Expo app config for the eTravel traveller app (ADR-079, milestone M0 skeleton).
// PENDING owner choice: publisher, store accounts and the final bundle id / package name.
// `la.etravel.traveller.dev` is a development placeholder only; no EAS project is linked.
import type { ExpoConfig } from 'expo/config';

// API base URL, read at build/start time and exposed to the app as `extra.apiUrl`
// (see src/api.ts). Default: the local synthetic API from `npm run dev` at the repo root.
const apiUrl = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4180';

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
  },
  plugins: [
    'expo-router',
    'expo-status-bar',
    'expo-font',
    // Session token storage (ADR-080): no Face ID prompt; Android Auto Backup excludes the store.
    ['expo-secure-store', { faceIDPermission: false, configureAndroidBackup: true }],
  ],
  experiments: { typedRoutes: true },
  extra: {
    apiUrl,
    // Synthetic runtime only (ADR-011): nothing this build shows is real coverage.
    demonstration: true,
  },
};

export default config;
