// Money overview (audit G7): the finance and admin landing view. Money in and out for a
// Vientiane date period, what is still waiting, and one line per insurer. Read-only and
// synthetic: the figures come from the demonstration payment, refund and claim tracks.
import { useEffect, useId, useState } from 'react';
import type { MoneyOverview as Overview } from '../../shared/finance';
import { ErrorBox, Field } from '../components';
import { api, ApiError, money, type Me } from '../lib';
import { t } from '../i18n';
import { KpiTile } from '../ui/kit';

const vientianeToday = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

export function MoneyOverview({ me, compact = false }: { me: Me; compact?: boolean }) {
  const today = vientianeToday();
  const [from, setFrom] = useState(today.slice(0, 8) + '01'),
    [to, setTo] = useState(today);
  const [data, setData] = useState<Overview | null>(null),
    [error, setError] = useState<ApiError | null>(null);
  const titleId = useId();
  useEffect(() => {
    if (!from || !to || from > to) return;
    const abort = new AbortController();
    setError(null);
    api<Overview>(
      `/admin/finance/overview?from=${from}&to=${to}`,
      me,
      'GET',
      undefined,
      abort.signal,
    )
      .then(setData)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
      });
    return () => abort.abort();
  }, [from, to, me.userId, me.tenantId]);
  const lak = (minor: number) => money(minor, 'LAK');
  const at = data?.computedAt ?? new Date().toISOString();
  return (
    <section
      className="panel money-overview"
      aria-labelledby={titleId}
      data-testid="money-overview"
    >
      <h2 id={titleId}>{compact ? t('Money this month') : t('Money in and out')}</h2>
      {!compact && (
        <div className="money-period">
          <Field label={t('From')}>
            <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label={t('To')}>
            <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
      )}
      <ErrorBox error={error} clear={() => setError(null)} />
      {!data ? (
        !error && <p role="status">{t('Loading…')}</p>
      ) : (
        <>
          <div className="admin-kpis">
            <KpiTile
              label={t('Premiums collected')}
              value={lak(data.premiums.amountMinor)}
              sourceTime={at}
            />
            <KpiTile
              label={t('Refunds paid')}
              value={lak(data.refundsPaid.amountMinor + data.replacementRefunds.amountMinor)}
              sourceTime={at}
            />
            <KpiTile
              label={t('Claims paid')}
              value={lak(data.claimsPaid.amountMinor)}
              sourceTime={at}
            />
            <KpiTile label={t('Net')} value={lak(data.netMinor)} sourceTime={at} />
          </div>
          <h3>{t('Waiting')}</h3>
          <ul className="money-waiting">
            <li>
              <a href="#refunds">
                {t('Refund requests waiting for the insurer')}: {data.waiting.refundDecisions}
              </a>
            </li>
            <li>
              <a href="#refunds">
                {t('Approved refunds not yet paid')}: {data.waiting.refundsToPay.count} ·{' '}
                {lak(data.waiting.refundsToPay.amountMinor)}
              </a>
            </li>
            <li>
              <a href="#finance/ledger">
                {t('Approved claims not yet paid')}: {data.waiting.claimsToPay.count} ·{' '}
                {lak(data.waiting.claimsToPay.amountMinor)}
              </a>
            </li>
            <li>
              <a href="#finance/reconciliation">
                {t('Open settlement exceptions')}: {data.waiting.openExceptions}
              </a>
            </li>
            <li>
              <a href="#finance/notices">
                {t('Payment notices to review')}: {data.waiting.paymentNotices}
              </a>
            </li>
          </ul>
          {!compact && (
            <>
              <p className="muted">
                {t('Premiums by channel')}: {t('tour groups')} {lak(data.premiums.groupMinor)} ·{' '}
                {t('individual travellers')} {lak(data.premiums.individualMinor)} ·{' '}
                {data.premiums.count} {t('payment(s)')}
              </p>
              <h3>{t('By insurer')}</h3>
              {data.byInsurer.length ? (
                <div
                  className="table-scroll"
                  role="region"
                  aria-label={t('By insurer')}
                  tabIndex={0}
                >
                  <table className="finance-table">
                    <thead>
                      <tr>
                        <th scope="col">{t('Insurer')}</th>
                        <th scope="col" className="finance-amount">
                          {t('Payments')}
                        </th>
                        <th scope="col" className="finance-amount">
                          {t('Premiums')}
                        </th>
                        <th scope="col" className="finance-amount">
                          {t('Refunds')}
                        </th>
                        <th scope="col" className="finance-amount">
                          {t('Claims paid')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byInsurer.map((i) => (
                        <tr key={i.insurerId}>
                          <td>{i.name}</td>
                          <td className="finance-amount">{i.premiumCount}</td>
                          <td className="finance-amount">{lak(i.premiumsMinor)}</td>
                          <td className="finance-amount">{lak(i.refundsMinor)}</td>
                          <td className="finance-amount">{lak(i.claimsPaidMinor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p>{t('No money moved in this period.')}</p>
              )}
            </>
          )}
          {compact && (
            <p>
              <a href="#finance/overview">{t('Open the money overview')}</a>
            </p>
          )}
        </>
      )}
    </section>
  );
}
