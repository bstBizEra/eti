import { useEffect, useState } from 'react';
import {
  CalendarX2,
  CircleCheck,
  CircleX,
  Clock,
  Globe2,
  ShieldAlert,
  ShieldQuestion,
} from 'lucide-react';
import { api, ApiError, date, dateTime } from './lib';
import { Badge, Brand } from './components';
import { issueLine } from './status';
import { t } from './i18n';
import type { PublicVerification as View } from '../shared/support';
import { OfflineMessage, StateMessage, isNetworkError } from './traveller/StateMessage';
import './traveller/traveller.css';

const validityCopy = {
  VALID: {
    icon: <CircleCheck size={28} />,
    title: 'QR matches the current trip',
    body: 'This code belongs to the current version of this trip and the trip has not ended.',
  },
  EXPIRED: {
    icon: <CalendarX2 size={28} />,
    title: 'Trip has ended',
    body: 'This code belongs to a trip whose last day has passed.',
  },
  CANCELLED: {
    icon: <CircleX size={28} />,
    title: 'Cancelled',
    body: 'This code belongs to a trip, or a traveller, cancelled by an approved refund.',
  },
  CANNOT_CONFIRM: {
    icon: <ShieldQuestion size={28} />,
    title: 'Cannot confirm this QR',
    body: 'This code no longer matches the current trip, for example after the traveller list changed.',
  },
} as const;

/**
 * What a signed-out visitor sees after scanning a traveller QR (ADR-031): validity, a masked
 * name, trip dates and the insurance and TeleTour statuses, under a demonstration banner.
 * Document numbers and birth dates never reach this page.
 */
export function PublicVerification({
  token,
  lao,
  onToggleLanguage,
  onSignIn,
}: {
  token: string;
  lao: boolean;
  onToggleLanguage: () => void;
  onSignIn: () => void;
}) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setView(null);
    setError(null);
    api<View>('/public/verification', null, 'POST', { token }, abort.signal)
      .then(setView)
      .catch((cause) => {
        if (!abort.signal.aborted) setError(cause);
      });
    return () => abort.abort();
  }, [token, attempt]);
  const copy = view ? validityCopy[view.validity] : null;
  return (
    <div className="traveller-app public-verify" lang={lao ? 'lo' : 'en'}>
      <header className="traveller-top">
        <Brand />
        <div className="traveller-top-actions">
          <button
            type="button"
            className="language-button"
            aria-label={`Switch language: ${lao ? 'EN (English)' : 'ລາວ (ພາສາລາວ)'}`}
            aria-pressed={lao}
            onClick={onToggleLanguage}
          >
            <Globe2 size={16} aria-hidden="true" />
            <span lang={lao ? 'en' : 'lo'}>{lao ? 'EN' : 'ລາວ'}</span>
          </button>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="traveller-main">
        <div className="public-demo-banner" role="note">
          <ShieldAlert size={28} aria-hidden="true" />
          <strong>{t('Demonstration · not proof of coverage')}</strong>
          <span>
            {t(
              'This page shows synthetic demonstration data. It does not prove insurance coverage, payment or a government permit.',
            )}
          </span>
        </div>
        <h1>{t('Traveller QR check')}</h1>
        {error ? (
          isNetworkError(error) ? (
            <OfflineMessage
              context={t('This QR could not be checked.')}
              onRetry={() => setAttempt((n) => n + 1)}
            />
          ) : error instanceof ApiError && error.status === 429 ? (
            <StateMessage
              tone="error"
              icon={<Clock size={28} />}
              title={t('Too many checks')}
              body={<p>{t('Wait a minute, then try again.')}</p>}
              action={{ label: t('Try again'), onClick: () => setAttempt((n) => n + 1) }}
            />
          ) : (
            <StateMessage
              tone="error"
              icon={<ShieldQuestion size={28} />}
              title={t('QR reference not found')}
              body={
                <p>
                  {t(
                    'This code could not be confirmed. It may be incomplete, replaced by a newer code, or public checks may not be available for this trip.',
                  )}
                </p>
              }
            />
          )
        ) : !view || !copy ? (
          <p className="panel" role="status">
            {t('Checking this reference…')}
          </p>
        ) : (
          <>
            <StateMessage
              tone={view.validity === 'VALID' ? 'success' : 'neutral'}
              icon={copy.icon}
              title={t(copy.title)}
              body={<p>{t(copy.body)}</p>}
            />
            {view.issue && (
              <p className="issue-line" data-testid="issue-line">
                {issueLine(view.issue, view.validity === 'VALID')}
              </p>
            )}
            <dl className="public-facts">
              {view.traveller && (
                <div>
                  <dt>{t('Traveller')}</dt>
                  <dd>{view.traveller.maskedName}</dd>
                </div>
              )}
              {view.trip && (
                <div>
                  <dt>{t('Trip dates')}</dt>
                  <dd>
                    {date(view.trip.startDate)} – {date(view.trip.endDate)}
                  </dd>
                </div>
              )}
            </dl>
            <div className="public-statuses">
              <section className="panel" aria-labelledby="public-insurance">
                <h2 id="public-insurance">{t('Insurance status')}</h2>
                <Badge value={view.insurance.status} />
              </section>
              <section className="panel" aria-labelledby="public-teletour">
                <h2 id="public-teletour">{t('TeleTour status')}</h2>
                <Badge value={view.teletour.status} />
              </section>
            </div>
            <p className="traveller-note">
              {t('Checked')} {dateTime(view.checkedAt)} ·{' '}
              {t('Names are partly hidden. Document numbers and birth dates are never shown here.')}
            </p>
          </>
        )}
        <p className="public-sign-in">
          <button type="button" className="button secondary" onClick={onSignIn}>
            {t('Sign in')}
          </button>
        </p>
      </main>
    </div>
  );
}
