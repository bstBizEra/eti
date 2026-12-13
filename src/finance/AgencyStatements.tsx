// The agency's own commission statements, read-only, in /agency (ADR-044). Its own lazy chunk,
// loaded only while `finance.console` is on. Statements appear once eTravel finance approved
// them (four-eyes). Synthetic: the placeholder rate is not an agreed term and nothing is paid.
import { useEffect, useState } from 'react';
import { ReceiptText } from 'lucide-react';
import type { StatementDetail, StatementList } from '../../shared/finance';
import { ErrorBox } from '../components';
import { api, ApiError, date, money, type Me } from '../lib';
import { t } from '../i18n';
import { FinanceNotice, StatementLines, StatementStatusBadge } from './common';

export function AgencyStatements({ me }: { me: Me }) {
  const [list, setList] = useState<StatementList | null>(null),
    [open, setOpen] = useState<StatementDetail | null>(null),
    [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    api<StatementList>('/agency/finance/statements', me, 'GET', undefined, abort.signal)
      .then(setList)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e as ApiError);
      });
    return () => abort.abort();
  }, [me.userId, me.tenantId]);
  async function show(id: string) {
    if (open?.id === id) return setOpen(null);
    try {
      setOpen(await api<StatementDetail>(`/agency/finance/statements/${id}`, me));
    } catch (e) {
      setError(e as ApiError);
    }
  }
  return (
    <section className="panel agency-card finance-agency" aria-labelledby="agency-statements-title">
      <h2 id="agency-statements-title">
        <ReceiptText size={18} aria-hidden="true" /> {t('Commission statements')}
      </h2>
      <FinanceNotice
        detail={t(
          'Read-only. Approved by eTravel finance with a placeholder rate; agency commission terms are PENDING and no payout is made.',
        )}
      />
      <ErrorBox error={error} clear={() => setError(null)} />
      {!list ? (
        !error && <p role="status">{t('Loading…')}</p>
      ) : list.items.length ? (
        list.items.map((s) => (
          <article key={s.id} className="finance-statement">
            <h3>
              {s.reference} · {date(s.periodStart)} – {date(s.periodEnd)}
            </h3>
            <p>
              <StatementStatusBadge status={s.status} />
            </p>
            <p>
              {t('Commission due (synthetic)')}: <strong>{money(s.netMinor, s.currency)}</strong>
            </p>
            <p className="muted">
              {t('Premiums {premiums} · refunds {refunds} · placeholder rate {rate}%')
                .replace('{premiums}', money(s.premiumsMinor, s.currency))
                .replace('{refunds}', money(s.refundsMinor, s.currency))
                .replace('{rate}', String((s.rateBps ?? 0) / 100))}
            </p>
            <div>
              <button
                type="button"
                className="button secondary"
                aria-expanded={open?.id === s.id}
                onClick={() => void show(s.id)}
              >
                {open?.id === s.id ? t('Hide lines') : t('Show lines')}
              </button>
            </div>
            {open?.id === s.id && (
              <StatementLines lines={open.lines} label={t('Statement lines')} compact />
            )}
          </article>
        ))
      ) : (
        <p>{t('No approved commission statements yet.')}</p>
      )}
    </section>
  );
}
