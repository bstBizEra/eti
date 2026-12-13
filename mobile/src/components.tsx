// Small shared building blocks for the traveller screens.
import type { ReactElement, ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type RefreshControlProps,
  type TextInputProps,
  type TextProps,
} from 'react-native';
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

export function Screen({
  title,
  children,
  refreshControl,
}: {
  title: string;
  children?: ReactNode;
  /** Pull to refresh (a RefreshControl), where the screen loads from the API. */
  refreshControl?: ReactElement<RefreshControlProps>;
}) {
  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <DemoStrip />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={refreshControl}
        keyboardShouldPersistTaps="handled"
      >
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

/** A full-width button, at least 44 pt tall, labelled for screen readers. */
export function Button({
  label,
  onPress,
  disabled,
  busy,
  variant = 'primary',
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  variant?: 'primary' | 'secondary' | 'link';
  accessibilityHint?: string;
}) {
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        variant === 'primary' && styles.buttonPrimary,
        variant === 'secondary' && styles.buttonSecondary,
        variant === 'link' && styles.buttonLink,
        off && styles.buttonDisabled,
        pressed && !off && styles.buttonPressed,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={variant === 'primary' ? colors.surface : colors.primary} />
      ) : (
        <T
          bold
          style={{
            color: variant === 'primary' ? colors.surface : colors.primary,
            textAlign: 'center',
          }}
        >
          {label}
        </T>
      )}
    </Pressable>
  );
}

/** A labelled text input (the label is also its accessibility label). */
export function Field({
  label,
  hint,
  error,
  ...input
}: TextInputProps & { label: string; hint?: string; error?: string }) {
  const { font } = useI18n();
  return (
    <View style={styles.field}>
      <T bold>{label}</T>
      {hint ? <T style={styles.hint}>{hint}</T> : null}
      <TextInput
        {...input}
        accessibilityLabel={label}
        accessibilityHint={[error, hint].filter(Boolean).join('. ') || undefined}
        placeholderTextColor={colors.muted}
        style={[styles.input, font ? { fontFamily: font } : null, error ? styles.inputError : null]}
      />
      {error ? (
        <T style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </T>
      ) : null}
    </View>
  );
}

/** A plain notice box; `tone="error"` is announced as an alert. */
export function Notice({
  title,
  children,
  tone = 'info',
}: {
  title?: string;
  children?: ReactNode;
  tone?: 'info' | 'error';
}) {
  return (
    <View
      style={[styles.notice, tone === 'error' && styles.noticeError]}
      accessibilityRole={tone === 'error' ? 'alert' : 'text'}
      accessibilityLiveRegion={tone === 'error' ? 'assertive' : 'polite'}
    >
      {title ? (
        <T bold style={{ color: tone === 'error' ? colors.danger : colors.noticeColor }}>
          {title}
        </T>
      ) : null}
      {typeof children === 'string' ? (
        <T style={{ color: tone === 'error' ? colors.danger : colors.noticeColor }}>{children}</T>
      ) : (
        children
      )}
    </View>
  );
}

/** Loading state with a spinner and a spoken label. */
export function Loading({ label }: { label: string }) {
  return (
    <View
      style={styles.loading}
      accessible
      accessibilityLabel={label}
      accessibilityRole="progressbar"
    >
      <ActivityIndicator color={colors.primary} />
      <T style={{ color: colors.muted }}>{label}</T>
    </View>
  );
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
  button: {
    minHeight: 48,
    borderRadius: 8,
    paddingHorizontal: space.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPrimary: { backgroundColor: colors.primary },
  buttonSecondary: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.primary },
  buttonLink: { minHeight: 44, backgroundColor: 'transparent' },
  buttonDisabled: { opacity: 0.55 },
  buttonPressed: { opacity: 0.8 },
  field: { gap: space.xs },
  hint: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.badgeDemoOutline,
    borderRadius: 8,
    paddingHorizontal: space.md,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.surface,
  },
  inputError: { borderColor: colors.danger, borderWidth: 2 },
  error: { color: colors.danger, fontSize: 14, lineHeight: 20 },
  notice: {
    backgroundColor: colors.noticeBackground,
    borderColor: colors.noticeBorder,
    borderWidth: 1,
    borderRadius: 8,
    padding: space.md,
    gap: space.xs,
  },
  noticeError: { backgroundColor: colors.dangerBackground, borderColor: colors.danger },
  loading: { flexDirection: 'row', gap: space.sm, alignItems: 'center', padding: space.md },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 12,
    padding: space.lg,
    gap: space.sm,
  },
});
