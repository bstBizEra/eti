// Small shared building blocks for the traveller screens.
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View, type TextProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from './i18n';
import { colors, space } from './theme';

/** Text in the current language's font (Noto Sans Lao when Lao is selected). */
export function T({ bold, style, ...props }: TextProps & { bold?: boolean }) {
  const { font, fontBold } = useI18n();
  const family = bold ? fontBold : font;
  return (
    <Text
      {...props}
      style={[styles.text, family ? { fontFamily: family } : bold && styles.bold, style]}
    />
  );
}

/** The demonstration strip every screen shows (ADR-011: synthetic runtime only). */
export function DemoStrip() {
  const { t } = useI18n();
  return (
    <View style={styles.demoStrip} accessibilityRole="text">
      <T style={styles.demoStripText}>{t('Demonstration · no coverage')}</T>
    </View>
  );
}

export function Screen({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <DemoStrip />
      <ScrollView contentContainerStyle={styles.content}>
        <T bold style={styles.title} accessibilityRole="header">
          {title}
        </T>
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

const styles = StyleSheet.create({
  text: { color: colors.ink, fontSize: 16, lineHeight: 24 },
  bold: { fontWeight: '700' },
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space.lg, gap: space.md },
  title: { fontSize: 24, lineHeight: 32, color: colors.deepTeal },
  demoStrip: {
    backgroundColor: colors.demoStripBackground,
    borderBottomColor: colors.demoStripBorder,
    borderBottomWidth: 1,
    paddingVertical: space.xs,
    paddingHorizontal: space.lg,
  },
  demoStripText: { color: colors.demoStripColor, fontSize: 13, lineHeight: 20 },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 12,
    padding: space.lg,
    gap: space.sm,
  },
});
