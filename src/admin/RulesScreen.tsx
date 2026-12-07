// Rules as configuration (ADR-039). A separate lazy chunk inside the admin console, shown
// only when `rules.config` is on. Every value is a synthetic placeholder, not signed terms
// with the Ministry of Finance or any insurer; approving here moves no money and gives no
// cover. The API, RLS and the database trigger enforce author-only edits and four-eyes.
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, ApiError, type Me } from '../lib';
import { ErrorBox, PageHeading } from '../components';
import { t } from '../i18n';
import {
  estimateRefund,
  ruleApproverRoles,
  ruleAuthorRoles,
  ruleBodySchemas,
  ruleKinds,
  type ClaimTypes,
  type GopThresholds,
  type RefundTable,
  type RuleBody,
  type RuleDiff,
  type RuleKind,
  type RuleStatus,
  type RuleVersion,
  type RuleVersionList,
} from '../../shared/rules';

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Vientiane',
      })
    : '–';
const kindName = (kind: RuleKind) =>
  t(
    {
      refund_table: 'Refund table',
      claim_types: 'Claim types and documents',
      gop_thresholds: 'Guarantee of payment thresholds',
    }[kind],
  );
const statusName = (status: RuleStatus) =>
  t(
    {
      draft: 'Draft',
      submitted: 'Awaiting decision',
      approved: 'Approved · active',
      rejected: 'Rejected',
      retired: 'Retired',
    }[status],
  );
const statusTone: Record<RuleStatus, string> = {
  draft: 'neutral',
  submitted: 'pending',
  approved: 'success',
  rejected: 'danger',
  retired: 'neutral',
};
function Status({ status }: { status: RuleStatus }) {
  return (
    <span className={`badge ${statusTone[status]}`}>
      <span />
      {statusName(status)}
    </span>
  );
}

/** "bands[1].percent" → "Band 2 · Refund %" for the diff table. */
function fieldName(path: string) {
  const words: Record<string, string> = {
    bands: 'Band',
    minDaysBefore: 'Days before travel (at least)',
    percent: 'Refund %',
    afterStartPercent: 'Refund % on or after the start date',
    permitRejectionPercent: 'Refund % when the permit is rejected',
    types: 'Claim type',
    code: 'Code',
    label: 'Name',
    requiredDocuments: 'Document',
    maxDaysToFile: 'Days to file a claim',
    currency: 'Currency',
    autoReviewBelow: 'Standard queue below (LAK)',
    seniorReviewAbove: 'Senior review from (LAK)',
    decisionSlaHours: 'Decision target (hours)',
    emergencySlaHours: 'Emergency decision target (hours)',
  };
  return path
    .split('.')
    .flatMap((part) => {
      const m = part.match(/^(\w+)((?:\[\d+\])*)$/);
      if (!m) return [part];
      const indexes = [...m[2].matchAll(/\[(\d+)\]/g)].map((x) => Number(x[1]) + 1);
      return [[t(words[m[1]] ?? m[1]), ...indexes].join(' ')];
    })
    .join(' · ');
}
const show = (value: unknown) =>
  value === null || value === undefined
    ? '–'
    : Array.isArray(value)
      ? value.join(', ')
      : String(value);

export function RulesScreen({ me }: { me: Me }) {
  const [kind, setKind] = useState<RuleKind>('refund_table'),
    [list, setList] = useState<RuleVersion[] | null>(null),
    [selected, setSelected] = useState<string | null>(null),
    [error, setError] = useState<ApiError | null>(null),
    [notice, setNotice] = useState(''),
    [working, setWorking] = useState(false),
    [revision, setRevision] = useState(0);
  const author = (ruleAuthorRoles as readonly string[]).includes(me.role);
  useEffect(() => {
    const abort = new AbortController();
    api<RuleVersionList>('/admin/rules', me, 'GET', undefined, abort.signal)
      .then((r) => setList(r.items))
      .catch((e) => {
        if (!abort.signal.aborted) setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
      });
    return () => abort.abort();
  }, [me.userId, me.tenantId, revision]);
  const versions = list?.filter((v) => v.kind === kind) ?? [];
  const active = versions.find((v) => v.status === 'approved');
  const current = versions.find((v) => v.id === selected) ?? null;

  async function run(method: string, path: string, body: unknown, done: string) {
    setWorking(true);
    setNotice('');
    setError(null);
    try {
      const result = await api<RuleVersion>(path, me, method, body);
      setNotice(done);
      setSelected(result.id);
      setRevision((n) => n + 1);
      return true;
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
      return false;
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="rules-screen">
      <PageHeading
        eyebrow={t('ETRAVEL OPERATIONS')}
        title={t('Rules')}
        subtitle={t(
          'Versioned refund, claim and guarantee-of-payment rules. A different admin or finance member approves each version.',
        )}
      />
      <div className="rules-placeholder" role="note">
        <strong>{t('Synthetic placeholder values, not signed terms')}</strong>
        <span>
          {t(
            'No refund, claim or guarantee-of-payment terms are agreed with the Ministry of Finance or any insurer. Approving a version records a demonstration decision only: it moves no money and gives no cover.',
          )}
        </span>
      </div>
      <ErrorBox error={error} clear={() => setError(null)} />
      <p className="admin-notice" role="status">
        {notice}
      </p>
      <div className="rules-kinds" role="group" aria-label={t('Rule kind')}>
        {ruleKinds.map((k) => (
          <button
            key={k}
            type="button"
            className={'button ' + (k === kind ? 'primary' : 'secondary')}
            aria-pressed={k === kind}
            onClick={() => {
              setKind(k);
              setSelected(null);
              setNotice('');
            }}
          >
            {kindName(k)}
          </button>
        ))}
      </div>

      <section className="panel" aria-labelledby="rules-active-heading">
        <h2 id="rules-active-heading">
          {t('Active version')} · {kindName(kind)}
        </h2>
        {!list && !error && <p role="status">{t('Loading…')}</p>}
        {list &&
          (active ? (
            <p>
              {t('Version')} {active.version} · {t('approved')} {when(active.decidedAt)} ·{' '}
              {active.decidedByName}
            </p>
          ) : (
            <p>
              {t(
                'No version is approved yet. Other roles see the synthetic default values until one is.',
              )}
            </p>
          ))}
      </section>

      <section className="panel admin-table-panel" aria-labelledby="rules-history-heading">
        <h2 id="rules-history-heading">{t('Version history')}</h2>
        {author && (
          <button
            type="button"
            className="button secondary rules-new"
            disabled={working}
            onClick={() =>
              void run(
                'POST',
                '/admin/rules',
                { kind },
                t('New draft created from the synthetic default.'),
              )
            }
          >
            <Plus size={18} /> {t('New draft from the synthetic default')}
          </button>
        )}
        {list && (
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label={t('Rule versions table')}
          >
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">{t('Version')}</th>
                  <th scope="col">{t('Status')}</th>
                  <th scope="col">{t('Author')}</th>
                  <th scope="col">{t('Last change')}</th>
                  <th scope="col">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {versions.map((v) => (
                  <tr key={v.id} aria-current={v.id === selected ? 'true' : undefined}>
                    <td>
                      {v.version}
                      {v.note && <div className="muted">{v.note}</div>}
                    </td>
                    <td>
                      <Status status={v.status} />
                    </td>
                    <td>{v.createdByName}</td>
                    <td>{when(v.retiredAt ?? v.decidedAt ?? v.submittedAt ?? v.updatedAt)}</td>
                    <td>
                      <button
                        type="button"
                        className="button secondary"
                        aria-label={`${t('Open version')} ${v.version}`}
                        onClick={() => {
                          setSelected(v.id);
                          setNotice('');
                        }}
                      >
                        {t('Open')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {current && (
        <VersionPanel
          key={current.id + ':' + current.revision + ':' + current.status}
          me={me}
          version={current}
          working={working}
          run={run}
        />
      )}
      {versions.length >= 2 && (
        // A new version resets the comparison to active (or oldest) against the newest.
        <Compare
          key={kind + versions.map((v) => v.id).join()}
          me={me}
          versions={versions}
          kind={kind}
        />
      )}
    </div>
  );
}

type Run = (method: string, path: string, body: unknown, done: string) => Promise<boolean>;

function VersionPanel({
  me,
  version: v,
  working,
  run,
}: {
  me: Me;
  version: RuleVersion;
  working: boolean;
  run: Run;
}) {
  const [body, setBody] = useState<RuleBody>(v.body),
    [note, setNote] = useState(v.note ?? ''),
    [reason, setReason] = useState('');
  const reasonId = useId();
  const author = (ruleAuthorRoles as readonly string[]).includes(me.role);
  const approver = (ruleApproverRoles as readonly string[]).includes(me.role);
  const own = v.createdById === me.userId || v.submittedById === me.userId;
  const editable = v.status === 'draft' && v.createdById === me.userId && author;
  const check = ruleBodySchemas[v.kind].safeParse(body);
  const dirty = JSON.stringify(body) !== JSON.stringify(v.body) || note !== (v.note ?? '');
  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(
      'PUT',
      `/admin/rules/${v.id}`,
      { body, note: note.trim() || null, expectedRevision: v.revision },
      t('Draft saved.'),
    );
  };
  return (
    <section className="panel" aria-labelledby="rules-version-heading">
      <h2 id="rules-version-heading">
        {t('Version')} {v.version} · {kindName(v.kind)}
      </h2>
      <dl className="admin-facts">
        <div>
          <dt>{t('Status')}</dt>
          <dd>
            <Status status={v.status} />
          </dd>
        </div>
        <div>
          <dt>{t('Author')}</dt>
          <dd>{v.createdByName}</dd>
        </div>
        <div>
          <dt>{t('Submitted')}</dt>
          <dd>{v.submittedAt ? `${when(v.submittedAt)} · ${v.submittedByName}` : '–'}</dd>
        </div>
        <div>
          <dt>{t('Decision')}</dt>
          <dd>{v.decidedAt ? `${when(v.decidedAt)} · ${v.decidedByName}` : '–'}</dd>
        </div>
        {v.decisionReason && (
          <div>
            <dt>{t('Reason')}</dt>
            <dd>{v.decisionReason}</dd>
          </div>
        )}
      </dl>
      {editable ? (
        <form className="rules-editor" onSubmit={save} aria-label={t('Edit draft')}>
          {v.kind === 'refund_table' && (
            <RefundEditor value={body as RefundTable} onChange={setBody} />
          )}
          {v.kind === 'claim_types' && (
            <ClaimEditor value={body as ClaimTypes} onChange={setBody} />
          )}
          {v.kind === 'gop_thresholds' && (
            <GopEditor value={body as GopThresholds} onChange={setBody} />
          )}
          <label className="field">
            <span>{t('Change note (optional)')}</span>
            <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </label>
          {!check.success && (
            <div className="error-banner" role="alert">
              <div>
                <strong>{t('Fix these values before saving:')}</strong>
                <ul>
                  {check.error.issues.map((i) => (
                    <li key={i.path.join('.') + i.message}>
                      {fieldName(
                        i.path
                          .map((p, n) =>
                            typeof p === 'number' ? `[${p}]` : (n ? '.' : '') + String(p),
                          )
                          .join(''),
                      ) || t('Rule')}
                      : {i.message}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
          <div className="admin-actions">
            <button className="button primary" disabled={working || !dirty || !check.success}>
              {t('Save draft')}
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={working || dirty}
              onClick={() =>
                void run(
                  'POST',
                  `/admin/rules/${v.id}/submit`,
                  {},
                  t('Submitted. A different admin or finance member decides.'),
                )
              }
            >
              {t('Submit for approval')}
            </button>
          </div>
          {dirty && <p className="fineprint">{t('Save your changes before submitting.')}</p>}
        </form>
      ) : (
        <RuleView kind={v.kind} body={v.body} />
      )}
      {v.status === 'draft' && !editable && (
        <p className="fineprint">{t('Only the author can edit and submit this draft.')}</p>
      )}
      {v.status === 'submitted' &&
        (approver && !own ? (
          <form
            className="rules-decision"
            onSubmit={(e) => e.preventDefault()}
            aria-label={t('Decide this version')}
          >
            <label className="field" htmlFor={reasonId}>
              <span>{t('Reason (required to reject)')}</span>
              <textarea
                id={reasonId}
                value={reason}
                rows={2}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <div className="admin-actions">
              <button
                type="button"
                className="button primary"
                disabled={working}
                onClick={() =>
                  void run(
                    'POST',
                    `/admin/rules/${v.id}/decision`,
                    { approve: true, ...(reason.trim() ? { reason: reason.trim() } : {}) },
                    t('Version approved. It is now the active version.'),
                  )
                }
              >
                {t('Approve version')} {v.version}
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={working || reason.trim().length < 10}
                onClick={() =>
                  void run(
                    'POST',
                    `/admin/rules/${v.id}/decision`,
                    { approve: false, reason: reason.trim() },
                    t('Version rejected.'),
                  )
                }
              >
                {t('Reject')}
              </button>
            </div>
          </form>
        ) : (
          <p className="fineprint">
            {own
              ? t(
                  'You wrote or submitted this version. A different admin or finance member must decide.',
                )
              : t('An admin or finance member who did not write this version decides.')}
          </p>
        ))}
      {author && v.status !== 'draft' && (
        <div className="admin-actions rules-copy">
          <button
            type="button"
            className="button secondary"
            disabled={working}
            onClick={() =>
              void run(
                'POST',
                '/admin/rules',
                { kind: v.kind, fromVersionId: v.id },
                t('New draft created from this version.'),
              )
            }
          >
            {t('Start a new draft from this version')}
          </button>
        </div>
      )}
      {v.kind === 'refund_table' && check.success && <RefundPreview table={body as RefundTable} />}
      <details className="rules-json">
        <summary>{t('Technical view (read-only JSON)')}</summary>
        <pre>{JSON.stringify(v.body, null, 2)}</pre>
      </details>
    </section>
  );
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={Number.isFinite(value) ? value : ''}
        onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))}
      />
    </label>
  );
}

function RefundEditor({
  value,
  onChange,
}: {
  value: RefundTable;
  onChange: (v: RefundTable) => void;
}) {
  const setBand = (i: number, patch: Partial<RefundTable['bands'][number]>) =>
    onChange({ ...value, bands: value.bands.map((b, n) => (n === i ? { ...b, ...patch } : b)) });
  return (
    <>
      <fieldset className="rules-group">
        <legend>{t('Cancellation before the start date')}</legend>
        <p className="fineprint">
          {t(
            'List bands from the most days before travel to the fewest. The last band starts at 1 day.',
          )}
        </p>
        {value.bands.map((b, i) => (
          <div className="rules-row" key={i}>
            <NumberField
              label={`${t('Band')} ${i + 1} · ${t('Days before travel (at least)')}`}
              value={b.minDaysBefore}
              min={1}
              max={365}
              onChange={(n) => setBand(i, { minDaysBefore: n })}
            />
            <NumberField
              label={`${t('Band')} ${i + 1} · ${t('Refund %')}`}
              value={b.percent}
              min={0}
              max={100}
              onChange={(n) => setBand(i, { percent: n })}
            />
            <button
              type="button"
              className="button secondary"
              aria-label={`${t('Remove band')} ${i + 1}`}
              disabled={value.bands.length === 1}
              onClick={() => onChange({ ...value, bands: value.bands.filter((_, n) => n !== i) })}
            >
              <Trash2 size={18} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="button secondary"
          disabled={value.bands.length >= 10}
          onClick={() =>
            onChange({ ...value, bands: [...value.bands, { minDaysBefore: 1, percent: 0 }] })
          }
        >
          <Plus size={18} /> {t('Add band')}
        </button>
      </fieldset>
      <div className="rules-row">
        <NumberField
          label={t('Refund % on or after the start date')}
          value={value.afterStartPercent}
          min={0}
          max={100}
          onChange={(n) => onChange({ ...value, afterStartPercent: n })}
        />
        <NumberField
          label={t('Refund % when the permit is rejected')}
          value={value.permitRejectionPercent}
          min={0}
          max={100}
          onChange={(n) => onChange({ ...value, permitRejectionPercent: n })}
        />
      </div>
    </>
  );
}

function ClaimEditor({
  value,
  onChange,
}: {
  value: ClaimTypes;
  onChange: (v: ClaimTypes) => void;
}) {
  const setType = (i: number, patch: Partial<ClaimTypes['types'][number]>) =>
    onChange({ types: value.types.map((c, n) => (n === i ? { ...c, ...patch } : c)) });
  return (
    <>
      {value.types.map((c, i) => (
        <fieldset className="rules-group" key={i}>
          <legend>
            {t('Claim type')} {i + 1}: {c.label}
          </legend>
          <div className="rules-row">
            <label className="field">
              <span>{t('Name')}</span>
              <input
                value={c.label}
                maxLength={120}
                onChange={(e) => setType(i, { label: e.target.value })}
              />
            </label>
            <label className="field">
              <span>{t('Code')}</span>
              <input
                value={c.code}
                maxLength={40}
                autoCapitalize="none"
                spellCheck={false}
                onChange={(e) => setType(i, { code: e.target.value })}
              />
            </label>
            <NumberField
              label={t('Days to file a claim')}
              value={c.maxDaysToFile}
              min={1}
              max={730}
              onChange={(n) => setType(i, { maxDaysToFile: n })}
            />
          </div>
          <label className="field">
            <span>{t('Required documents, one per line')}</span>
            <textarea
              rows={Math.max(3, c.requiredDocuments.length + 1)}
              value={c.requiredDocuments.join('\n')}
              onChange={(e) =>
                setType(i, {
                  requiredDocuments: e.target.value.split('\n').filter(
                    (line, n, all) =>
                      // Keep a trailing empty line while typing; drop other blanks.
                      line.trim() !== '' || n === all.length - 1,
                  ),
                })
              }
              onBlur={() =>
                setType(i, { requiredDocuments: c.requiredDocuments.filter((d) => d.trim()) })
              }
            />
          </label>
          <button
            type="button"
            className="button secondary"
            disabled={value.types.length === 1}
            onClick={() => onChange({ types: value.types.filter((_, n) => n !== i) })}
          >
            <Trash2 size={18} /> {t('Remove claim type')} {i + 1}
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        className="button secondary"
        disabled={value.types.length >= 20}
        onClick={() =>
          onChange({
            types: [
              ...value.types,
              {
                code: `new_type_${value.types.length + 1}`,
                label: t('New claim type'),
                requiredDocuments: [t('Claim form')],
                maxDaysToFile: 30,
              },
            ],
          })
        }
      >
        <Plus size={18} /> {t('Add claim type')}
      </button>
    </>
  );
}

function GopEditor({
  value,
  onChange,
}: {
  value: GopThresholds;
  onChange: (v: GopThresholds) => void;
}) {
  const set = (patch: Partial<GopThresholds>) => onChange({ ...value, ...patch });
  return (
    <div className="rules-row">
      <NumberField
        label={t('Standard queue below (LAK)')}
        value={value.autoReviewBelow}
        min={0}
        onChange={(n) => set({ autoReviewBelow: n })}
      />
      <NumberField
        label={t('Senior review from (LAK)')}
        value={value.seniorReviewAbove}
        min={1}
        onChange={(n) => set({ seniorReviewAbove: n })}
      />
      <NumberField
        label={t('Decision target (hours)')}
        value={value.decisionSlaHours}
        min={1}
        max={168}
        onChange={(n) => set({ decisionSlaHours: n })}
      />
      <NumberField
        label={t('Emergency decision target (hours)')}
        value={value.emergencySlaHours}
        min={1}
        max={48}
        onChange={(n) => set({ emergencySlaHours: n })}
      />
    </div>
  );
}

/** Read-only view of a version's values: a table per kind, never raw JSON. */
function RuleView({ kind, body }: { kind: RuleKind; body: RuleBody }) {
  let rows: [string, string][];
  if (kind === 'refund_table') {
    const r = body as RefundTable;
    rows = [
      ...r.bands.map(
        (b) =>
          [
            `${t('Cancelled at least')} ${b.minDaysBefore} ${t('days before travel')}`,
            `${b.percent} %`,
          ] as [string, string],
      ),
      [t('Refund % on or after the start date'), `${r.afterStartPercent} %`],
      [t('Refund % when the permit is rejected'), `${r.permitRejectionPercent} %`],
    ];
  } else if (kind === 'claim_types') {
    rows = (body as ClaimTypes).types.map((c) => [
      `${c.label} (${c.code}) · ${c.maxDaysToFile} ${t('days to file')}`,
      c.requiredDocuments.join(' · '),
    ]);
  } else {
    const g = body as GopThresholds;
    rows = [
      [`${t('Standard queue below')} (${g.currency})`, g.autoReviewBelow.toLocaleString('en-US')],
      [`${t('Senior review from')} (${g.currency})`, g.seniorReviewAbove.toLocaleString('en-US')],
      [t('Decision target (hours)'), String(g.decisionSlaHours)],
      [t('Emergency decision target (hours)'), String(g.emergencySlaHours)],
    ];
  }
  return (
    <dl className="rules-view">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Tries the table on a sample premium; the shared helper later steps use (ADR-039). */
function RefundPreview({ table }: { table: RefundTable }) {
  const [start, setStart] = useState('2027-03-01'),
    [cancel, setCancel] = useState('2027-02-10'),
    [permit, setPermit] = useState(false);
  let result = '';
  try {
    const e = estimateRefund(table, {
      premium: 100,
      travelStart: start,
      cancelledOn: cancel,
      reason: permit ? 'permit_rejected' : 'traveller_cancel',
    });
    result = t('{percent} % of the premium ({days} days before the start date)')
      .replace('{percent}', String(e.percent))
      .replace('{days}', String(e.daysBefore));
  } catch {
    result = t('Enter two valid dates.');
  }
  return (
    <fieldset className="rules-group rules-preview">
      <legend>{t('Try the table (estimate only)')}</legend>
      <div className="rules-row">
        <label className="field">
          <span>{t('Travel start date')}</span>
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('Cancelled on')}</span>
          <input type="date" value={cancel} onChange={(e) => setCancel(e.target.value)} />
        </label>
        <label className="rules-check">
          <input type="checkbox" checked={permit} onChange={(e) => setPermit(e.target.checked)} />
          <span>{t('The permit was rejected')}</span>
        </label>
      </div>
      <p role="status">
        <strong>{result}</strong> · {t('Synthetic estimate, not a refund decision or payment.')}
      </p>
    </fieldset>
  );
}

function Compare({ me, versions, kind }: { me: Me; versions: RuleVersion[]; kind: RuleKind }) {
  const active = versions.find((v) => v.status === 'approved');
  const [from, setFrom] = useState((active ?? versions[versions.length - 1]).id),
    [to, setTo] = useState(versions[0].id === from ? versions[1].id : versions[0].id),
    [diff, setDiff] = useState<RuleDiff | null>(null),
    [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    setDiff(null);
    api<RuleDiff>(
      `/admin/rules/diff?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      me,
      'GET',
      undefined,
      abort.signal,
    )
      .then(setDiff)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
      });
    return () => abort.abort();
  }, [from, to, kind, versions.map((v) => `${v.id}:${v.revision}:${v.status}`).join()]);
  const pick = (value: string, set: (id: string) => void, name: string) => (
    <label className="field">
      <span>{name}</span>
      <select value={value} onChange={(e) => set(e.target.value)}>
        {versions.map((v) => (
          <option key={v.id} value={v.id}>
            {t('Version')} {v.version} · {statusName(v.status)}
          </option>
        ))}
      </select>
    </label>
  );
  const a = versions.find((v) => v.id === from),
    b = versions.find((v) => v.id === to);
  return (
    <section className="panel admin-table-panel" aria-labelledby="rules-compare-heading">
      <h2 id="rules-compare-heading">{t('Compare versions')}</h2>
      <ErrorBox error={error} clear={() => setError(null)} />
      <div className="rules-row">
        {pick(from, setFrom, t('Left version'))}
        {pick(to, setTo, t('Right version'))}
      </div>
      {diff &&
        (diff.changes.length === 0 ? (
          <p>{t('These versions have the same values.')}</p>
        ) : (
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label={t('Differences table')}
          >
            <table className="admin-table rules-diff">
              <thead>
                <tr>
                  <th scope="col">{t('Field')}</th>
                  <th scope="col">
                    {t('Version')} {a?.version}
                  </th>
                  <th scope="col">
                    {t('Version')} {b?.version}
                  </th>
                </tr>
              </thead>
              <tbody>
                {diff.changes.map((c) => (
                  <tr key={c.path}>
                    <th scope="row">{fieldName(c.path)}</th>
                    <td className="rules-before">{show(c.before)}</td>
                    <td className="rules-after">{show(c.after)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </section>
  );
}
