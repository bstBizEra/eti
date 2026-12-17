import { Redirect, router } from 'expo-router';
import { useEffect, useReducer, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { getJson, startSignIn, verifySignIn } from '../api';
import { PickerField } from '../pickers';
import { dialCodes } from '../../../shared/phone';
import { useAuth } from '../auth';
import { Button, Card, Field, Notice, Screen, T } from '../components';
import { useI18n, type Lang } from '../i18n';
import {
  canSend,
  canVerify,
  destinationOf,
  initialSignIn,
  signInError,
  signInReducer,
  type Channel,
} from '../signIn';
import { readWalletCache } from '../walletCache';
import { colors, fonts, space } from '../theme';

// One-time-code sign-in (ADR-080): the same two steps sign in, recover an account or create
// one the first time, and the server answers the same way whether or not an account exists.
// Code delivery is development-only until a real gateway is chosen (ADR-016 PENDING).
export default function SignInScreen() {
  const { t, lang, setLang } = useI18n();
  const { status } = useAuth();
  const [state, dispatch] = useReducer(signInReducer, initialSignIn);
  // A wallet saved before the session ended stays readable until each trip ends.
  const [saved, setSaved] = useState(0);
  useEffect(() => {
    let active = true;
    void readWalletCache().then((cache) => {
      if (active) setSaved(cache?.cards.length ?? 0);
    });
    return () => {
      active = false;
    };
  }, []);
  // Settings defaults (M5, ADR-101): channel selected first and the phone dial code.
  useEffect(() => {
    const abort = new AbortController();
    getJson<{ defaultChannel?: string; phoneCountryCode?: string }>('/auth/methods', {
      signal: abort.signal,
    })
      .then((methods) =>
        dispatch({
          type: 'defaults',
          channel:
            methods.defaultChannel === 'sms' || methods.defaultChannel === 'email'
              ? methods.defaultChannel
              : undefined,
          dialCode:
            typeof methods.phoneCountryCode === 'string' ? methods.phoneCountryCode : undefined,
        }),
      )
      .catch(() => {});
    return () => abort.abort();
  }, []);
  if (status === 'signedIn') return <Redirect href="/" />;

  const send = async () => {
    if (!canSend(state)) return;
    dispatch({ type: 'busy' });
    try {
      const started = await startSignIn(destinationOf(state));
      dispatch({ type: 'sent', developmentCode: started.development?.code ?? null });
    } catch (error) {
      dispatch({ type: 'failed', error: signInError(error, state.channel) });
    }
  };
  const verify = async () => {
    if (!canVerify(state)) return;
    dispatch({ type: 'busy' });
    try {
      await verifySignIn(destinationOf(state), state.code);
      // The session listener switches the gate to the tabs.
      dispatch({ type: 'signedIn' });
    } catch (error) {
      dispatch({ type: 'failed', error: signInError(error, state.channel) });
    }
  };

  const channels: { value: Channel; label: string }[] = [
    { value: 'email', label: t('Email') },
    { value: 'sms', label: t('Phone (SMS)') },
  ];
  const otherLang: Lang = lang === 'lo' ? 'en' : 'lo';

  return (
    <Screen title={t('Sign in with a one-time code')}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={otherLang === 'lo' ? 'ພາສາລາວ' : 'English'}
        onPress={() => setLang(otherLang)}
        style={styles.langButton}
      >
        <T bold style={[styles.langText, otherLang === 'lo' ? { fontFamily: fonts.lao } : null]}>
          {otherLang === 'lo' ? 'ພາສາລາວ' : 'English'}
        </T>
      </Pressable>
      {state.error ? <Notice tone="error">{t(state.error)}</Notice> : null}
      {state.step === 'destination' ? (
        <Card>
          <T bold>{t('Send the code by')}</T>
          <View style={styles.toggle} accessibilityRole="radiogroup">
            {channels.map((option) => {
              const selected = option.value === state.channel;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityLabel={option.label}
                  accessibilityState={{ checked: selected }}
                  onPress={() => dispatch({ type: 'channel', channel: option.value })}
                  style={[styles.option, selected && styles.optionSelected]}
                >
                  <T bold={selected} style={{ color: selected ? colors.surface : colors.ink }}>
                    {option.label}
                  </T>
                </Pressable>
              );
            })}
          </View>
          {state.channel === 'sms' ? (
            <PickerField
              label={t('Country code')}
              options={[
                ...(dialCodes.some((d) => d.code === state.dialCode)
                  ? []
                  : [{ code: state.dialCode, country: '' }]),
                ...dialCodes,
              ].map((d) => ({
                value: d.code,
                label: d.country ? `${d.code} ${t(d.country)}` : d.code,
              }))}
              value={state.dialCode}
              placeholder={t('Country code')}
              onChange={(value) => dispatch({ type: 'dialCode', value })}
            />
          ) : null}
          <Field
            label={state.channel === 'email' ? t('Email address') : t('Phone number')}
            hint={
              state.channel === 'sms'
                ? t('Type the number as you dial it, for example 020 5555 1234.')
                : undefined
            }
            value={state.destination}
            onChangeText={(value) => dispatch({ type: 'destination', value })}
            keyboardType={state.channel === 'email' ? 'email-address' : 'phone-pad'}
            autoComplete={state.channel === 'email' ? 'email' : 'tel'}
            textContentType={state.channel === 'email' ? 'emailAddress' : 'telephoneNumber'}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={state.channel === 'email' ? 254 : 40}
            returnKeyType="send"
            onSubmitEditing={() => void send()}
          />
          <Button
            label={t('Send code')}
            onPress={() => void send()}
            disabled={!canSend(state)}
            busy={state.busy}
          />
        </Card>
      ) : (
        <Card>
          <T accessibilityLiveRegion="polite">
            {t(
              'If this can receive messages, a 6-digit code is on its way. It works for 10 minutes.',
            )}
          </T>
          {state.developmentCode ? (
            <Notice title={t('Development code (synthetic, not sent)')}>
              <T bold selectable style={styles.devCode} testID="otp-dev-code">
                {state.developmentCode}
              </T>
              <T style={{ color: colors.noticeColor, fontSize: 14, lineHeight: 20 }}>
                {t(
                  'This server uses the local development sender: no message was sent. A real code gateway is not chosen yet (ADR-016).',
                )}
              </T>
            </Notice>
          ) : null}
          <Field
            label={t('6-digit code')}
            value={state.code}
            onChangeText={(value) => dispatch({ type: 'code', value })}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={6}
            returnKeyType="done"
            onSubmitEditing={() => void verify()}
          />
          <Button
            label={t('Sign in')}
            onPress={() => void verify()}
            disabled={!canVerify(state)}
            busy={state.busy}
          />
          <Button
            variant="link"
            label={t('Send a new code')}
            onPress={() => void send()}
            disabled={state.busy}
          />
          <Button
            variant="link"
            label={t('Use a different email or phone')}
            onPress={() => dispatch({ type: 'back' })}
            disabled={state.busy}
          />
        </Card>
      )}
      <T style={styles.fineprint}>
        {t(
          'New here? The same code creates your traveller account. Use it again to recover access.',
        )}
      </T>
      {saved > 0 ? (
        <Button
          label={t('Open saved ePolicies (offline)')}
          variant="secondary"
          accessibilityHint={t('Shows the copy saved on this phone without signing in.')}
          onPress={() => router.push('/saved-wallet')}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  langButton: {
    alignSelf: 'flex-end',
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: space.md,
    justifyContent: 'center',
  },
  langText: { color: colors.primary },
  toggle: { flexDirection: 'row', gap: space.sm },
  option: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  optionSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  devCode: { fontSize: 24, letterSpacing: 4, color: colors.deepTeal },
  fineprint: { color: colors.muted, fontSize: 14, lineHeight: 20 },
});
