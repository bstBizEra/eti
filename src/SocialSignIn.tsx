import { useEffect, useState } from 'react';
import { api, ApiError } from './lib';
import { t } from './i18n';

/**
 * Traveller sign-in through the traveller broker (ADR-054). The welcome screen shows one
 * button per provider whose `traveller.signin.<provider>` default is on (server-filtered);
 * a first sign-in comes back to the consent screen below before any account exists.
 */
export type SocialProvider = 'google' | 'microsoft' | 'facebook' | 'line' | 'wechat';
const providerName: Record<SocialProvider, string> = {
  google: 'Google',
  microsoft: 'Microsoft',
  facebook: 'Facebook',
  line: 'LINE',
  wechat: 'WeChat',
};
// Full sentences as keys so each one has its own (draft) Lao wording.
const continueWith: Record<SocialProvider, string> = {
  google: 'Continue with Google',
  microsoft: 'Continue with Microsoft',
  facebook: 'Continue with Facebook',
  line: 'Continue with LINE',
  wechat: 'Continue with WeChat',
};
// One-letter marks in each provider's colour; the full name stays in the label and tooltip.
const mark: Record<SocialProvider, string> = {
  google: 'G',
  microsoft: 'M',
  facebook: 'f',
  line: 'L',
  wechat: 'W',
};
const known = (value: string): value is SocialProvider => value in providerName;

// Shown on the welcome screen even before an administrator sets them up in Settings
// (ADR-061); until then each is an inactive button that says so.
const planned: SocialProvider[] = ['google', 'facebook', 'line', 'wechat'];

export function SocialProviders({ providers }: { providers: string[] }) {
  const enabled = providers.filter(known);
  const shown = [...enabled, ...planned.filter((p) => !enabled.includes(p))];
  return (
    <nav className="social-sign-in" aria-label={t('Sign in with a social account')}>
      <ul>
        {shown.map((provider) => (
          <li key={provider}>
            {enabled.includes(provider) ? (
              <a
                className="button secondary social-icon"
                title={providerName[provider]}
                href={`/api/v1/auth/traveller/login?provider=${provider}`}
                aria-label={t(continueWith[provider])}
              >
                <span className={`social-mark social-${provider}`} aria-hidden="true">
                  {mark[provider]}
                </span>
              </a>
            ) : (
              <button
                type="button"
                className="button secondary social-icon social-inactive"
                title={providerName[provider]}
                disabled
                aria-describedby="social-inactive-note"
                aria-label={t(continueWith[provider])}
              >
                <span className={`social-mark social-${provider}`} aria-hidden="true">
                  {mark[provider]}
                </span>
              </button>
            )}
          </li>
        ))}
      </ul>
      {shown.length > enabled.length && (
        <p id="social-inactive-note" className="fineprint">
          {t('Greyed-out options open once an administrator sets them up in Settings.')}
        </p>
      )}
    </nav>
  );
}

type Pending = { provider: string; name: string; expiresAt: string };

/** Consent before account creation: accept creates the account, decline stores nothing. */
export function TravellerConsent({
  onSignedIn,
  onLeave,
}: {
  onSignedIn: () => Promise<void>;
  onLeave: () => void;
}) {
  const [pending, setPending] = useState<Pending | null>(null),
    [state, setState] = useState<'loading' | 'ready' | 'expired' | 'declined'>('loading'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    api<Pending>('/auth/traveller/consent', null, 'GET', undefined, abort.signal)
      .then((details) => {
        setPending(details);
        setState('ready');
      })
      .catch((e) => {
        // An aborted request (unmount, or the development double effect) is not a failure.
        if (abort.signal.aborted) return;
        setState('expired');
        if (!(e instanceof ApiError)) setError(t('The request could not be completed. Retry.'));
      });
    return () => abort.abort();
  }, []);
  async function decide(decision: 'accept' | 'decline') {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api('/auth/traveller/consent', null, 'POST', { decision });
      if (decision === 'accept') await onSignedIn();
      else setState('declined');
    } catch (e) {
      if (e instanceof ApiError && e.status === 410) setState('expired');
      else
        setError(
          e instanceof ApiError ? t(e.message) : t('The request could not be completed. Retry.'),
        );
    } finally {
      setBusy(false);
    }
  }
  const provider =
    pending && known(pending.provider) ? providerName[pending.provider] : pending?.provider;
  return (
    <section className="traveller-consent" aria-labelledby="traveller-consent-title">
      <h2 id="traveller-consent-title">{t('Create your eTravel account')}</h2>
      {state === 'loading' && <p role="status">{t('Checking your sign-in…')}</p>}
      {state === 'ready' && pending && (
        <>
          <p>
            {t('You signed in with {provider} as {name}.')
              .replace('{provider}', provider ?? '')
              .replace('{name}', pending.name)}
          </p>
          <p>
            {t(
              'eTravel will create a personal travel account linked to this sign-in. We keep only a sign-in identifier from {provider} and your display name. Your email address is not used to find or join accounts.',
            ).replace('{provider}', provider ?? '')}
          </p>
          <p>{t('If you decline, nothing is saved.')}</p>
          <div className="consent-actions">
            <button
              className="button primary"
              disabled={busy}
              onClick={() => void decide('accept')}
            >
              {t('Create account and continue')}
            </button>
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => void decide('decline')}
            >
              {t('Decline')}
            </button>
          </div>
        </>
      )}
      {(state === 'expired' || state === 'declined') && (
        <>
          <p role="status">
            {state === 'expired'
              ? t('This sign-in has expired or was already used. Start again.')
              : t('You declined. Nothing was saved.')}
          </p>
          <button className="button secondary" onClick={onLeave}>
            {t('Back to sign-in')}
          </button>
        </>
      )}
      {error && (
        <p className="error-copy" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
