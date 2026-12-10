import { Redirect, Tabs } from 'expo-router';
import { useAuth } from '../../auth';
import { useI18n } from '../../i18n';
import { colors } from '../../theme';

// Traveller tabs (ADR-079). Buy cover, claims and hospitals arrive as stack screens under
// Trips and Help in later milestones; officer and partner portals stay on the web.
// Signed-in only (ADR-080): without an unexpired token the app opens the sign-in screen.
export default function TabLayout() {
  const { t, font } = useI18n();
  const { status } = useAuth();
  if (status === 'loading') return null;
  if (status === 'signedOut') return <Redirect href="/sign-in" />;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.line },
        tabBarLabelStyle: font ? { fontFamily: font } : undefined,
      }}
    >
      <Tabs.Screen name="index" options={{ title: t('Trips') }} />
      <Tabs.Screen name="wallet" options={{ title: t('Wallet') }} />
      <Tabs.Screen name="help" options={{ title: t('Help & SOS') }} />
      <Tabs.Screen name="profile" options={{ title: t('Profile') }} />
    </Tabs>
  );
}
