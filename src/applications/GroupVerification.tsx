import { useEffect, useState } from 'react';
import { QrReference } from '../components';
import QRCode from 'qrcode';
import type { CaseDetail } from '../../shared/contracts';
import { api, type ActionProps } from '../lib';
import { t } from '../i18n';
export function GroupVerification({
  detail: d,
  me,
  busy,
  act,
}: ActionProps & { detail: CaseDetail }) {
  const [page, setPage] = useState(0);
  if (
    d.kind !== 'group' ||
    // A trip cancelled by an approved refund has no working QR (G4).
    d.status === 'CANCELLED' ||
    (d.verification.length === 0 &&
      !d.payments.some((payment) => payment.status === 'SIMULATED_SUCCEEDED') &&
      d.status !== 'DEMO_COMPLETE')
  )
    return null;
  const pageSize = 20;
  const pages = Math.ceil(d.verification.length / pageSize);
  const currentPage = Math.min(page, Math.max(0, pages - 1));
  const first = currentPage * pageSize;
  const names = new Map(d.payload.travellers.map((row) => [row.membershipId, row.name]));
  return (
    <div className="panel" id="verification">
      <h2>{t('Traveller verification QR')}</h2>
      <p className="muted">
        {t(
          'Each traveller has one QR showing separate insurance and TeleTour demonstration statuses. Share only with an authorised person. No real coverage or permit is created.',
        )}
      </p>
      <p className="fineprint">
        {t('Case reference')} {d.reference}
        {t('. An insurer policy number appears only after authoritative issuance.')}
      </p>
      {d.verification.length < d.travellerCount &&
        (me.role === 'submitter' ? (
          <button
            className="button secondary"
            disabled={busy}
            onClick={() =>
              void act(() => api(`/cases/${d.id}/verification-handles`, me, 'POST', {}))
            }
          >
            {t('Prepare traveller QR')}
          </button>
        ) : (
          <p>{t('Ask a submitter in this workspace to prepare the traveller QR.')}</p>
        ))}
      <div className="verification-grid">
        {d.verification
          .slice(first, first + pageSize)
          .map(({ token, travellerIndex, membershipId }) => (
            <TravellerQR
              key={token}
              token={token}
              name={names.get(membershipId) ?? `Traveller ${travellerIndex + 1}`}
            />
          ))}
      </div>
      {pages > 1 && (
        <nav className="page-controls traveller-pages" aria-label={t('Traveller QR pages')}>
          <span className="list-count">
            {t('Travellers')} {first + 1}–{Math.min(first + pageSize, d.verification.length)}{' '}
            {t('of')} {d.verification.length}
          </span>
          <select
            aria-label={t('Traveller QR page')}
            value={currentPage}
            onChange={(event) => setPage(Number(event.target.value))}
          >
            {Array.from({ length: pages }, (_, index) => (
              <option key={index} value={index}>
                {t('Page')} {index + 1} {t('of')} {pages}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="button secondary"
            disabled={currentPage === 0}
            onClick={() => setPage(currentPage - 1)}
          >
            {t('Previous travellers')}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={currentPage >= pages - 1}
            onClick={() => setPage(currentPage + 1)}
          >
            {t('Next travellers')}
          </button>
        </nav>
      )}
    </div>
  );
}

function TravellerQR({ token, name }: { token: string; name: string }) {
  const [image, setImage] = useState('');
  const href = `${location.origin}/#verify/${token}`;
  useEffect(() => {
    let active = true;
    void QRCode.toDataURL(href, { width: 208, margin: 2 }).then((url) => {
      if (active) setImage(url);
    });
    return () => {
      active = false;
    };
  }, [href]);
  return (
    <div className="verification-card">
      <strong>{name}</strong>
      {image && (
        <img src={image} width={208} height={208} alt={`${t('Verification QR for')} ${name}`} />
      )}
      <QrReference token={token} />
      <a href={`#verify/${token}`}>{t('Open dual-status verification')}</a>
    </div>
  );
}
