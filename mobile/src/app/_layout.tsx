// Per-weight imports so only the two weights used are bundled (not all nine).
import { NotoSansLao_400Regular } from '@expo-google-fonts/noto-sans-lao/400Regular';
import { NotoSansLao_700Bold } from '@expo-google-fonts/noto-sans-lao/700Bold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { I18nProvider } from '../i18n';

export default function RootLayout() {
  // Bundled font files: Lao renders offline, with no network fetch.
  const [fontsLoaded, fontError] = useFonts({ NotoSansLao_400Regular, NotoSansLao_700Bold });
  // Without the font, English still works and Lao falls back to the platform font.
  if (!fontsLoaded && !fontError) return null;
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={{ headerShown: false }} />
      </I18nProvider>
    </SafeAreaProvider>
  );
}
