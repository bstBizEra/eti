import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  CalendarDays,
  Phone,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UsersRound,
  WifiOff,
} from 'lucide-react';
import type { WalletCard } from '../../shared/contracts';
import { needsConfirmation, telHref } from '../../shared/emergencyNumbers';
import { insurerStatusCode } from '../../shared/insurerStatus';
import { useEmergencyNumbers } from '../catalog';
import { date, destinationLabel } from '../lib';
import { Badge, Brand, useLanguage, QrReference } from '../components';
import { t } from '../i18n';
import { insurerName } from '../insurers';
import { PullToRefresh } from './PullToRefresh';
import type { WalletSnapshot } from './walletSnapshot';
import { localDate } from './tripPhase';
import { TripDayRing } from '../ui/progress';
import './traveller.css';

const savedTime = (iso: string) => {
  const value = new Date(iso);
  return Number.isNaN(value.getTime())
    ? '—'
    : value.toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Vientiane',
      });
};

/**
 * Offline policy wallet (ADR-028): one card per paid or insurer-answered trip, the traveller
 * QR (existing verification handles), and the shared emergency numbers. The same view renders
 * online and offline; offline adds a "saved" banner and never calls the API.
 */
export function TravellerWallet({
  snapshot,
  offline,
  focusCaseId,
  onRefresh,
}: {
  snapshot: WalletSnapshot | null;
  offline: boolean;
  focusCaseId?: string;
  /** Online only: reload the wallet and its offline copy (pull-to-refresh, ADR-069). */
  onRefresh?: () => void;
}) {
  useEffect(() => {
    if (focusCaseId) document.getElementById('wallet-' + focusCaseId)?.scrollIntoView();
  }, [focusCaseId, snapshot]);
  const body = (
    <>
      {offline && (
        <p className="wallet-offline" role="status">
          <WifiOff size={18} aria-hidden="true" />
          {snapshot
            ? t('Offline · saved {time}').replace('{time}', savedTime(snapshot.savedAt))
            : t('Offline · nothing saved on this phone yet')}
        </p>
      )}
      {!snapshot ? (
        !offline && (
          <div className="panel loading" role="status">
            {t('Loading…')}
          </div>
        )
      ) : snapshot.cards.length ? (
        snapshot.cards.map((card) => <WalletCardView key={card.caseId} card={card} />)
      ) : (
        <div className="panel" role="status">
          {t(
            'No policies yet. A trip appears here after its demonstration payment or insurer response.',
          )}
        </div>
      )}
      <EmergencyNumbers />
    </>
  );
  const heading = <h1>{t('My policies')}</h1>;
  return (
    <div className="traveller-wallet">
      {onRefresh && !offline ? (
        <PullToRefresh onRefresh={onRefresh} heading={heading}>
          {body}
        </PullToRefresh>
      ) : (
        <>
          {heading}
          {body}
        </>
      )}
    </div>
  );
}

function WalletCardView({ card }: { card: WalletCard }) {
  const [selected, setSelected] = useState(0);
  const traveller = card.travellers[selected] ?? card.travellers[0];
  const titleId = 'wallet-title-' + card.caseId;
  return (
    <article className="wallet-card" id={'wallet-' + card.caseId} aria-labelledby={titleId}>
      {card.synthetic && (
        <p className="wallet-stamp">
          <strong>{t('Demonstration · no coverage')}</strong>
          <span>{t('This is not an insurance policy. No insurer covers this trip.')}</span>
        </p>
      )}
      <div className="wallet-card-body">
        <span className="eyebrow">{card.reference}</span>
        <h2 id={titleId}>{destinationLabel(card.destination)}</h2>
        <p className="wallet-meta">
          <CalendarDays size={16} aria-hidden="true" /> {date(card.startDate)} –{' '}
          {date(card.endDate)}
        </p>
        <TripDayRing
          startDate={card.startDate}
          endDate={card.endDate}
          today={localDate(new Date())}
        />
        <p className="wallet-meta">
          <ShieldCheck size={16} aria-hidden="true" />{' '}
          {card.packageName ?? t('Package not recorded')}
          {card.insurerName ? ` · ${insurerName(card.insurerName)}` : ''}
        </p>
        <p className="wallet-meta">
          <UsersRound size={16} aria-hidden="true" />{' '}
          {(card.travellers.length === 1 ? t('1 traveller') : t('{count} travellers')).replace(
            '{count}',
            String(card.travellers.length),
          )}
          :{' '}
          {card.travellers
            .map((row) => (row.cancelled ? `${row.name} (${t('cancelled')})` : row.name))
            .join(', ')}
        </p>
        <dl className="wallet-statuses">
          <div>
            <dt>{t('Payment')}</dt>
            <dd>{card.paymentStatus ? <Badge value={card.paymentStatus} /> : t('Not recorded')}</dd>
          </div>
          <div>
            <dt>{t('Insurer')}</dt>
            <dd>
              {card.insurerStatus ? (
                <Badge
                  value={
                    insurerStatusCode(card.insurerStatus, card.bindAuthority, card.insurerReview) ??
                    card.insurerStatus
                  }
                />
              ) : (
                <Badge value="PAID_AWAITING_INSURER" />
              )}
            </dd>
          </div>
          <div>
            <dt>{t('ePolicy')}</dt>
            <dd>
              <Badge value={card.cancelled ? 'CANCELLED' : card.ePolicyStatus} />
            </dd>
          </div>
        </dl>
        {card.travellers.length > 1 && (
          <div className="wallet-travellers" role="group" aria-label={t('Show QR for')}>
            {card.travellers.map((row, index) => (
              <button
                key={index}
                type="button"
                className="wallet-chip"
                aria-pressed={index === selected}
                onClick={() => setSelected(index)}
              >
                {row.name}
              </button>
            ))}
          </div>
        )}
        {card.cancelled || traveller?.cancelled ? (
          <p className="wallet-qr-pending">
            {t('Cancelled by an approved refund. This traveller has no QR any more.')}
          </p>
        ) : traveller?.verificationToken ? (
          <WalletQR token={traveller.verificationToken} name={traveller.name} />
        ) : (
          <p className="wallet-qr-pending">
            {t('The traveller QR appears after the demonstration insurer response.')}
          </p>
        )}
        <p className="wallet-hotline">
          <Phone size={16} aria-hidden="true" />{' '}
          {card.insurerHotline
            ? t('Insurer hotline: {number}').replace('{number}', card.insurerHotline)
            : t('Insurer hotline: not yet provided')}
        </p>
      </div>
    </article>
  );
}

function WalletQR({ token, name }: { token: string; name: string }) {
  const [image, setImage] = useState('');
  const href = `${location.origin}/#verify/${token}`;
  useEffect(() => {
    let active = true;
    void QRCode.toDataURL(href, { width: 216, margin: 2 }).then((url) => {
      if (active) setImage(url);
    });
    return () => {
      active = false;
    };
  }, [href]);
  return (
    <figure className="wallet-qr">
      {image && (
        <img
          src={image}
          width={216}
          height={216}
          alt={t('Demonstration verification QR for {name}').replace('{name}', name)}
        />
      )}
      <figcaption>
        <QrReference token={token} />
        {t('Demonstration QR · not proof of insurance')}
      </figcaption>
    </figure>
  );
}

/** Lao emergency numbers from the one shared module; each says when it is unconfirmed. */
export function EmergencyNumbers() {
  const lang = useLanguage();
  // From Admin Settings (ADR-063), kept on the phone for offline use.
  const emergencyNumbers = useEmergencyNumbers();
  return (
    <section className="wallet-emergency" aria-labelledby="wallet-emergency-title">
      <h2 id="wallet-emergency-title">{t('Emergency numbers in Laos')}</h2>
      <ul>
        {emergencyNumbers.map((entry) => (
          <li key={entry.id}>
            <a className="wallet-tel" href={telHref(entry)}>
              <Phone size={20} aria-hidden="true" />
              <span lang={lang}>{entry.label[lang]}</span>
              <strong>{entry.number}</strong>
            </a>
            {needsConfirmation(entry) && (
              <span className="wallet-unconfirmed">{t('Pending Ministry confirmation')}</span>
            )}
          </li>
        ))}
      </ul>
      <p className="traveller-note">
        {t(
          'For an emergency, call local emergency services first. This app is not a monitored emergency service.',
        )}
      </p>
    </section>
  );
}

/**
 * Offline start (ADR-028): /api/v1/me could not be reached, so the app shows the wallet saved
 * on this phone. It holds no session and makes no API calls; "Try again" reloads online.
 */
export function OfflineWallet({
  snapshot,
  lao,
  onToggleLanguage,
  onForget,
}: {
  snapshot: WalletSnapshot;
  lao: boolean;
  onToggleLanguage: () => void;
  onForget: () => void;
}) {
  return (
    <div className="traveller-app offline-wallet" lang={lao ? 'lo' : 'en'} data-portal="app">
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
            <span lang={lao ? 'en' : 'lo'}>{lao ? 'EN' : 'ລາວ'}</span>
          </button>
        </div>
      </header>
      <p className="traveller-demo">
        <span className="demo-dot" aria-hidden="true" />
        {t('Demonstration · synthetic data · no real coverage or payments')}
      </p>
      <main id="main-content" tabIndex={-1} className="traveller-main">
        <TravellerWallet snapshot={snapshot} offline />
        <div className="wallet-offline-actions">
          <button type="button" className="button primary" onClick={() => location.reload()}>
            <RefreshCw size={18} aria-hidden="true" /> {t('Try again online')}
          </button>
          <button type="button" className="button secondary" onClick={onForget}>
            <Trash2 size={18} aria-hidden="true" /> {t('Remove from this phone')}
          </button>
        </div>
      </main>
    </div>
  );
}
