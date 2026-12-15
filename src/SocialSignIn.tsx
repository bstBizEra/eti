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
// Provider brand marks, drawn inline so no icon package is needed; names stay in label and tooltip.
function ProviderLogo({ provider }: { provider: SocialProvider }) {
  const common = { width: 22, height: 22, 'aria-hidden': true, focusable: false } as const;
  switch (provider) {
    case 'google':
      return (
        <svg {...common} viewBox="0 0 48 48">
          <path
            fill="#EA4335"
            d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
          />
          <path
            fill="#4285F4"
            d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
          />
          <path
            fill="#FBBC05"
            d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
          />
          <path
            fill="#34A853"
            d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
          />
        </svg>
      );
    case 'facebook':
      return (
        <svg {...common} viewBox="0 0 24 24">
          <clipPath id="fb-clip">
            <circle cx="12" cy="12" r="12" />
          </clipPath>
          <circle cx="12" cy="12" r="12" fill="#0866FF" />
          <path
            clipPath="url(#fb-clip)"
            fill="#fff"
            d="M16.67 15.47l.53-3.47h-3.33V9.75c0-.95.47-1.88 1.96-1.88h1.51V4.92s-1.37-.23-2.68-.23c-2.74 0-4.53 1.66-4.53 4.66V12H7.08v3.47h3.05V24h3.74v-8.53z"
          />
        </svg>
      );
    case 'line':
      return (
        <svg {...common} viewBox="0 0 24 24">
          <rect width="24" height="24" rx="5.5" fill="#06C755" />
          <path
            fill="#fff"
            d="M12 4.6c-4.6 0-8.3 3-8.3 6.7 0 3.3 2.9 6.1 6.9 6.6.3.1.6.2.7.4.1.2.1.5 0 .7l-.1.7c0 .2-.2.8.7.4.9-.4 4.8-2.8 6.5-4.8 1.2-1.3 1.8-2.6 1.8-4 0-3.7-3.7-6.7-8.2-6.7z"
          />
          <text
            x="12"
            y="12.9"
            textAnchor="middle"
            fontSize="4.3"
            fontWeight="800"
            fill="#06C755"
            fontFamily="Arial, sans-serif"
          >
            LINE
          </text>
        </svg>
      );
    case 'wechat':
      return (
        <svg {...common} viewBox="0 0 24 24">
          <rect width="24" height="24" rx="5.5" fill="#07C160" />
          <path
            fill="#fff"
            d="M5.6 15.6l.9-2.1c-1.3-.9-2.1-2.2-2.1-3.6 0-2.7 2.6-4.9 5.8-4.9s5.8 2.2 5.8 4.9-2.6 4.9-5.8 4.9c-.7 0-1.4-.1-2-.3z"
          />
          <ellipse
            cx="15.3"
            cy="14.4"
            rx="4.6"
            ry="3.8"
            fill="#fff"
            stroke="#07C160"
            strokeWidth="0.9"
          />
          <path fill="#fff" d="M17.9 17.4l1.5 1.2-.4-1.9z" />
          <circle cx="8.1" cy="8.9" r=".75" fill="#07C160" />
          <circle cx="12.1" cy="8.9" r=".75" fill="#07C160" />
          <circle cx="13.8" cy="13.6" r=".6" fill="#07C160" />
          <circle cx="16.8" cy="13.6" r=".6" fill="#07C160" />
        </svg>
      );
    case 'microsoft':
      return (
        <svg {...common} viewBox="0 0 24 24">
          <rect x="1" y="1" width="10.5" height="10.5" fill="#F25022" />
          <rect x="12.5" y="1" width="10.5" height="10.5" fill="#7FBA00" />
          <rect x="1" y="12.5" width="10.5" height="10.5" fill="#00A4EF" />
          <rect x="12.5" y="12.5" width="10.5" height="10.5" fill="#FFB900" />
        </svg>
      );
  }
}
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
                <ProviderLogo provider={provider} />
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
                <ProviderLogo provider={provider} />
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
