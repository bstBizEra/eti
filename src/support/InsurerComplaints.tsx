// "Complaints received" in the insurer workspace (ADR-045): read-only, minimal fields. The
// insurer sees no requester identity, message text or desk notes, and cannot change a ticket.
import { useEffect, useState } from 'react';
import { api, ApiError, type Me } from '../lib';
import { ErrorBox } from '../components';
import { t } from '../i18n';
import type { InsurerComplaint } from '../../shared/support';
import { categoryLabel, kindLabel, linkKindLabel, when } from './labels';
import { SupportNotice } from './Tickets';
import './support.css';

export function InsurerComplaints({ me }: { me: Me }) {
  const [items, setItems] = useState<InsurerComplaint[] | null>(null),
    [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    api<{ items: InsurerComplaint[] }>('/insurer/complaints', me)
      .then((r) => setItems(r.items))
      .catch((e) => setError(e as ApiError));
  }, [me.userId, me.tenantId]);
  return (
    <section className="panel admin-table-panel" aria-labelledby="insurer-complaints">
      <h2 id="insurer-complaints">{t('Complaints received')}</h2>
      <SupportNotice />
      <p className="fineprint">
        {t(
          'Complaints and review requests about your decisions, received by eTravel support. Read-only: eTravel handles the conversation. A claim appeal stays the formal path and appears in Claims.',
        )}
      </p>
      <ErrorBox error={error} clear={() => setError(null)} />
      {items === null && !error && <p role="status">{t('Loading…')}</p>}
      {items && items.length === 0 && <p>{t('No complaints received.')}</p>}
      {items && items.length > 0 && (
        <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Complaints table')}>
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">{t('Ticket')}</th>
                <th scope="col">{t('Type')}</th>
                <th scope="col">{t('About')}</th>
                <th scope="col">{t('Received')}</th>
                <th scope="col">{t('Status')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>{item.reference}</td>
                  <td>
                    {kindLabel(item.kind)} · {categoryLabel(item.category)}
                  </td>
                  <td>
                    {linkKindLabel(item.link.kind)} · {item.link.reference}
                    {item.formalPath === 'claim_appeal_open' && (
                      <span className="muted"> · {t('appeal open')}</span>
                    )}
                  </td>
                  <td>
                    <time dateTime={item.receivedAt}>{when(item.receivedAt)}</time>
                  </td>
                  <td>
                    {item.status === 'with_etravel'
                      ? t('With eTravel support')
                      : t('Closed by eTravel support')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
