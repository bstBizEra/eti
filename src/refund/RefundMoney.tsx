// Operations money track for refunds (ADR-040), in the admin console while `refund.cancel` is
// on. Admin, staff and finance read it; finance and staff run the SIMULATOR steps. Nothing here
// calls a payment provider: the states are labelled simulator states only.
import { useEffect, useRef, useState } from 'react';
import type { RefundItem, RefundList } from '../../shared/refunds';
import { ErrorBox, PageHeading } from '../components';
import { api, ApiError, money, type Me } from '../lib';
import { t } from '../i18n';
import { StatusChips, SyntheticNotice } from './common';

const approved = (item: RefundItem) =>
  (item.decision === 'approved' || item.decision === 'partially_approved') &&
  (item.approvedMinor ?? 0) > 0 &&
  item.request === 'submitted';

export function RefundMoney({ me }: { me: Me }) {
  const [data, setData] = useState<RefundList | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const status = useRef<HTMLParagraphElement>(null);
  const runs = me.role === 'finance' || me.role === 'staff';
  useEffect(() => {
    const abort = new AbortController();
    api<RefundList>('/admin/refunds', me, 'GET', undefined, abort.signal)
      .then(setData)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e as ApiError);
      });
    return () => abort.abort();
  }, [me, revision]);
  async function step(item: RefundItem, action: 'queue' | 'succeed' | 'fail') {
    setBusy(true);
    setError(null);
    try {
      await api(`/admin/refunds/${item.id}/money`, me, 'POST', { action });
      setNotice(
        t('Simulator step recorded for {ref}. No money moved.').replace('{ref}', item.reference),
      );
      setRevision((n) => n + 1);
      setTimeout(() => status.current?.focus(), 0);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="refund-money">
      <PageHeading
        eyebrow={t('OPERATIONS · REFUNDS')}
        title={t('Refund money track')}
        subtitle={t(
          'Requests the insurer approved can run through the refund simulator. Real refunds wait for a payment provider refund API (PENDING).',
        )}
      />
      <SyntheticNotice />
      <ErrorBox error={error} clear={() => setError(null)} />
      {notice && (
        <p className="notice refund-done" role="status" tabIndex={-1} ref={status}>
          {notice}
        </p>
      )}
      {!data ? (
        !error && <p role="status">{t('Loading…')}</p>
      ) : data.items.length ? (
        <div className="table-scroll" role="region" aria-label={t('Refund requests')} tabIndex={0}>
          <table className="refund-table">
            <thead>
              <tr>
                <th scope="col">{t('Reference')}</th>
                <th scope="col">{t('Case')}</th>
                <th scope="col">{t('Status')}</th>
                <th scope="col">{t('Approved amount (demo)')}</th>
                <th scope="col">{t('Simulator')}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id}>
                  <td>
                    {item.reference}
                    {item.moneyReference && <small className="muted"> {item.moneyReference}</small>}
                  </td>
                  <td>{item.caseReference}</td>
                  <td>
                    <StatusChips item={item} />
                  </td>
                  <td>
                    {item.approvedMinor !== null ? money(item.approvedMinor, item.currency) : '—'}
                  </td>
                  <td className="refund-actions">
                    {!approved(item) ? (
                      <span className="muted">
                        {item.money === 'refunded_synthetic'
                          ? t('Done (simulator)')
                          : item.decision === 'pending'
                            ? t('Waits for an insurer approval')
                            : t('Nothing to refund')}
                      </span>
                    ) : !runs ? (
                      <span className="muted">{t('Finance or staff run the simulator')}</span>
                    ) : item.money === 'refund_queued_synthetic' ? (
                      <>
                        <button
                          type="button"
                          className="button secondary"
                          disabled={busy}
                          onClick={() => void step(item, 'succeed')}
                        >
                          {t('Simulate refunded')}
                        </button>
                        <button
                          type="button"
                          className="button secondary"
                          disabled={busy}
                          onClick={() => void step(item, 'fail')}
                        >
                          {t('Simulate failure')}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="button primary"
                        disabled={busy}
                        onClick={() => void step(item, 'queue')}
                      >
                        {item.money === 'failed_synthetic'
                          ? t('Queue again (simulator)')
                          : t('Queue refund (simulator)')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="panel">{t('No submitted refund requests.')}</div>
      )}
    </div>
  );
}
