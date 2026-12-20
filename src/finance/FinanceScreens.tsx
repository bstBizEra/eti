// Finance screens in the admin console (ADR-044), shown while `finance.console` is on. Finance
// imports settlement files, drafts statements and runs the settlement simulator; admin reads
// everything and may be the second approver. SYNTHETIC ONLY: no real money moves.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type {
  FinanceException,
  FinanceExceptionList,
  FinanceParties,
  Ledger,
  SettlementImportDetail,
  SettlementImportList,
  StatementDetail,
  StatementKind,
  StatementList,
} from '../../shared/finance';
import { matchOutcomes, statementMaxDays } from '../../shared/finance';
import { ErrorBox, Field, PageHeading } from '../components';
import { api, ApiError, date, money, type Me } from '../lib';
import { t } from '../i18n';
import { MoneyOverview } from './MoneyOverview';
import { FinanceNotice, OutcomeBadge, StatementLines, StatementStatusBadge, when } from './common';

type Tab = 'overview' | 'reconciliation' | 'ledger' | 'settlements' | 'commissions';
const tabs: { id: Tab; name: () => string }[] = [
  { id: 'overview', name: () => t('Money overview') },
  { id: 'reconciliation', name: () => t('Reconciliation') },
  { id: 'ledger', name: () => t('Refund ledger') },
  { id: 'settlements', name: () => t('Insurer settlement') },
  { id: 'commissions', name: () => t('Agency commission') },
];

/** Loads `path` for the signed-in actor; reload() fetches again. */
function useApi<T>(me: Me, path: string | null) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState<ApiError | null>(null),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    setError(null);
    api<T>(path, me, 'GET', undefined, abort.signal)
      .then(setData)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
      });
    return () => abort.abort();
  }, [path, me.userId, me.tenantId, revision]);
  return { data, setData, error, setError, reload: () => setRevision((n) => n + 1) };
}

export function FinanceScreens({ me, route }: { me: Me; route: string }) {
  const parts = route.split('/');
  const statementId = parts[1] === 'statement' ? parts[2] : null;
  const tab: Tab = (tabs.find((x) => x.id === parts[1])?.id ?? 'overview') as Tab;
  const title = statementId ? t('Statement') : tabs.find((x) => x.id === tab)!.name();
  return (
    <div className="finance-screen">
      <PageHeading
        eyebrow={t('OPERATIONS · FINANCE')}
        title={title}
        subtitle={
          me.role === 'finance'
            ? t('Finance imports settlement files, drafts statements and runs the simulator.')
            : t('Read-only for admin. Admin may approve a statement drafted by finance.')
        }
      />
      <FinanceNotice />
      <nav className="finance-tabs" aria-label={t('Finance screens')}>
        {tabs.map((x) => (
          <a
            key={x.id}
            href={'#finance/' + x.id}
            aria-current={!statementId && x.id === tab ? 'page' : undefined}
          >
            {x.name()}
          </a>
        ))}
      </nav>
      {statementId ? (
        <StatementView me={me} id={statementId} />
      ) : tab === 'ledger' ? (
        <LedgerView me={me} />
      ) : tab === 'settlements' ? (
        <Statements me={me} kind="insurer_settlement" />
      ) : tab === 'commissions' ? (
        <Statements me={me} kind="agency_commission" />
      ) : tab === 'reconciliation' ? (
        <Reconciliation me={me} />
      ) : (
        <MoneyOverview me={me} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Reconciliation
// ---------------------------------------------------------------------------------------

const sample =
  'provider_reference,amount_minor,currency,paid_at\nDEMO-0A1B2C3D-01,350000,LAK,2026-12-05T10:00:00+07:00';

function Reconciliation({ me }: { me: Me }) {
  const writer = me.role === 'finance';
  const imports = useApi<SettlementImportList>(me, '/admin/finance/reconciliations');
  const exceptions = useApi<FinanceExceptionList>(me, '/admin/finance/exceptions');
  const [text, setText] = useState(''),
    [fileName, setFileName] = useState<string | null>(null),
    [source, setSource] = useState<'upload' | 'paste'>('paste'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<ApiError | null>(null),
    [selected, setSelected] = useState<string | null>(null);
  const shown = useApi<SettlementImportDetail>(
    me,
    selected ? `/admin/finance/reconciliations/${selected}` : null,
  );
  const result = useRef<HTMLHeadingElement>(null);
  // After an import, move focus to its result once it has rendered.
  const [focusResult, setFocusResult] = useState(0);
  useEffect(() => {
    if (focusResult) result.current?.focus();
  }, [focusResult]);
  async function onFile(file: File | undefined) {
    if (!file) return;
    setText(await file.text());
    setFileName(file.name.replace(/[^A-Za-z0-9 ._()-]/g, '_').slice(0, 120));
    setSource('upload');
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const detail = await api<SettlementImportDetail>(
        '/admin/finance/reconciliations',
        me,
        'POST',
        { csv: text, source, ...(source === 'upload' && fileName ? { fileName } : {}) },
      );
      shown.setData(detail);
      setSelected(detail.id);
      setText('');
      setFileName(null);
      setSource('paste');
      imports.reload();
      exceptions.reload();
      setFocusResult((n) => n + 1);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  }
  const detail = shown.data;
  return (
    <>
      {writer ? (
        <section className="panel" aria-labelledby="finance-import-title">
          <h2 id="finance-import-title">{t('Import a synthetic settlement file')}</h2>
          <p className="muted">
            {t(
              'Columns, in this order: provider_reference, amount_minor, currency, paid_at. The real provider file format is PENDING.',
            )}
          </p>
          <ErrorBox error={error} clear={() => setError(null)} />
          <form className="finance-form" onSubmit={submit}>
            <Field label={t('Upload CSV file')}>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => void onFile(e.target.files?.[0])}
              />
            </Field>
            <div className="finance-wide">
              <Field
                label={t('Or paste the CSV')}
                hint={t('Example: {sample}').replace('{sample}', sample.split('\n')[1])}
              >
                <textarea
                  value={text}
                  spellCheck={false}
                  onChange={(e) => {
                    setText(e.target.value);
                    setSource('paste');
                  }}
                />
              </Field>
            </div>
            <div className="finance-actions">
              <button className="button primary" disabled={busy || !text.trim()}>
                {t('Match against recorded payments')}
              </button>
              {fileName && <span className="muted">{fileName}</span>}
            </div>
          </form>
        </section>
      ) : (
        <p className="muted">{t('Only finance imports settlement files.')}</p>
      )}
      {detail && (
        <section className="panel" aria-labelledby="finance-result-title">
          <h2 id="finance-result-title" tabIndex={-1} ref={result}>
            {t('Matching result {ref}').replace('{ref}', detail.reference)}
          </h2>
          <ul className="finance-counts" aria-label={t('Outcome counts')}>
            {matchOutcomes.map((o) => (
              <li key={o}>
                <OutcomeBadge outcome={o} /> {detail.counts[o]}
              </li>
            ))}
          </ul>
          <div
            className="table-scroll"
            role="region"
            aria-label={t('Settlement lines')}
            tabIndex={0}
          >
            <table className="finance-table">
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">{t('Provider reference')}</th>
                  <th scope="col">{t('Case')}</th>
                  <th scope="col" className="finance-amount">
                    {t('File amount')}
                  </th>
                  <th scope="col" className="finance-amount">
                    {t('Recorded amount')}
                  </th>
                  <th scope="col">{t('Outcome')}</th>
                </tr>
              </thead>
              <tbody>
                {detail.lines.map((l) => (
                  <tr key={l.lineNo}>
                    <td>{l.lineNo}</td>
                    <td>{l.providerReference}</td>
                    <td>{l.caseReference ?? '—'}</td>
                    <td className="finance-amount">{money(l.amountMinor, l.currency)}</td>
                    <td className="finance-amount">
                      {l.recordedAmountMinor === null
                        ? '—'
                        : money(l.recordedAmountMinor, l.recordedCurrency!)}
                    </td>
                    <td>
                      <OutcomeBadge outcome={l.outcome} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <Exceptions me={me} list={exceptions} />
      <section className="panel" aria-labelledby="finance-imports-title">
        <h2 id="finance-imports-title">{t('Earlier imports')}</h2>
        <ErrorBox error={imports.error} clear={() => imports.setError(null)} />
        {!imports.data ? (
          !imports.error && <p role="status">{t('Loading…')}</p>
        ) : imports.data.items.length ? (
          <div
            className="table-scroll"
            role="region"
            aria-label={t('Earlier imports')}
            tabIndex={0}
          >
            <table className="finance-table">
              <thead>
                <tr>
                  <th scope="col">{t('Reference')}</th>
                  <th scope="col">{t('Imported')}</th>
                  <th scope="col">{t('Lines')}</th>
                  <th scope="col">{t('Outcome')}</th>
                </tr>
              </thead>
              <tbody>
                {imports.data.items.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <button
                        type="button"
                        className="button secondary"
                        aria-pressed={selected === i.id}
                        onClick={() => setSelected(i.id)}
                      >
                        {i.reference}
                      </button>
                    </td>
                    <td>
                      {when(i.createdAt)} · {i.importedByName}
                    </td>
                    <td>{i.lineCount}</td>
                    <td>
                      {matchOutcomes
                        .filter((o) => i.counts[o])
                        .map((o) => `${t(outcomeName[o])} ${i.counts[o]}`)
                        .join(' · ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>{t('No settlement files imported yet.')}</p>
        )}
      </section>
    </>
  );
}
const outcomeName = {
  matched: 'Matched',
  unmatched: 'Unmatched',
  amount_mismatch: 'Amount mismatch',
  duplicate: 'Duplicate',
} as const;

function Exceptions({
  me,
  list,
}: {
  me: Me;
  list: ReturnType<typeof useApi<FinanceExceptionList>>;
}) {
  const [busy, setBusy] = useState(false);
  async function resolve(
    x: FinanceException,
    resolution: 'refund_pending_provider' | 'not_a_duplicate',
  ) {
    setBusy(true);
    try {
      await api(`/admin/finance/exceptions/${x.id}/resolve`, me, 'POST', { resolution });
      list.reload();
    } catch (e) {
      list.setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  }
  const items = list.data?.items ?? [];
  return (
    <section className="panel" aria-labelledby="finance-exceptions-title">
      <h2 id="finance-exceptions-title">{t('Duplicate payment exceptions')}</h2>
      <p className="muted">
        {t(
          'A duplicate capture is recorded here, not as a refund request: the refund track needs an insurer decision on premium. A real refund waits for a payment provider refund API (PENDING).',
        )}
      </p>
      <ErrorBox error={list.error} clear={() => list.setError(null)} />
      {items.length ? (
        <div
          className="table-scroll"
          role="region"
          aria-label={t('Duplicate payment exceptions')}
          tabIndex={0}
        >
          <table className="finance-table">
            <thead>
              <tr>
                <th scope="col">{t('Reference')}</th>
                <th scope="col">{t('Provider reference')}</th>
                <th scope="col">{t('Case')}</th>
                <th scope="col" className="finance-amount">
                  {t('Amount')}
                </th>
                <th scope="col">{t('Status')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((x) => (
                <tr key={x.id}>
                  <td>{x.reference}</td>
                  <td>{x.providerReference}</td>
                  <td>{x.caseReference ?? '—'}</td>
                  <td className="finance-amount">{money(x.amountMinor, x.currency)}</td>
                  <td>
                    {x.status === 'resolved' ? (
                      <span>
                        {x.resolution === 'refund_pending_provider'
                          ? t('Refund needed · waits for a provider refund API')
                          : t('Not a duplicate')}
                        {x.resolvedByName && <small className="muted"> · {x.resolvedByName}</small>}
                      </span>
                    ) : me.role === 'finance' ? (
                      <div className="finance-actions">
                        <button
                          type="button"
                          className="button secondary"
                          disabled={busy}
                          onClick={() => void resolve(x, 'refund_pending_provider')}
                        >
                          {t('Refund needed (synthetic)')}
                        </button>
                        <button
                          type="button"
                          className="button secondary"
                          disabled={busy}
                          onClick={() => void resolve(x, 'not_a_duplicate')}
                        >
                          {t('Not a duplicate')}
                        </button>
                      </div>
                    ) : (
                      <span className="muted">{t('Open')}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        list.data && <p>{t('No duplicate payments found.')}</p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------------------

const trackName = {
  refund: 'Refund',
  claim_payout: 'Claim payout',
  replacement_refund: 'Policy change refund',
} as const;
const moneyName: Record<string, string> = {
  not_started: 'Not started',
  refund_queued_synthetic: 'Queued (simulator)',
  refunded_synthetic: 'Refunded (simulator)',
  failed_synthetic: 'Failed (simulator)',
  payout_queued_synthetic: 'Queued (simulator)',
  paid_synthetic: 'Paid (simulator)',
};
const decisionName: Record<string, string> = {
  pending: 'Awaiting insurer',
  approved: 'Approved (demo)',
  partially_approved: 'Partly approved (demo)',
  declined: 'Declined (demo)',
  automatic: 'Automatic (policy change)',
};

function LedgerView({ me }: { me: Me }) {
  const { data, error, setError } = useApi<Ledger>(me, '/admin/finance/ledger');
  const [busy, setBusy] = useState(false);
  async function exportCsv() {
    setBusy(true);
    try {
      const response = await fetch('/api/v1/admin/finance/ledger.csv', {
        credentials: 'same-origin',
        headers: { 'X-CSRF-Token': me.csrf, 'X-Tenant-ID': me.tenantId },
      });
      if (!response.ok) throw new ApiError(response.status, t('The export failed.'));
      const url = URL.createObjectURL(await response.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = 'synthetic-refund-payout-ledger.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel" aria-labelledby="finance-ledger-title">
      <h2 id="finance-ledger-title">{t('Refunds and claim payouts')}</h2>
      <p className="muted">
        {t(
          'One read-only view across the refund and claim payout money tracks. Statuses are simulator states.',
        )}
      </p>
      <div className="finance-actions">
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={() => void exportCsv()}
        >
          {t('Export CSV')}
        </button>
      </div>
      <ErrorBox error={error} clear={() => setError(null)} />
      {!data ? (
        !error && <p role="status">{t('Loading…')}</p>
      ) : data.items.length ? (
        <div
          className="table-scroll"
          role="region"
          aria-label={t('Refunds and claim payouts')}
          tabIndex={0}
        >
          <table className="finance-table">
            <thead>
              <tr>
                <th scope="col">{t('Track')}</th>
                <th scope="col">{t('Reference')}</th>
                <th scope="col">{t('Case')}</th>
                <th scope="col">{t('Insurer decision')}</th>
                <th scope="col">{t('Money')}</th>
                <th scope="col" className="finance-amount">
                  {t('Approved amount (demo)')}
                </th>
                <th scope="col">{t('Submitted')}</th>
                <th scope="col">{t('Money updated')}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.track + i.reference}>
                  <td>{t(trackName[i.track])}</td>
                  <td>{i.reference}</td>
                  <td>{i.caseReference}</td>
                  <td>{t(decisionName[i.decisionStatus] ?? i.decisionStatus)}</td>
                  <td>{t(moneyName[i.moneyStatus] ?? i.moneyStatus)}</td>
                  <td className="finance-amount">
                    {i.amountMinor === null ? '—' : money(i.amountMinor, i.currency)}
                  </td>
                  <td>{when(i.submittedAt)}</td>
                  <td>{when(i.moneyAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{t('No refunds or claim payouts yet.')}</p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------
// Statements
// ---------------------------------------------------------------------------------------

const vientianeToday = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const monthStart = () => vientianeToday().slice(0, 8) + '01';

function Statements({ me, kind }: { me: Me; kind: StatementKind }) {
  const insurer = kind === 'insurer_settlement';
  const list = useApi<StatementList>(me, `/admin/finance/statements?kind=${kind}`);
  const parties = useApi<FinanceParties>(me, '/admin/finance/parties');
  const [party, setParty] = useState(''),
    [from, setFrom] = useState(monthStart()),
    [to, setTo] = useState(vientianeToday()),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<ApiError | null>(null);
  const options = insurer ? (parties.data?.insurers ?? []) : (parties.data?.agencies ?? []);
  const formId = useId();
  async function draft(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const s = await api<StatementDetail>('/admin/finance/statements', me, 'POST', {
        kind,
        party: party || options[0]?.id,
        periodStart: from,
        periodEnd: to,
        currency: 'LAK',
      });
      location.hash = '#finance/statement/' + s.id;
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {me.role === 'finance' && (
        <section className="panel" aria-labelledby={formId}>
          <h2 id={formId}>
            {insurer ? t('Draft an insurer statement') : t('Draft a commission statement')}
          </h2>
          <p className="muted">
            {insurer
              ? t(
                  'Net due = premiums collected minus refunds marked refunded in the period. Settlement terms with insurers are PENDING.',
                )
              : t(
                  'Commission = placeholder rate {rate}% of premiums minus refunds in the period. Agency commission terms are PENDING.',
                ).replace('{rate}', String((parties.data?.commissionRateBps ?? 0) / 100))}
          </p>
          <ErrorBox error={error} clear={() => setError(null)} />
          <form className="finance-form" onSubmit={draft}>
            <Field label={insurer ? t('Insurer') : t('Agency')}>
              <select
                value={party || options[0]?.id || ''}
                onChange={(e) => setParty(e.target.value)}
              >
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label={t('Period start')}
              hint={t('At most {n} days.').replace('{n}', String(statementMaxDays))}
            >
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label={t('Period end')}>
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </Field>
            <p className="finance-currency">
              {t('Currency')}: <strong>LAK</strong> · {t('Every amount is in kip.')}
            </p>
            <div className="finance-actions">
              <button className="button primary" disabled={busy || !options.length}>
                {t('Draft statement')}
              </button>
            </div>
          </form>
        </section>
      )}
      <section className="panel" aria-labelledby={formId + '-list'}>
        <h2 id={formId + '-list'}>
          {insurer ? t('Insurer statements') : t('Commission statements')}
        </h2>
        <ErrorBox error={list.error} clear={() => list.setError(null)} />
        <StatementTable list={list.data} link />
      </section>
    </>
  );
}

export function StatementTable({ list, link }: { list: StatementList | null; link: boolean }) {
  if (!list) return <p role="status">{t('Loading…')}</p>;
  if (!list.items.length) return <p>{t('No statements yet.')}</p>;
  return (
    <div className="table-scroll" role="region" aria-label={t('Statements')} tabIndex={0}>
      <table className="finance-table">
        <thead>
          <tr>
            <th scope="col">{t('Reference')}</th>
            <th scope="col">{t('Party')}</th>
            <th scope="col">{t('Period')}</th>
            <th scope="col" className="finance-amount">
              {t('Net')}
            </th>
            <th scope="col">{t('Status')}</th>
          </tr>
        </thead>
        <tbody>
          {list.items.map((s) => (
            <tr key={s.id}>
              <td>
                {link ? <a href={'#finance/statement/' + s.id}>{s.reference}</a> : s.reference}
              </td>
              <td>{s.partyName}</td>
              <td>
                {date(s.periodStart)} – {date(s.periodEnd)}
              </td>
              <td className="finance-amount">{money(s.netMinor, s.currency)}</td>
              <td>
                <StatementStatusBadge status={s.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StatementView({ me, id }: { me: Me; id: string }) {
  const { data, setData, error, setError } = useApi<StatementDetail>(
    me,
    `/admin/finance/statements/${id}`,
  );
  const [busy, setBusy] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);
  const [notice, setNotice] = useState('');
  async function act(action: 'approve' | 'void' | 'settle') {
    setBusy(true);
    setError(null);
    try {
      const next = await api<StatementDetail>(
        `/admin/finance/statements/${id}/action`,
        me,
        'POST',
        {
          action,
        },
      );
      setData(next);
      setNotice(t('Statement {ref} updated. No money moved.').replace('{ref}', next.reference));
      setTimeout(() => status.current?.focus(), 0);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  }
  if (!data)
    return (
      <>
        <ErrorBox error={error} clear={() => setError(null)} />
        {!error && <p role="status">{t('Loading…')}</p>}
      </>
    );
  const insurer = data.kind === 'insurer_settlement';
  const back = insurer ? '#finance/settlements' : '#finance/commissions';
  return (
    <section className="panel" aria-labelledby="finance-statement-title">
      <p>
        <a className="finance-link" href={back}>
          {insurer ? t('Back to insurer statements') : t('Back to commission statements')}
        </a>
      </p>
      <h2 id="finance-statement-title">
        {data.reference} · {data.partyName}
      </h2>
      <ErrorBox error={error} clear={() => setError(null)} />
      {notice && (
        <p className="notice" role="status" tabIndex={-1} ref={status}>
          {notice}
        </p>
      )}
      <dl className="finance-totals">
        <div>
          <dt>{t('Status')}</dt>
          <dd>
            <StatementStatusBadge status={data.status} />
          </dd>
        </div>
        <div>
          <dt>{t('Period')}</dt>
          <dd>
            {date(data.periodStart)} – {date(data.periodEnd)}
          </dd>
        </div>
        <div>
          <dt>{t('Premiums collected')}</dt>
          <dd>{money(data.premiumsMinor, data.currency)}</dd>
        </div>
        <div>
          <dt>{t('Refunds')}</dt>
          <dd>{money(data.refundsMinor, data.currency)}</dd>
        </div>
        {data.rateBps !== null && (
          <div>
            <dt>{t('Commission rate (placeholder)')}</dt>
            <dd>{data.rateBps / 100}%</dd>
          </div>
        )}
        <div>
          <dt>{insurer ? t('Net due to insurer (synthetic)') : t('Commission due (synthetic)')}</dt>
          <dd>{money(data.netMinor, data.currency)}</dd>
        </div>
        <div>
          <dt>{t('Drafted by')}</dt>
          <dd>
            {data.createdByName} · {when(data.createdAt)}
          </dd>
        </div>
        <div>
          <dt>{t('Approved by')}</dt>
          <dd>{data.approvedByName ? `${data.approvedByName} · ${when(data.approvedAt)}` : '—'}</dd>
        </div>
        {data.settlementReference && (
          <div>
            <dt>{t('Simulator reference')}</dt>
            <dd>
              {data.settlementReference} · {data.settledByName}
            </dd>
          </div>
        )}
      </dl>
      <div className="finance-actions">
        {data.canApprove && (
          <button
            type="button"
            className="button primary"
            disabled={busy}
            onClick={() => void act('approve')}
          >
            {t('Approve (second person)')}
          </button>
        )}
        {data.status === 'draft' && !data.canApprove && (
          <span className="muted">
            {t('Waiting for a different finance or admin member to approve.')}
          </span>
        )}
        {me.role === 'finance' && data.status === 'draft' && (
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => void act('void')}
          >
            {t('Void draft')}
          </button>
        )}
        {me.role === 'finance' && data.status === 'approved_by_finance' && (
          <button
            type="button"
            className="button primary"
            disabled={busy}
            onClick={() => void act('settle')}
          >
            {insurer ? t('Mark settled (simulator)') : t('Mark paid (simulator)')}
          </button>
        )}
        {data.status !== 'draft' && data.status !== 'void' && (
          <span className="muted">
            {t('Approved statements are fixed: lines and totals cannot change.')}
          </span>
        )}
      </div>
      <StatementLines lines={data.lines} label={t('Statement lines')} />
    </section>
  );
}
