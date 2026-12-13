import { useEffect, useRef, useState, type FormEvent } from 'react';
import { KeyRound, Link2, ShieldCheck } from 'lucide-react';
import { api, ApiError, type Me } from './lib';
import { Field } from './components';
import { getLang, t } from './i18n';

/**
 * Linked sign-in methods in Account (ADR-055). A traveller sees their own methods, connects
 * another provider through the traveller broker, adds the phone or email code, and removes a
 * method. Adding and removing need a sign-in under five minutes old; the last method cannot be
 * removed. Shows nothing for staff, partner and development accounts (403 NOT_TRAVELLER).
 */
type Provider = 'google' | 'microsoft' | 'facebook' | 'line' | 'wechat';
type Method = {
  id: string;
  provider: Provider | 'otp';
  channel?: 'email' | 'sms';
  linkedAt: string;
  lastUsedAt: string | null;
};
type Methods = { methods: Method[]; providers: string[]; otp: boolean; fresh: boolean };
type LinkResult = 'linked' | 'unchanged' | 'collision' | 'refused' | 'failed';

const providerName: Record<Provider, string> = {
  google: 'Google',
  microsoft: 'Microsoft',
  facebook: 'Facebook',
  line: 'LINE',
  wechat: 'WeChat',
};
// Full sentences as keys so each has its own (draft) Lao wording.
const connectLabel: Record<Provider, string> = {
  google: 'Connect Google',
  microsoft: 'Connect Microsoft',
  facebook: 'Connect Facebook',
  line: 'Connect LINE',
  wechat: 'Connect WeChat',
};
const known = (value: string): value is Provider => value in providerName;
const methodName = (m: Method) =>
  m.provider === 'otp'
    ? m.channel === 'email'
      ? t('Email code')
      : m.channel === 'sms'
        ? t('Phone (SMS) code')
        : t('Phone or email code')
    : providerName[m.provider];
const resultText: Record<LinkResult, string> = {
  linked: 'Sign-in method connected. You can now sign in with it.',
  unchanged: 'That sign-in method was already connected to this account.',
  collision:
    'That account already signs in to another eTravel account, so it was not connected. Contact support to merge or move it.',
  refused:
    'The provider returned a different account than the one you chose, so nothing was connected. Try again.',
  failed: 'The sign-in method could not be connected. Try again.',
};
const resultCookie =
  /(?:^|;\s*)etravel_link_result=(linked|unchanged|collision|refused|failed)(?:;|$)/;

/** Reads and clears the one-use result of a link round trip (set by the callback). */
function takeLinkResult(): LinkResult | null {
  const match = resultCookie.exec(document.cookie);
  if (!match) return null;
  document.cookie = 'etravel_link_result=; Max-Age=0; Path=/; SameSite=Lax';
  return match[1] as LinkResult;
}
const date = (value: string) =>
  new Date(value).toLocaleDateString('en-GB', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

export default function SignInMethods({ me }: { me: Me }) {
  const [data, setData] = useState<Methods | null>(null),
    [state, setState] = useState<'loading' | 'ready' | 'hidden' | 'error'>('loading'),
    [retry, setRetry] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [notice, setNotice] = useState<{ text: string; collision?: boolean } | null>(null),
    [adding, setAdding] = useState(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const result = takeLinkResult();
    if (result) setNotice({ text: resultText[result], collision: result === 'collision' });
  }, []);
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);
  useEffect(() => {
    const abort = new AbortController();
    api<Methods>('/account/sign-in-methods', me, 'GET', undefined, abort.signal)
      .then((body) => {
        setData(body);
        setState('ready');
      })
      .catch((e) => {
        if (abort.signal.aborted) return;
        setState(e instanceof ApiError && e.status === 403 ? 'hidden' : 'error');
      });
    return () => abort.abort();
  }, [me, retry]);
  if (state === 'hidden') return null;
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'REAUTH_REQUIRED')
        setData((current) => (current ? { ...current, fresh: false } : current));
      setError(
        e instanceof ApiError ? t(e.message) : t('The request could not be completed. Retry.'),
      );
    } finally {
      setBusy(false);
    }
  }
  const connect = (provider: Provider) =>
    run(async () => {
      const { authorizeUrl } = await api<{ authorizeUrl: string }>(
        '/account/sign-in-methods/link',
        me,
        'POST',
        { provider },
      );
      location.assign(authorizeUrl);
    });
  const remove = (method: Method) =>
    run(async () => {
      await api(`/account/sign-in-methods/${method.id}`, me, 'DELETE');
      setNotice({ text: 'Sign-in method removed.' });
      setRetry((n) => n + 1);
    });
  const signInAgain = () =>
    run(async () => {
      await api('/auth/session', me, 'DELETE');
      location.assign('/');
    });
  const single = (data?.methods.length ?? 0) <= 1;
  const connectable = (data?.providers ?? []).filter(known);
  return (
    <section className="panel sign-in-methods" aria-labelledby="sign-in-methods-title">
      <h2 id="sign-in-methods-title">
        <ShieldCheck size={20} aria-hidden="true" /> {t('Sign-in methods')}
      </h2>
      <p>{t('Ways you can sign in to this account. Keep at least one.')}</p>
      {notice && (
        <div className="notice" role="status" tabIndex={-1} ref={noticeRef}>
          <span>{t(notice.text)}</span>
          {notice.collision && <a href="#help">{t('Help and support')}</a>}
        </div>
      )}
      {error && (
        <p className="error-copy" role="alert">
          {error}
        </p>
      )}
      {state === 'loading' && <p role="status">{t('Loading sign-in methods…')}</p>}
      {state === 'error' && (
        <div role="alert">
          <p>{t('Sign-in methods could not load. Try again.')}</p>
          <button className="button secondary" onClick={() => setRetry((n) => n + 1)}>
            {t('Retry')}
          </button>
        </div>
      )}
      {state === 'ready' && data && (
        <>
          <ul className="method-list">
            {data.methods.map((method) => (
              <li key={method.id}>
                <span className="method-name">
                  {method.provider === 'otp' ? (
                    <KeyRound size={18} aria-hidden="true" />
                  ) : (
                    <Link2 size={18} aria-hidden="true" />
                  )}
                  <strong>{methodName(method)}</strong>
                </span>
                <span className="method-dates">
                  {t('Connected')} {date(method.linkedAt)}
                  {method.lastUsedAt && (
                    <>
                      {' · '}
                      {t('Last used')} {date(method.lastUsedAt)}
                    </>
                  )}
                </span>
                {data.fresh && !single && (
                  <button
                    className="button secondary"
                    disabled={busy}
                    aria-label={t('Remove {method}').replace('{method}', methodName(method))}
                    onClick={() => void remove(method)}
                  >
                    {t('Remove')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {single && (
            <p className="fineprint">
              {t('Your only sign-in method cannot be removed. Add another one first.')}
            </p>
          )}
          {!data.fresh ? (
            <div className="notice" role="note">
              <span>
                {t(
                  'For your security, sign in again before you add or remove a sign-in method. This works for 5 minutes after you sign in.',
                )}
              </span>
              <button
                className="button secondary"
                disabled={busy}
                onClick={() => void signInAgain()}
              >
                {t('Sign out and sign in again')}
              </button>
            </div>
          ) : (
            (connectable.length > 0 || data.otp) && (
              <div className="method-add">
                <h3>{t('Add a sign-in method')}</h3>
                <p className="fineprint">
                  {t(
                    'Only add accounts that you control. We never use your email address to find or join accounts.',
                  )}
                </p>
                {connectable.length > 0 && (
                  <ul className="method-connect">
                    {connectable.map((provider) => (
                      <li key={provider}>
                        <button
                          className="button secondary full"
                          disabled={busy}
                          onClick={() => void connect(provider)}
                        >
                          {t(connectLabel[provider])}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {data.otp &&
                  (adding ? (
                    <AddCode
                      me={me}
                      onDone={(text) => {
                        setAdding(false);
                        setNotice({ text });
                        setRetry((n) => n + 1);
                      }}
                      onReauth={() => {
                        setAdding(false);
                        setData((current) => (current ? { ...current, fresh: false } : current));
                      }}
                    />
                  ) : (
                    <button
                      className="button secondary full"
                      disabled={busy}
                      onClick={() => setAdding(true)}
                    >
                      {t('Add a phone or email code')}
                    </button>
                  ))}
              </div>
            )
          )}
        </>
      )}
    </section>
  );
}

/** Phone or email code as a recovery method: same code as sign-in, then attached here. */
function AddCode({
  me,
  onDone,
  onReauth,
}: {
  me: Me;
  onDone: (notice: string) => void;
  onReauth: () => void;
}) {
  const [channel, setChannel] = useState<'email' | 'sms'>('email'),
    [destination, setDestination] = useState(''),
    [code, setCode] = useState(''),
    [sent, setSent] = useState<{ development?: { code: string } } | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null);
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'REAUTH_REQUIRED') return onReauth();
      setError(e instanceof ApiError ? t(e.message) : t('That did not work. Try again.'));
    } finally {
      setBusy(false);
    }
  }
  const send = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      setSent(
        await api('/auth/otp/start', null, 'POST', {
          channel,
          destination,
          lang: getLang(),
        }),
      );
      setCode('');
    });
  };
  const confirm = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const { status } = await api<{ status: string }>('/account/sign-in-methods/otp', me, 'POST', {
        channel,
        destination,
        code,
      });
      onDone(
        status === 'UNCHANGED'
          ? 'That sign-in method was already connected to this account.'
          : 'Phone or email code added. You can now sign in with it.',
      );
    });
  };
  return (
    <div className="method-code">
      {error && (
        <p className="error-copy" role="alert">
          {error}
        </p>
      )}
      {!sent ? (
        <form onSubmit={send}>
          <fieldset className="otp-channel">
            <legend>{t('Send the code by')}</legend>
            {(['email', 'sms'] as const).map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name="link-otp-channel"
                  value={value}
                  checked={channel === value}
                  onChange={() => {
                    setChannel(value);
                    setDestination('');
                  }}
                />
                {value === 'email' ? t('Email') : t('Phone (SMS)')}
              </label>
            ))}
          </fieldset>
          <Field label={channel === 'email' ? t('Email address') : t('Phone number')}>
            <input
              type={channel === 'email' ? 'email' : 'tel'}
              autoComplete={channel === 'email' ? 'email' : 'tel'}
              required
              maxLength={channel === 'email' ? 254 : 40}
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
            />
          </Field>
          <button className="button primary full" disabled={busy}>
            {t('Send code')}
          </button>
        </form>
      ) : (
        <form onSubmit={confirm}>
          <p role="status">
            {t(
              'If this can receive messages, a 6-digit code is on its way. It works for 10 minutes.',
            )}
          </p>
          {sent.development && (
            <p className="notice otp-dev">
              <strong>{t('Development code (synthetic, not sent)')}</strong>
              <code data-testid="otp-dev-code">{sent.development.code}</code>
            </p>
          )}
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
          <button className="button primary full" disabled={busy || code.length !== 6}>
            {t('Add code')}
          </button>
        </form>
      )}
    </div>
  );
}
