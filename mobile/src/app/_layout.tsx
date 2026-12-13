// Per-weight imports so only the two weights used are bundled (not all nine).
import { NotoSansLao_400Regular } from '@expo-google-fonts/noto-sans-lao/400Regular';
import { NotoSansLao_700Bold } from '@expo-google-fonts/noto-sans-lao/700Bold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '../auth';
import { I18nProvider, useI18n } from '../i18n';
import { colors } from '../theme';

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
          <Routes />
        </AuthProvider>
      </I18nProvider>
    </SafeAreaProvider>
  );
}
