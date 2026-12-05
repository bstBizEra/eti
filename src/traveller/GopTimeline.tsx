// The traveller's view of hospital guarantee-of-payment requests on their own trip (ADR-042,
// flag `gop`). A lazy chunk inside the case timeline: status, hospital and dates only, never
// a medical category, amount, document or message. Synthetic: not a real guarantee.
import { useEffect, useState } from 'react';
import { api, date, type Me } from '../lib';
import { t } from '../i18n';
import { useLanguage } from '../components';
import type { GopTravellerItem, GopTravellerList } from '../../shared/gop';
import { GopNotice, requestLabels } from '../gop/gopUi';

const outcomeLabel: Record<GopTravellerItem['outcome'], string> = {
  pending: 'Awaiting insurer decision',
  approved: 'Approved (demo)',
  declined: 'Declined (demo)',
};
const outcomeTone = (o: GopTravellerItem['outcome']) =>
  o === 'declined' ? 'danger' : o === 'pending' ? 'pending' : 'demo';

export function GopTimeline({ me, caseId }: { me: Me; caseId: string }) {
  const lao = useLanguage() === 'lo';
  const [items, setItems] = useState<GopTravellerItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    api<GopTravellerList>(`/cases/${caseId}/gop`, me, 'GET', undefined, abort.signal)
      .then((list) => setItems(list.items))
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [me, caseId]);
  // Nothing to show: no section at all, so trips without a hospital stay unchanged.
  if (failed || !items?.length) return null;
  return (
    <section className="gop-section" aria-labelledby="gop-timeline-title">
      <h3 id="gop-timeline-title">{t('Hospital guarantee of payment')}</h3>
      <GopNotice />
      <ul className="gop-list">
        {items.map((g) => (
          <li key={g.id} className="gop-card">
            <strong>{lao ? g.facility.nameLo : g.facility.nameEn}</strong>
            <span className="gop-tracks">
              <span className={`badge ${outcomeTone(g.outcome)}`}>
                <span />
                {t(outcomeLabel[g.outcome])}
              </span>
              <span className="badge neutral">
                <span />
                {t(requestLabels[g.requestStatus])}
              </span>
            </span>
            <span className="traveller-note">
              {t('Admitted')} {date(g.admissionDate)}
              {g.dischargeDate ? ` · ${t('discharged')} ${date(g.dischargeDate)}` : ''} ·{' '}
              {g.reference}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
