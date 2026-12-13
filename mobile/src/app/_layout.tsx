// Per-weight imports so only the two weights used are bundled (not all nine).
import { NotoSansLao_400Regular } from '@expo-google-fonts/noto-sans-lao/400Regular';
import { NotoSansLao_700Bold } from '@expo-google-fonts/noto-sans-lao/700Bold';
import { useFonts } from 'expo-font';
import { Stack, useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '../auth';
import { I18nProvider, useI18n } from '../i18n';
import { colors } from '../theme';

// A push that arrives while the app is open shows as a banner (ADR-096); it carries only
// "there is an update on <reference>".
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

/** Tapping a phone notification opens the inbox, where the detail is read. */
function OpenInboxOnTap() {
  const router = useRouter();
  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener(() =>
      router.push('/inbox'),
    );
    return () => subscription.remove();
  }, [router]);
  return null;
}

function Routes() {
  const { t, fontBold } = useI18n();
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="sign-in" />
      <Stack.Screen name="saved-wallet" />
      <Stack.Screen
        name="hospitals"
        options={{
          headerShown: true,
          title: t('Hospitals'),
          headerBackTitle: t('Help & SOS'),
          headerTintColor: colors.primary,
          headerTitleStyle: fontBold ? { fontFamily: fontBold } : undefined,
        }}
      />
      <Stack.Screen
        name="sos"
        options={{
          headerShown: true,
          title: 'SOS',
          headerBackTitle: t('Help & SOS'),
          headerTintColor: colors.primary,
          headerTitleStyle: fontBold ? { fontFamily: fontBold } : undefined,
        }}
      />
      <Stack.Screen
        name="help-centre"
        options={{
          headerShown: true,
          title: t('Help'),
          headerBackTitle: t('Help & SOS'),
          headerTintColor: colors.primary,
          headerTitleStyle: fontBold ? { fontFamily: fontBold } : undefined,
        }}
      />
      <Stack.Screen
        name="buy"
        options={{
          headerShown: true,
          title: t('Insure a trip'),
          headerBackTitle: t('Trips'),
          headerTintColor: colors.primary,
          headerTitleStyle: fontBold ? { fontFamily: fontBold } : undefined,
        }}
      />
      <Stack.Screen
        name="inbox"
        options={{
          headerShown: true,
          title: t('Notifications'),
          headerBackTitle: t('Trips'),
          headerTintColor: colors.primary,
          headerTitleStyle: fontBold ? { fontFamily: fontBold } : undefined,
        }}
      />
      <Stack.Screen
        name="trip/[id]"
        options={{
          headerShown: true,
          title: t('Trip'),
          headerBackTitle: t('Trips'),
          headerTintColor: colors.primary,
          headerTitleStyle: fontBold ? { fontFamily: fontBold } : undefined,
        }}
      />
    </Stack>
  );
}

export default function RootLayout() {
  // Bundled font files: Lao renders offline, with no network fetch.
  const [fontsLoaded, fontError] = useFonts({ NotoSansLao_400Regular, NotoSansLao_700Bold });
  // Without the font, English still works and Lao falls back to the platform font.
  if (!fontsLoaded && !fontError) return null;
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <AuthProvider>
          <StatusBar style="dark" />
          <OpenInboxOnTap />
          <Routes />
        </AuthProvider>
      </I18nProvider>
    </SafeAreaProvider>
  );
}
