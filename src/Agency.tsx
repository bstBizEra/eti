import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  ClipboardList,
  Copy,
  FileSpreadsheet,
  Plus,
  ReceiptText,
  UsersRound,
} from 'lucide-react';
import type {
  AgencyApplyResult,
  AgencyCaseItem,
  AgencyEndorsement,
  AgencyEndorsements,
  AgencyStage,
  AgencyWorkspace,
  EndorsementRequestStatus,
  RosterStatus,
} from '../shared/agency';
import type { CaseDetail, Traveller } from '../shared/contracts';
import {
  CountrySelect,
  documentNumberInput,
  ErrorBox,
  Field,
  GenderSelect,
  PageHeading,
} from './components';
import { api, ApiError, date, destinationLabel, money, type Me, dateTime } from './lib';
import { t } from './i18n';
import { KIND_TONE } from './status';
import { isEnabled } from './flags';
import './agency.css';

// Refund and cancel (ADR-040): its own lazy chunk, only while `refund.cancel` is on.
const RefundRequest = lazy(() =>
  import('./refund/RefundRequest').then((m) => ({ default: m.RefundRequest })),
);

// Finance screens (ADR-044): the agency's own approved commission statements, read-only, in
// their own lazy chunk while `finance.console` is on.
const AgencyStatements = lazy(() =>
  import('./finance/AgencyStatements').then((m) => ({ default: m.AgencyStatements })),
);

// ---------------------------------------------------------------------------------------
// Agency workspace (ADR-035, flag `agency.workspace`). The agency home lists this agency's
// own cases by stage, copies a saved roster into a new group draft, asks the insurer for a
// roster change and applies an accepted change as a new case version. Every stage, insurer
// answer and commission figure is SYNTHETIC: nothing here is cover, approval, licence
// verification or money.
// ---------------------------------------------------------------------------------------

const stages: { id: AgencyStage; label: () => string }[] = [
  { id: 'draft', label: () => t('Draft') },
  { id: 'submitted', label: () => t('Submitted') },
  { id: 'awaiting_payment', label: () => t('Awaiting payment') },
  { id: 'paid', label: () => t('Paid (demo)') },
  { id: 'insurer_decision', label: () => t('Insurer decision (demo)') },
];
const stageLabel = (stage: AgencyStage) => stages.find((s) => s.id === stage)!.label();
// Chip colour by state, as src/status.ts: the agency pays next (action); a finished
// demonstration step is grey outlined, never green.
const stageTone: Record<AgencyStage, string> = {
  draft: KIND_TONE.idle,
  submitted: KIND_TONE.waiting,
  awaiting_payment: KIND_TONE.action,
  paid: KIND_TONE.demo,
  insurer_decision: KIND_TONE.demo,
};
const rosterLabel: Record<RosterStatus, () => string> = {
  editable: () => t('Roster editable'),
  locked: () => t('Roster locked with the submitted version'),
  endorsement_pending: () => t('Roster change awaiting the insurer'),
  endorsement_ready: () => t('Roster change accepted (demo) · ready to apply'),
  review_needed: () => t('Roster changed · new TeleTour review needed'),
};
const requestLabel: Record<EndorsementRequestStatus, () => string> = {
  pending: () => t('Awaiting insurer'),
  referred: () => t('Needs information (demo)'),
  accepted: () => t('Accepted (demo)'),
  declined: () => t('Declined (demo)'),
  superseded: () => t('Superseded'),
  applied: () => t('Applied'),
};
const requestTone: Record<EndorsementRequestStatus, string> = {
  pending: KIND_TONE.waiting,
  referred: KIND_TONE.action,
  accepted: KIND_TONE.demo,
  declined: KIND_TONE.blocked,
  superseded: KIND_TONE.idle,
  applied: KIND_TONE.demo,
};
const caseLink = (item: Pick<AgencyCaseItem, 'id' | 'kind'>) =>
  (item.kind === 'group' ? '#tour/' : '#case/') + item.id;
const masked = (value: string) => '•••' + value.slice(-3);

function Tag({ tone, children }: { tone: string; children: string }) {
  return (
    <span className={`badge ${tone}`}>
      <span />
      {children}
    </span>
  );
}

function DemoNote() {
  return (
    <div className="notice agency-demo" role="note">
      <strong>{t('Demonstration only.')}</strong>
      <span>
        {t(
          'Stages, insurer answers and commission figures are synthetic. Nothing here is cover, ministry approval, licence verification or a payment.',
        )}
      </span>
    </div>
  );
}

/** The agency home (replaces the overview while `agency.workspace` is on). */
export function AgencyHome({ me }: { me: Me }) {
  const [data, setData] = useState<AgencyWorkspace | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [stage, setStage] = useState<AgencyStage | 'all'>('all');
  const [kind, setKind] = useState<'all' | 'individual' | 'group'>('all');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [copying, setCopying] = useState<AgencyCaseItem | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    const params = new URLSearchParams({ stage, kind, q: query });
    api<AgencyWorkspace>(`/agency/workspace?${params}`, me, 'GET', undefined, abort.signal)
      .then((result) => {
        setData(result);
        setError(null);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e as ApiError);
      });
    return () => abort.abort();
  }, [me, stage, kind, query]);
  return (
    <div className="agency-desk">
      <PageHeading
        eyebrow={t('AGENCY WORKSPACE · DEMONSTRATION')}
        title={t('Agency home')}
        subtitle={t(
          "Your agency's own trips by stage, group rosters and roster changes. Synthetic data only.",
        )}
        action={
          <a className="button primary" href="#new/tour">
            <Plus size={18} aria-hidden="true" /> {t('New group trip')}
          </a>
        }
      />
      <DemoNote />
      <ErrorBox error={error} clear={() => setError(null)} />
      <nav className="agency-links" aria-label={t('Quick links')}>
        <a href="#new/tour">
          <FileSpreadsheet size={18} aria-hidden="true" />
          {t('Start a group from a manifest')}
        </a>
        <a href="#tele-tour">
          <UsersRound size={18} aria-hidden="true" />
          {t('TeleTour cases')}
        </a>
        <a href="#applications">
          <ClipboardList size={18} aria-hidden="true" />
          {t('All applications')}
        </a>
      </nav>
      <section aria-labelledby="agency-stages-title">
        <h2 id="agency-stages-title" className="agency-section-title">
          {t('Cases by stage')}
        </h2>
        <div className="agency-stages" role="group" aria-label={t('Filter by stage')}>
          <button
            type="button"
            aria-pressed={stage === 'all'}
            className={stage === 'all' ? 'active' : ''}
            onClick={() => setStage('all')}
          >
            <strong>{data?.total ?? '–'}</strong>
            <span>{t('All cases')}</span>
          </button>
          {stages.map((s) => (
            <button
              type="button"
              key={s.id}
              aria-pressed={stage === s.id}
              className={stage === s.id ? 'active' : ''}
              onClick={() => setStage(s.id)}
            >
              <strong>{data?.counts[s.id] ?? '–'}</strong>
              <span>{s.label()}</span>
            </button>
          ))}
        </div>
      </section>
      <div className="agency-grid">
        <section className="agency-cases" aria-labelledby="agency-cases-title">
          <h2 id="agency-cases-title" className="agency-section-title">
            {t('Your cases')}
          </h2>
          <form
            className="agency-filters"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              setQuery(search.trim());
            }}
          >
            <Field label={t('Type')}>
              <select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
                <option value="all">{t('All types')}</option>
                <option value="group">{t('Group')}</option>
                <option value="individual">{t('Individual')}</option>
              </select>
            </Field>
            <Field label={t('Case reference')}>
              <input
                value={search}
                maxLength={40}
                onChange={(event) => setSearch(event.target.value)}
              />
            </Field>
            <button className="button secondary">{t('Search')}</button>
          </form>
          {copying && (
            <CopyRoster
              me={me}
              source={copying}
              onClose={() => setCopying(null)}
              onError={setError}
            />
          )}
          {!data ? (
            <div className="panel loading" role="status">
              {t('Loading agency cases…')}
            </div>
          ) : data.items.length ? (
            <ul className="agency-case-list">
              {data.items.map((item) => (
                <CaseRow
                  key={item.id}
                  item={item}
                  canCopy={item.kind === 'group' && item.travellerCount > 0}
                  onCopy={() => setCopying(item)}
                />
              ))}
            </ul>
          ) : (
            <div className="panel" role="status">
              {t('No cases match these filters.')}
            </div>
          )}
        </section>
        <aside className="agency-side" aria-label={t('Agency status')}>
          {data && <LicenceCard data={data} />}
          {data && <CommissionCard data={data} />}
          {isEnabled(me, 'finance.console') && (
            <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
              <AgencyStatements me={me} />
            </Suspense>
          )}
        </aside>
      </div>
    </div>
  );
}

function CaseRow({
  item,
  canCopy,
  onCopy,
}: {
  item: AgencyCaseItem;
  canCopy: boolean;
  onCopy: () => void;
}) {
  return (
    <li className="panel agency-case">
      <div className="agency-case-head">
        <a href={caseLink(item)} className="agency-case-ref">
          {item.reference}
        </a>
        <Tag tone={stageTone[item.stage]}>{stageLabel(item.stage)}</Tag>
      </div>
      <p className="agency-case-meta">
        {item.kind === 'group' ? t('Group') : t('Individual')} ·{' '}
        {destinationLabel(item.destination)} · {date(item.startDate)} – {date(item.endDate)} ·{' '}
        {item.travellerCount} {item.travellerCount === 1 ? t('traveller') : t('travellers')}
      </p>
      {item.rosterStatus && (
        <p className={`agency-roster ${item.rosterStatus}`}>
          {rosterLabel[item.rosterStatus]()} · {t('roster version')} {item.rosterVersion}
        </p>
      )}
      <div className="agency-case-actions">
        {item.kind === 'group' && item.stage !== 'draft' && (
          <a className="button secondary" href={`#agency/${item.id}`}>
            <UsersRound size={16} aria-hidden="true" /> {t('Roster changes')}
            <span className="visually-hidden"> {item.reference}</span>
          </a>
        )}
        {canCopy && (
          <button type="button" className="button secondary" onClick={onCopy}>
            <Copy size={16} aria-hidden="true" /> {t('Copy roster')}
            <span className="visually-hidden"> {item.reference}</span>
          </button>
        )}
      </div>
    </li>
  );
}

function CopyRoster({
  me,
  source,
  onClose,
  onError,
}: {
  me: Me;
  source: AgencyCaseItem;
  onClose: () => void;
  onError: (e: ApiError) => void;
}) {
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [source.id]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const created = await api<CaseDetail>('/agency/cases', me, 'POST', {
        sourceCaseId: source.id,
        startDate: start,
        endDate: end,
      });
      location.hash = 'tour/' + created.id;
    } catch (e) {
      onError(e as ApiError);
      setBusy(false);
    }
  }
  return (
    <form
      className="panel agency-copy"
      aria-labelledby="agency-copy-title"
      onSubmit={(e) => void submit(e)}
    >
      <h3 id="agency-copy-title" tabIndex={-1} ref={heading}>
        {t('New group trip from the roster of {reference}').replace(
          '{reference}',
          source.reference,
        )}
      </h3>
      <p className="muted">
        {t(
          'The {count} travellers are copied into a new draft with new dates. Add the itinerary and licences before you submit.',
        ).replace('{count}', String(source.travellerCount))}
      </p>
      <div className="form-grid">
        <Field label={t('Start date')}>
          <input type="date" required value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label={t('End date')}>
          <input
            type="date"
            required
            min={start || undefined}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </Field>
      </div>
      <div className="form-actions">
        <button type="button" className="button secondary" onClick={onClose}>
          {t('Cancel')}
        </button>
        <button className="button primary" disabled={busy || !start || !end}>
          {t('Create draft')}
        </button>
      </div>
    </form>
  );
}

function LicenceCard({ data }: { data: AgencyWorkspace }) {
  const { licence } = data;
  return (
    <section className="panel agency-card" aria-labelledby="agency-licence-title">
      <h2 id="agency-licence-title">
        <BadgeCheck size={18} aria-hidden="true" /> {t('Agency licence')}
      </h2>
      <p>
        <Tag tone={licence.status === 'MISSING' ? 'neutral' : 'pending'}>
          {licence.status === 'MISSING'
            ? t('No licence recorded')
            : licence.status === 'UPLOADED_UNVERIFIED'
              ? t('Uploaded · not verified')
              : t('Recorded · not verified')}
        </Tag>
      </p>
      {licence.companyLicenceEnding && (
        <p>
          {t('Company licence ending')} <code>{masked(licence.companyLicenceEnding)}</code>
          {licence.companyLicenceExpiresOn &&
            ` · ${t('expires')} ${date(licence.companyLicenceExpiresOn)}`}
        </p>
      )}
      <p>
        {t('Licence files uploaded')}: {licence.uploadedFiles}
      </p>
      <p className="muted">
        {t(
          'An uploaded or typed licence is not ministry verification. The verification source is not decided yet (ADR-005).',
        )}
      </p>
    </section>
  );
}

function CommissionCard({ data }: { data: AgencyWorkspace }) {
  const { commission } = data;
  return (
    <section className="panel agency-card" aria-labelledby="agency-commission-title">
      <h2 id="agency-commission-title">
        <ReceiptText size={18} aria-hidden="true" /> {t('Commission estimate')}
      </h2>
      <p className="agency-warning">{t('Demonstration · no money moves · rates PENDING')}</p>
      <p className="muted">
        {t(
          'Placeholder rate {rate}% of each paid demonstration premium. No payout is made.',
        ).replace('{rate}', String(commission.rateBps / 100))}
      </p>
      {commission.lines.length ? (
        <>
          <table className="agency-commission">
            <caption className="visually-hidden">{t('Commission estimate per paid case')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('Case')}</th>
                <th scope="col">{t('Paid (demo)')}</th>
                <th scope="col">{t('Estimate')}</th>
              </tr>
            </thead>
            <tbody>
              {commission.lines.slice(0, 20).map((line) => (
                <tr key={line.caseId + line.currency}>
                  <th scope="row">{line.reference}</th>
                  <td>{money(line.paidAmountMinor, line.currency)}</td>
                  <td>{money(line.estimateMinor, line.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {commission.currency && (
            <p>
              <strong>
                {t('Estimated total')}: {money(commission.totalEstimateMinor, commission.currency)}
              </strong>
            </p>
          )}
        </>
      ) : (
        <p>{t('No paid demonstration cases yet.')}</p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------
// Roster changes of one group case (route #agency/<caseId>).
// ---------------------------------------------------------------------------------------

type Row = Pick<Traveller, 'name' | 'nationality' | 'birthDate' | 'documentNumber' | 'gender'>;
const emptyRow = (): Row => ({ name: '', nationality: 'LA', birthDate: '', documentNumber: '' });
const rowKey = (r: Row) => `${r.nationality}|${r.birthDate}|${r.documentNumber}`;

export function AgencyCase({ me, caseId }: { me: Me; caseId: string }) {
  const [data, setData] = useState<AgencyEndorsements | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const [applied, setApplied] = useState<AgencyApplyResult | null>(null);
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const abort = new AbortController();
    api<AgencyEndorsements>(
      `/agency/cases/${caseId}/endorsements`,
      me,
      'GET',
      undefined,
      abort.signal,
    )
      .then(setData)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e as ApiError);
      });
    return () => abort.abort();
  }, [me, caseId, revision]);
  const done = useCallback((message: string) => {
    setNotice(message);
    setRevision((n) => n + 1);
    setTimeout(() => status.current?.focus(), 0);
  }, []);
  return (
    <div className="agency-desk">
      <a href="#overview" className="back-link">
        <ArrowLeft size={17} aria-hidden="true" /> {t('Agency home')}
      </a>
      <PageHeading
        eyebrow={data ? `${data.reference} · ${t('GROUP TRIP')}` : t('GROUP TRIP')}
        title={t('Roster changes')}
        subtitle={t(
          'Ask the insurer to endorse a changed roster, follow the answer and apply an accepted change as a new case version.',
        )}
      />
      <DemoNote />
      <ErrorBox error={error} clear={() => setError(null)} />
      {notice && (
        <p className="notice agency-done" role="status" tabIndex={-1} ref={status}>
          {notice}
        </p>
      )}
      {applied && (
        <div className="panel agency-next">
          <h2>{t('Next steps for the new version')}</h2>
          <ol>
            <li>
              {t(
                'Submit a new TeleTour version for Tourism and Public Security review. The earlier approval does not apply to the changed roster.',
              )}
            </li>
            <li>
              {t(
                'Then request a new demonstration quote. The earlier payment stays with the earlier version; premium adjustment rules are PENDING.',
              )}
            </li>
          </ol>
          <a className="button primary" href={`#tour/${applied.caseId}`}>
            {t('Open TeleTour')}
          </a>
        </div>
      )}
      {!data ? (
        !error && (
          <div className="panel loading" role="status">
            {t('Loading roster changes…')}
          </div>
        )
      ) : (
        <>
          <section className="panel" aria-labelledby="agency-roster-title">
            <div className="section-title">
              <h2 id="agency-roster-title">{t('Current roster')}</h2>
              <span className="muted">
                {t('Case version')} {data.caseVersion} · {t('roster version')} {data.rosterVersion}
              </span>
            </div>
            {data.reviewRequired && (
              <p className="agency-warning">
                {t(
                  'This roster was changed by an applied endorsement. Submit a new TeleTour version for review before a new demonstration quote.',
                )}{' '}
                <a href={`#tour/${data.caseId}`}>{t('Open TeleTour')}</a>
              </p>
            )}
            <ul className="agency-roster-list">
              {data.travellers.map((row) => (
                <li key={rowKey(row)}>
                  <strong>{row.name}</strong>
                  <span className="muted">
                    {row.nationality} · {t('document')} {masked(row.documentNumber)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="agency-requests-title">
            <h2 id="agency-requests-title" className="agency-section-title">
              {t('Change requests')}
            </h2>
            {data.requests.length ? (
              <ul className="agency-requests">
                {data.requests.map((request) => (
                  <RequestItem
                    key={request.id}
                    me={me}
                    request={request}
                    caseVersion={data.caseVersion}
                    onApplied={(result) => {
                      setApplied(result);
                      done(
                        t(
                          'Change applied (demonstration) as case version {n}. No cover is bound and no policy is issued.',
                        ).replace('{n}', String(result.caseVersion)),
                      );
                    }}
                    onError={setError}
                  />
                ))}
              </ul>
            ) : (
              <div className="panel">{t('No roster change has been requested.')}</div>
            )}
          </section>
          {data.blocked === null ? (
            <ProposeChange
              key={`${data.caseVersion}:${data.requests.length}`}
              me={me}
              data={data}
              onSent={() => done(t('Change sent to the insurer (demonstration).'))}
              onError={setError}
            />
          ) : (
            <div className="panel" role="status">
              {data.blocked === 'ROLE'
                ? t('Only a submitter in this agency can ask for or apply a roster change.')
                : data.blocked === 'NOT_BOUND'
                  ? t(
                      'A roster change can be asked only for a paid group version with an insurer task.',
                    )
                  : t(
                      'A roster change can be asked once the insurer has accepted the case (demonstration).',
                    )}
            </div>
          )}
          {isEnabled(me, 'refund.cancel') && (
            <Suspense
              fallback={
                <div className="panel loading" role="status">
                  {t('Loading…')}
                </div>
              }
            >
              <RefundRequest me={me} caseId={caseId} variant="agency" />
            </Suspense>
          )}
        </>
      )}
    </div>
  );
}

function RequestItem({
  me,
  request,
  caseVersion,
  onApplied,
  onError,
}: {
  me: Me;
  request: AgencyEndorsement;
  caseVersion: number;
  onApplied: (result: AgencyApplyResult) => void;
  onError: (e: ApiError) => void;
}) {
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const key = useRef(crypto.randomUUID());
  const checkHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (checking) checkHeading.current?.focus();
  }, [checking]);
  async function apply() {
    setBusy(true);
    try {
      onApplied(
        await api<AgencyApplyResult>(`/agency/endorsements/${request.id}/apply`, me, 'POST', {
          expectedCaseVersion: caseVersion,
          idempotencyKey: key.current,
        }),
      );
    } catch (e) {
      onError(e as ApiError);
      setBusy(false);
    }
  }
  return (
    <li className="panel agency-request">
      <div className="agency-case-head">
        <h3>{t('Change version {n}').replace('{n}', String(request.setVersion))}</h3>
        <Tag tone={requestTone[request.status]}>{requestLabel[request.status]()}</Tag>
      </div>
      <p>
        {t('Roster change: {from} → {to} travellers')
          .replace('{from}', String(request.previousTravellerCount))
          .replace('{to}', String(request.travellerCount))}{' '}
        · {t('sent')} {dateTime(request.createdAt)}
      </p>
      {request.added.length > 0 && (
        <p>
          {t('Added')}: {request.added.join(', ')}
        </p>
      )}
      {request.removed.length > 0 && (
        <p>
          {t('Removed')}: {request.removed.join(', ')}
        </p>
      )}
      {request.reason && (
        <p className="agency-reason">
          {t("Insurer's reason")}: {request.reason}
        </p>
      )}
      {request.status === 'superseded' && (
        <p className="muted">{t('A newer request replaced this one before a decision.')}</p>
      )}
      {request.appliedAt && (
        <p className="muted">
          {t('Applied')} {dateTime(request.appliedAt)}
        </p>
      )}
      {request.canApply &&
        (checking ? (
          <section className="agency-check" aria-labelledby={`check-${request.id}`}>
            <h4 id={`check-${request.id}`} tabIndex={-1} ref={checkHeading}>
              {t('Check before you apply')}
            </h4>
            <p>
              {t(
                'This makes the accepted roster the case roster as a new, immutable case version {n}. The earlier quote, payment, insurer bind and TeleTour approval stay with the earlier version and are not reused.',
              ).replace('{n}', String(caseVersion + 1))}
            </p>
            <p>
              {t('Insured set hash')} <code className="agency-hash">{request.insuredHash}</code>
            </p>
            <div className="form-actions">
              <button type="button" className="button secondary" onClick={() => setChecking(false)}>
                {t('Back')}
              </button>
              <button
                type="button"
                className="button primary"
                disabled={busy}
                onClick={() => void apply()}
              >
                {busy ? t('Applying…') : t('Apply as new version')}
              </button>
            </div>
          </section>
        ) : (
          <button type="button" className="button primary" onClick={() => setChecking(true)}>
            {t('Apply accepted change')}
          </button>
        ))}
    </li>
  );
}

function ProposeChange({
  me,
  data,
  onSent,
  onError,
}: {
  me: Me;
  data: AgencyEndorsements;
  onSent: () => void;
  onError: (e: ApiError) => void;
}) {
  const [kept, setKept] = useState<Set<string>>(() => new Set(data.travellers.map(rowKey)));
  const [added, setAdded] = useState<Row[]>([]);
  const [draft, setDraft] = useState<Row>(emptyRow);
  const [csv, setCsv] = useState('');
  const [csvResult, setCsvResult] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef(crypto.randomUUID());
  const roster = [...data.travellers.filter((r) => kept.has(rowKey(r))), ...added];
  const changed =
    roster.length !== data.travellers.length || added.length > 0 || roster.length === 0;
  const draftReady =
    draft.name.trim().length >= 2 &&
    /^[A-Z]{2}$/.test(draft.nationality) &&
    !!draft.birthDate &&
    draft.documentNumber.trim().length >= 3;
  async function parse() {
    try {
      const result = await api<{ rows: Row[]; errorCount: number }>(
        '/agency/manifest',
        me,
        'POST',
        { csv },
      );
      setAdded((rows) => [...rows, ...result.rows]);
      setCsvResult(
        t('{rows} rows added · {errors} rows with errors')
          .replace('{rows}', String(result.rows.length))
          .replace('{errors}', String(result.errorCount)),
      );
      setCsv('');
    } catch (e) {
      onError(e as ApiError);
    }
  }
  async function send(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await api(`/agency/cases/${data.caseId}/endorsements`, me, 'POST', {
        travellers: roster,
        idempotencyKey: key.current,
      });
      onSent();
    } catch (e) {
      onError(e as ApiError);
      setBusy(false);
    }
  }
  return (
    <form
      className="panel agency-propose"
      aria-labelledby="agency-propose-title"
      onSubmit={(e) => void send(e)}
    >
      <h2 id="agency-propose-title">{t('Ask for a roster change')}</h2>
      <p className="muted">
        {t(
          'The insurer sees counts and a hash, not names. A new request replaces an undecided older one.',
        )}
      </p>
      <fieldset className="agency-keep">
        <legend>{t('Keep on the roster')}</legend>
        {data.travellers.map((row) => {
          const k = rowKey(row);
          return (
            <label key={k} className="agency-check-row">
              <input
                type="checkbox"
                checked={kept.has(k)}
                onChange={(e) =>
                  setKept((set) => {
                    const next = new Set(set);
                    if (e.target.checked) next.add(k);
                    else next.delete(k);
                    return next;
                  })
                }
              />
              <span>
                {row.name} <span className="muted">· {masked(row.documentNumber)}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
      {added.length > 0 && (
        <div>
          <h3>{t('Travellers to add')}</h3>
          <ul className="agency-roster-list">
            {added.map((row, index) => (
              <li key={rowKey(row) + index}>
                <strong>{row.name}</strong>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setAdded((rows) => rows.filter((_, i) => i !== index))}
                >
                  {t('Remove')}
                  <span className="visually-hidden"> {row.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <fieldset className="agency-add">
        <legend>{t('Add a traveller')}</legend>
        <div className="form-grid">
          <Field label={t('Full name')}>
            <input
              value={draft.name}
              autoComplete="off"
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </Field>
          <Field label={t('Nationality')}>
            <CountrySelect
              value={draft.nationality}
              onChange={(nationality) => setDraft({ ...draft, nationality })}
            />
          </Field>
          <Field label={t('Birth date')}>
            <input
              type="date"
              value={draft.birthDate}
              min="1900-01-01"
              max={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setDraft({ ...draft, birthDate: e.target.value })}
            />
          </Field>
          <Field label={t('Document number')}>
            <input
              value={draft.documentNumber}
              autoComplete="off"
              autoCapitalize="characters"
              onChange={(e) =>
                setDraft({ ...draft, documentNumber: documentNumberInput(e.target.value) })
              }
            />
          </Field>
          <Field label={t('Gender')}>
            <GenderSelect
              value={draft.gender}
              onChange={(gender) => setDraft({ ...draft, gender })}
            />
          </Field>
        </div>
        <button
          type="button"
          className="button secondary"
          disabled={!draftReady}
          onClick={() => {
            setAdded((rows) => [...rows, { ...draft, name: draft.name.trim() }]);
            setDraft(emptyRow());
          }}
        >
          <Plus size={16} aria-hidden="true" /> {t('Add to the proposed roster')}
        </button>
      </fieldset>
      <details className="agency-csv">
        <summary>{t('Add travellers from a CSV manifest')}</summary>
        <Field
          label={t('Manifest CSV')}
          hint={t(
            'Columns: name, nationality, birthDate, documentNumber, gender (M, F or X, optional). Nothing is saved until you send.',
          )}
        >
          <textarea rows={4} value={csv} onChange={(e) => setCsv(e.target.value)} />
        </Field>
        <button
          type="button"
          className="button secondary"
          disabled={!csv.trim()}
          onClick={() => void parse()}
        >
          {t('Read manifest')}
        </button>
        {csvResult && <p role="status">{csvResult}</p>}
      </details>
      <p className="agency-summary" aria-live="polite">
        {t('Proposed roster: {to} travellers (now {from})')
          .replace('{to}', String(roster.length))
          .replace('{from}', String(data.travellers.length))}
      </p>
      <button className="button primary" disabled={busy || !changed || roster.length === 0}>
        {busy ? t('Sending…') : t('Send change to the insurer')}
      </button>
    </form>
  );
}
