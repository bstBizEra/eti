import { useEffect, useRef, useState, type FormEvent } from 'react';
import { KeyRound } from 'lucide-react';
import { api, ApiError } from './lib';
import { Field } from './components';
import { getLang, t } from './i18n';
import { defaultDialCode, dialCodes, phoneToE164 } from '../shared/phone';

type Channel = 'email' | 'sms';
type Started = {
  status: 'CODE_SENT';
  expiresInSeconds: number;
  development?: { code: string; synthetic: true; note: string };
};

/**
 * Traveller one-time-code sign-in (ADR-025). The same two steps sign in an existing
 * traveller, recover an account, or create one the first time; the server answers the same
 * way whether or not an account exists. Delivery is development-only until ADR-016.
 */
export function OtpSignIn({
  onSignedIn,
  channels = ['email', 'sms'],
  defaultChannel,
  phoneCountryCode = defaultDialCode,
}: {
  onSignedIn: () => Promise<void>;
  /** Channels the server can deliver to now; the choice shows only when there are two. */
  channels?: Channel[];
  /** Channel selected first and the phone dial code, from Admin Settings (M5, ADR-101). */
  defaultChannel?: Channel;
  phoneCountryCode?: string;
}) {
  const preferred =
    defaultChannel && channels.includes(defaultChannel) ? defaultChannel : channels[0];
  const [channel, setChannel] = useState<Channel>(preferred ?? 'email'),
    [dialCode, setDialCode] = useState(phoneCountryCode),
    [destination, setDestination] = useState(''),
    [code, setCode] = useState(''),
    [started, setStarted] = useState<Started | null>(null),
    [busy, setBusy] = useState(false),
    [deadline, setDeadline] = useState(0),
    [now, setNow] = useState(() => Date.now()),
    [error, setError] = useState<string | null>(null);
  // The Settings defaults arrive after the first paint; follow them until the person chooses.
  const chosen = useRef({ channel: false, dialCode: false });
  useEffect(() => {
    if (!chosen.current.channel && preferred) setChannel(preferred);
  }, [preferred]);
  useEffect(() => {
    if (!chosen.current.dialCode) setDialCode(phoneCountryCode);
  }, [phoneCountryCode]);
  /** What is sent: a phone number as E.164 with the chosen dial code (020 → +85620…). */
  const target = channel === 'sms' ? phoneToE164(destination, dialCode) : destination;
  // Countdown to the code's expiry; ticks only while a code is out.
  useEffect(() => {
    if (!started) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [started]);
  const left = Math.max(0, Math.ceil((deadline - now) / 1000));
  const expired = !!started && left === 0;
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      const fields = e instanceof ApiError ? e.fields : [];
      setError(
        fields.some((f) => f.path === 'destination')
          ? channel === 'email'
            ? t('Enter a valid email address.')
            : t('Check the phone number and the country code.')
          : e instanceof ApiError
            ? t(e.message)
            : t('That did not work. Try again.'),
      );
    } finally {
      setBusy(false);
    }
  }
  const send = (event?: FormEvent) => {
    event?.preventDefault();
    void run(async () => {
      const answer = await api<Started>('/auth/otp/start', null, 'POST', {
        channel,
        destination: target,
        lang: getLang(),
      });
      setDeadline(Date.now() + answer.expiresInSeconds * 1000);
      setNow(Date.now());
      setStarted(answer);
      setCode('');
    });
  };
  const verify = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api('/auth/otp/verify', null, 'POST', { channel, destination: target, code });
      await onSignedIn();
    });
  };
  return (
    <section
      className={started ? 'otp-sign-in otp-code-step' : 'otp-sign-in'}
      aria-labelledby="otp-title"
    >
      <h3 id="otp-title">
        <KeyRound size={18} aria-hidden="true" /> {t('Sign in with a one-time code')}
      </h3>
      {error && (
        <p className="error-copy" role="alert">
          {error}
        </p>
      )}
      {!started ? (
        <form onSubmit={send}>
          {channels.length > 1 && (
            <fieldset className="otp-channel">
              <legend>{t('Send the code by')}</legend>
              {(['email', 'sms'] as const).map((value) => (
                <label key={value}>
                  <input
                    type="radio"
                    name="otp-channel"
                    value={value}
                    checked={channel === value}
                    onChange={() => {
                      chosen.current.channel = true;
                      setChannel(value);
                      setDestination('');
                    }}
                  />
                  {value === 'email' ? t('Email') : t('Phone (SMS)')}
                </label>
              ))}
            </fieldset>
          )}
          <div className={channel === 'sms' ? 'register-row with-code' : 'register-row'}>
            {channel === 'sms' && (
              <Field label={t('Country code')}>
                <select
                  value={dialCode}
                  onChange={(e) => {
                    chosen.current.dialCode = true;
                    setDialCode(e.target.value);
                  }}
                >
                  {[
                    ...(dialCodes.some((d) => d.code === dialCode)
                      ? []
                      : [{ code: dialCode, country: '' }]),
                    ...dialCodes,
                  ].map((d) => (
                    <option key={d.code} value={d.code}>
                      {d.code}
                      {d.country ? ` ${t(d.country)}` : ''}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field
              label={channel === 'email' ? t('Email address') : t('Phone number')}
              hint={
                channel === 'sms'
                  ? t('Type the number as you dial it, for example 020 5555 1234.')
                  : undefined
              }
            >
              <input
                type={channel === 'email' ? 'email' : 'tel'}
                autoComplete={channel === 'email' ? 'email' : 'tel'}
                inputMode={channel === 'email' ? 'email' : 'tel'}
                required
                maxLength={channel === 'email' ? 254 : 40}
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
              />
            </Field>
            <button className="button primary" disabled={busy}>
              {t('Send code')}
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={verify}>
          <p className="otp-sent" role="status">
            {t(
              'If this can receive messages, a 6-digit code is on its way. It works for 10 minutes.',
            )}
          </p>
          {expired ? (
            <p className="otp-timer expired" role="alert">
              {t('This code has expired. Send a new code.')}
            </p>
          ) : (
            <p className="otp-timer">
              {t('Code expires in')}{' '}
              <time dateTime={`PT${left}S`}>
                {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
              </time>{' '}
              {t('min')}
            </p>
          )}
          {started.development && (
            <p className="notice otp-dev">
              <strong>{t('Development code (synthetic, not sent)')}</strong>
              <code data-testid="otp-dev-code">{started.development.code}</code>
            </p>
          )}
          <div className="register-row">
            <Field label={t('6-digit code')}>
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                required
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
            </Field>
            <button className="button primary" disabled={busy || expired || code.length !== 6}>
              {t('Sign in')}
            </button>
          </div>
          <div className="otp-actions">
            <button type="button" className="text-link" disabled={busy} onClick={() => send()}>
              {t('Send a new code')}
            </button>
            <button
              type="button"
              className="text-link"
              disabled={busy}
              onClick={() => {
                setStarted(null);
                setError(null);
              }}
            >
              {t('Use a different email or phone')}
            </button>
          </div>
        </form>
      )}
      {!started && (
        <p className="fineprint">
          {t(
            'New here? The same code creates your traveller account. Use it again to recover access.',
          )}
        </p>
      )}
    </section>
  );
}

/**
 * The registration form before one-time-code sign-in is turned on (`traveller.signin`,
 * ADR-025): the same fields, inactive, so travellers see where accounts will be created.
 */
export function RegistrationInactive() {
  return (
    <section className="otp-sign-in" aria-labelledby="register-title">
      <h3 id="register-title">
        <KeyRound size={18} aria-hidden="true" /> {t('Create a traveller account')}
      </h3>
      <p className="fineprint" id="register-inactive-note">
        {t('Traveller sign-up is not open yet. Please check again later.')}
      </p>
      <div className="register-row">
        <Field label={t('Email address')}>
          <input type="email" disabled aria-describedby="register-inactive-note" />
        </Field>
        <button className="button primary" disabled aria-describedby="register-inactive-note">
          {t('Send code')}
        </button>
      </div>
    </section>
  );
}
