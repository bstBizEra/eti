import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ClipboardPlus,
  HandCoins,
  Clock,
  Hospital,
  ListChecks,
  RotateCcw,
  Stethoscope,
  MessageSquareWarning,
} from 'lucide-react';
import type {
  InsurerDecision,
  InsurerNetwork,
  InsurerOutcome,
  InsurerTask,
  InsurerWorkItem,
  InsurerPortfolio,
  InsurerWorkspace as Workspace,
} from '../shared/contracts';
import { PageHeading, Badge, Field, ErrorBox, useLanguage } from './components';
import { api, ApiError, money, type Me, date, dateTime } from './lib';
import { t } from './i18n';
import { isEnabled } from './flags';
import './insurer.css';
import { KpiTile } from './ui/kit';
import { placeRefEn } from '../shared/placeNames';

// Refund and cancel (ADR-040): the refund queue is its own lazy chunk, only while
// `refund.cancel` is on for the insurer.
const RefundQueue = lazy(() =>
  import('./refund/RefundQueue').then((m) => ({ default: m.RefundQueue })),
);
// Guarantee of payment queue (ADR-042): its own lazy chunk, loaded only while `gop` is on.
// Complaints received (ADR-045): read-only, its own lazy chunk while `support.desk` is on.
const InsurerComplaints = lazy(() =>
  import('./support/InsurerComplaints').then((m) => ({ default: m.InsurerComplaints })),
);
const InsurerGopQueue = lazy(() =>
  import('./insurer/GopQueue').then((m) => ({ default: m.InsurerGopQueue })),
);
// Claims (ADR-041): a separate lazy chunk, loaded only when its tab opens.
const InsurerClaims = lazy(() =>
  import('./InsurerClaims').then((m) => ({ default: m.InsurerClaims })),
);

/** The read-only pre-review list: the insurer screen while `insurer.workspace` is off. */
export function InsurerWorkspace({ tasks }: { tasks: InsurerTask[] }) {
  return (
    <>
      <PageHeading
        eyebrow={t('LOCAL INSURER WORKSPACE')}
        title={t('Insurer pre-review queue')}
        subtitle={t(
          'Paid group demonstrations assigned to this insurer. A task is not a bind or policy.',
        )}
      />
      <div className="notice" role="status">
        <strong>{t('No external notification sent')}</strong>
        <span>
          {t('These tasks and notification records stay inside the local demonstration.')}
        </span>
      </div>
      {tasks.length ? (
        <ul className="insurer-tasks">
          {tasks.map((task) => (
            <li className="panel" key={task.id}>
              <div className="section-title">
                <div>
                  <span className="eyebrow">{task.caseReference}</span>
                  <h2>{task.productName}</h2>
                </div>
                <Badge value={task.status} />
              </div>
              <p>
                {task.travellerCount} {t('traveller')}
                {task.travellerCount === 1 ? '' : 's'} · {money(task.amountMinor, task.currency)}{' '}
                {t('demonstration total')}
              </p>
              <p className="muted">
                {t('Queued')} {dateTime(task.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <div className="panel">
          <h2>{t('No pre-review tasks')}</h2>
          <p>{t('Paid group demonstrations assigned to this insurer will appear here.')}</p>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------
// Insurer workspace (ADR-034, flag `insurer.workspace`). A work queue with SLA timers,
// filters and a split view; bind and endorsement decisions with a check step; and the
// insurer's demonstration hospital network. Every decision is SYNTHETIC: it binds no
// cover, issues no ePolicy and is labelled as a demonstration everywhere it is shown.
// ---------------------------------------------------------------------------------------

type StatusFilter = 'open' | 'overdue' | 'decided' | 'superseded' | 'all';
type KindFilter = 'all' | 'bind' | 'endorse';
type Sla = { state: 'waiting' | 'ok' | 'soon' | 'overdue' | 'met' | 'late'; elapsedMs: number };

const minute = 60_000;
/** "45 min", "3 h 05 min", "2 d 4 h": the largest two units. */
export function duration(ms: number) {
  const total = Math.max(0, Math.floor(ms / minute));
  const days = Math.floor(total / 1440),
    hours = Math.floor((total % 1440) / 60),
    mins = total % 60;
  if (days) return `${days} d ${hours} h`;
  if (hours) return `${hours} h ${String(mins).padStart(2, '0')} min`;
  return `${mins} min`;
}

/**
 * SLA state of one item. The clock starts when the request becomes decidable (a bind once
 * TeleTour approved the trip) and stops at the first decision (a referral counts).
 */
export function slaFor(item: InsurerWorkItem, now: number, slaMinutes: number): Sla {
  if (!item.clockStartsAt) return { state: 'waiting', elapsedMs: 0 };
  const start = Date.parse(item.clockStartsAt);
  const first = item.history[0];
  const limit = slaMinutes * minute;
  if (first) {
    const elapsedMs = Math.max(0, Date.parse(first.decidedAt) - start);
    return { state: elapsedMs > limit ? 'late' : 'met', elapsedMs };
  }
  const elapsedMs = now - start;
  if (!item.current) return { state: 'met', elapsedMs };
  return {
    state: elapsedMs > limit ? 'overdue' : elapsedMs > limit * 0.75 ? 'soon' : 'ok',
    elapsedMs,
  };
}

const final = (item: InsurerWorkItem) =>
  item.decision && item.decision.outcome !== 'REFERRED_DEMO' ? item.decision : null;
const isOpen = (item: InsurerWorkItem) => item.current && !final(item);

const outcomeLabel = (outcome: InsurerDecision['outcome']) =>
  ({
    ACCEPTED_DEMO: t('Accepted (demo)'),
    DECLINED_DEMO: t('Declined (demo)'),
    REFERRED_DEMO: t('Needs information (demo)'),
  })[outcome];
const outcomeTone = (outcome: InsurerDecision['outcome']) =>
  outcome === 'DECLINED_DEMO' ? 'danger' : outcome === 'REFERRED_DEMO' ? 'pending' : 'demo';
const kindLabel = (kind: InsurerWorkItem['kind']) =>
  kind === 'bind' ? t('Bind') : t('Endorsement');
/**
 * A bind names which paid ePolicy of the trip it reviews (a changed trip is a new ePolicy,
 * ADR-103); an endorsement names its insured-set version within that ePolicy.
 */
const versionLabel = (item: InsurerWorkItem) =>
  item.kind === 'bind'
    ? `${t('ePolicy version')} ${item.policyVersion}`
    : `${t('version')} ${item.setVersion}`;
const choiceLabel: Record<InsurerOutcome, () => string> = {
  accept: () => t('Accept'),
  decline: () => t('Decline'),
  refer: () => t('Refer · needs information'),
};
const stamp = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Vientiane',
  });
const shortHash = (hash: string) => hash.slice(0, 12);
const day = (value: string) => date(value);
const teletourLabel = (state: InsurerWorkItem['teletour']['state']) =>
  ({
    NOT_SUBMITTED: t('Not submitted yet'),
    IN_REVIEW: t('In ministry review'),
    RETURNED: t('Returned to the agency'),
    REJECTED: t('Rejected'),
    APPROVED: t('Approved (demo)'),
  })[state];
const teletourTone = (state: InsurerWorkItem['teletour']['state']) =>
  state === 'APPROVED'
    ? 'demo'
    : state === 'REJECTED'
      ? 'danger'
      : state === 'RETURNED'
        ? 'pending'
        : 'neutral';
function ageBandsText(bands: NonNullable<InsurerWorkItem['trip']>['ageBands']) {
  const parts = [
    [bands.under18, t('under 18')],
    [bands.adult, t('18 to 64')],
    [bands.over64, t('65 and over')],
    [bands.unknown, t('age unknown')],
  ] as const;
  return parts
    .filter(([n]) => n > 0)
    .map(([n, label]) => `${n} ${label}`)
    .join(' · ');
}

function ItemStatus({ item, sla }: { item: InsurerWorkItem; sla: Sla }) {
  const decision = item.decision;
  if (!item.current && !final(item))
    return <span className="badge neutral">{t('Superseded')}</span>;
  if (decision)
    return (
      <span className={`badge ${outcomeTone(decision.outcome)}`}>
        <span />
        {outcomeLabel(decision.outcome)}
      </span>
    );
  // Delegated issue (migration 059/064): the demo ePolicy exists; the insurer reviews after.
  if (item.delegatedIssue)
    return (
      <span className="badge pending">
        <span />
        {t('Issued (demo) · review')}
      </span>
    );
  if (sla.state === 'waiting')
    return (
      <span className="badge neutral">
        <span />
        {t('Waiting for TeleTour')}
      </span>
    );
  return sla.state === 'overdue' ? (
    <span className="badge danger">
      <span />
      {t('Overdue')}
    </span>
  ) : (
    <span className="badge pending">
      <span />
      {t('Awaiting decision')}
    </span>
  );
}

function SlaLine({ sla, slaMinutes }: { sla: Sla; slaMinutes: number }) {
  const target = duration(slaMinutes * minute);
  const text =
    sla.state === 'waiting'
      ? t('Starts when TeleTour approves the trip')
      : sla.state === 'overdue'
        ? t('Overdue by {time}').replace('{time}', duration(sla.elapsedMs - slaMinutes * minute))
        : sla.state === 'met'
          ? t('Answered in {time}').replace('{time}', duration(sla.elapsedMs))
          : sla.state === 'late'
            ? t('Answered late, in {time}').replace('{time}', duration(sla.elapsedMs))
            : t('{time} of {target}')
                .replace('{time}', duration(sla.elapsedMs))
                .replace('{target}', target);
  return (
    <span className={`insurer-sla ${sla.state}`}>
      <Clock size={14} aria-hidden="true" /> {text}
    </span>
  );
}

export function InsurerDesk({ me }: { me: Me }) {
  // `insurer.workspace` opens the queue and network; `claims` opens the claims tab (ADR-041);
  // `refund.cancel` opens the refunds tab (ADR-040).
  const workspace = isEnabled(me, 'insurer.workspace');
  const claims = isEnabled(me, 'claims');
  const refunds = isEnabled(me, 'refund.cancel');
  const gop = isEnabled(me, 'gop');
  const complaints = isEnabled(me, 'support.desk');
  // A medical reviewer decides medical claims and guarantees of payment: open there and
  // leave out the bind queue, network and refund tabs (UX test finding 10; UI only, the
  // API and RLS still decide what each member may do).
  const medical = me.medicalReviewer === true && (claims || gop);
  const [view, setView] = useState<
    'queue' | 'network' | 'claims' | 'refunds' | 'gop' | 'complaints'
  >(
    medical
      ? claims
        ? 'claims'
        : 'gop'
      : workspace
        ? 'queue'
        : claims
          ? 'claims'
          : refunds
            ? 'refunds'
            : gop
              ? 'gop'
              : 'complaints',
  );
  const tabs = [
    ...(workspace && !medical
      ? [
          { id: 'queue' as const, label: t('Work queue'), icon: ListChecks },
          { id: 'network' as const, label: t('Hospital network'), icon: Hospital },
        ]
      : []),
    ...(claims ? [{ id: 'claims' as const, label: t('Claims'), icon: ClipboardPlus }] : []),
    ...(refunds && !medical
      ? [{ id: 'refunds' as const, label: t('Refunds'), icon: RotateCcw }]
      : []),
    ...(gop ? [{ id: 'gop' as const, label: t('Guarantees of payment'), icon: HandCoins }] : []),
    ...(complaints
      ? [{ id: 'complaints' as const, label: t('Complaints received'), icon: MessageSquareWarning }]
      : []),
  ];
  return (
    <div className="insurer-desk">
      <PageHeading
        eyebrow={t('INSURER WORKSPACE · DEMONSTRATION')}
        title={
          view === 'claims'
            ? t('Claims')
            : view === 'refunds'
              ? t('Refunds')
              : view === 'gop'
                ? t('Guarantees of payment')
                : view === 'complaints'
                  ? t('Complaints received')
                  : t('Insurer work queue')
        }
        subtitle={
          view === 'claims'
            ? t(
                'Synthetic claims for this insurer. Decisions and payouts here are demonstrations: no claim is paid and no cover is confirmed.',
              )
            : view === 'refunds' || view === 'gop' || view === 'complaints'
              ? undefined // each queue shows its own synthetic notice
              : t(
                  'Synthetic bind and endorsement requests for this insurer. Decisions here are demonstrations: they bind no cover and issue no policy.',
                )
        }
      />
      {tabs.length > 1 && (
        <div className="insurer-tabs" role="group" aria-label={t('Insurer workspace sections')}>
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={view === id ? 'active' : ''}
              aria-pressed={view === id}
              onClick={() => setView(id)}
            >
              <Icon size={18} aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
      )}
      {view === 'queue' ? (
        <Queue me={me} />
      ) : view === 'network' ? (
        <Network me={me} />
      ) : (
        <Suspense
          fallback={
            <div className="panel loading" role="status">
              {t('Loading…')}
            </div>
          }
        >
          {view === 'refunds' ? (
            <RefundQueue me={me} />
          ) : view === 'gop' ? (
            <InsurerGopQueue me={me} />
          ) : view === 'complaints' ? (
            <InsurerComplaints me={me} />
          ) : (
            <InsurerClaims me={me} />
          )}
        </Suspense>
      )}
    </div>
  );
}

/** Portfolio KPIs of this insurer (audit G7): accepted cover, premium, claims and speed. */
function Portfolio({ me }: { me: Me }) {
  const [data, setData] = useState<InsurerPortfolio | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    api<InsurerPortfolio>('/insurer/workspace/portfolio', me, 'GET', undefined, controller.signal)
      .then(setData)
      // The queue below stays usable if the summary cannot load.
      .catch(() => undefined);
    return () => controller.abort();
  }, [me]);
  if (!data) return null;
  const lak = (minor: number) => money(minor, 'LAK');
  return (
    <section
      className="insurer-portfolio"
      aria-label={t('Portfolio')}
      data-testid="insurer-portfolio"
    >
      <div className="admin-kpis">
        <KpiTile
          label={t('Accepted policies')}
          value={`${data.binds.accepted} / ${data.binds.total}`}
          sourceTime={data.computedAt}
        />
        <KpiTile
          label={t('Premium accepted')}
          value={lak(data.premiumMinor)}
          sourceTime={data.computedAt}
        />
        <KpiTile
          label={t('Premium this month')}
          value={lak(data.premiumMonthMinor)}
          sourceTime={data.computedAt}
        />
        <KpiTile
          label={t('Claims paid out')}
          value={lak(data.claims.paidMinor)}
          sourceTime={data.computedAt}
        />
        <KpiTile
          label={t('Loss ratio')}
          value={data.lossRatioPercent === null ? '–' : `${data.lossRatioPercent}%`}
          sourceTime={data.computedAt}
        />
        <KpiTile
          label={t('Median time to decide')}
          value={
            data.medianDecisionMinutes === null
              ? '–'
              : duration(data.medianDecisionMinutes * minute)
          }
          sourceTime={data.computedAt}
        />
      </div>
      <p className="muted">
        {t('Insured travellers')}: {data.insuredTravellers} · {t('Declined')}: {data.binds.declined}{' '}
        · {t('Waiting for a decision')}: {data.binds.waiting} · {t('Open claims')}:{' '}
        {data.claims.open} · {t('Refunds awaiting your decision')}: {data.refunds.awaitingDecision}.{' '}
        {t('Synthetic figures; no real cover or money.')}
      </p>
    </section>
  );
}

function Queue({ me }: { me: Me }) {
  const [data, setData] = useState<Workspace | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [status, setStatus] = useState<StatusFilter>('open');
  const [kind, setKind] = useState<KindFilter>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const detail = useRef<HTMLHeadingElement>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const result = await api<Workspace>('/insurer/workspace', me, 'GET', undefined, signal);
        // Count SLA time on the server clock, so a skewed laptop clock cannot hide overdue work.
        setOffset(Date.parse(result.serverTime) - Date.now());
        setData(result);
        setFailed(null);
      } catch (e) {
        if (!signal?.aborted) setFailed((e as Error).message);
      }
    },
    [me],
  );
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const clock = now + offset;
  const items = useMemo(() => data?.items ?? [], [data]);
  const slaMinutes = data?.slaMinutes ?? 240;
  const withSla = items.map((item) => ({ item, sla: slaFor(item, clock, slaMinutes) }));
  const counts = {
    open: withSla.filter(({ item }) => isOpen(item)).length,
    overdue: withSla.filter(({ sla }) => sla.state === 'overdue').length,
  };
  const query = search.trim().toLowerCase();
  const shown = withSla
    .filter(({ item, sla }) =>
      status === 'open'
        ? isOpen(item)
        : status === 'overdue'
          ? sla.state === 'overdue'
          : status === 'decided'
            ? !!final(item)
            : status === 'superseded'
              ? !item.current && !final(item)
              : true,
    )
    .filter(({ item }) => kind === 'all' || item.kind === kind)
    .filter(({ item }) => !query || item.caseReference.toLowerCase().includes(query))
    // Overdue first, then the oldest waiting, so the most urgent work is on top.
    .sort((a, b) => {
      const rank = (x: typeof a) => (x.sla.state === 'overdue' ? 0 : isOpen(x.item) ? 1 : 2);
      return (
        rank(a) - rank(b) ||
        (rank(a) < 2
          ? Date.parse(a.item.receivedAt) - Date.parse(b.item.receivedAt)
          : Date.parse(b.item.receivedAt) - Date.parse(a.item.receivedAt))
      );
    });
  const current = withSla.find(({ item }) => item.id === selected) ?? null;

  const open = (id: string) => {
    setSelected(id);
    // On a phone the detail sits below the list: move there and announce it.
    requestAnimationFrame(() => detail.current?.focus());
  };

  if (failed && !data)
    return (
      <div className="panel" role="status">
        {t('Insurer queue could not be loaded.')} {failed}
      </div>
    );
  if (!data)
    return (
      <div className="panel loading" role="status">
        {t('Loading insurer queue…')}
      </div>
    );
  return (
    <>
      <Portfolio me={me} />
      <div className="insurer-summary" role="status">
        <span>
          <strong>{counts.open}</strong> {t('open')}
        </span>
        <span className={counts.overdue ? 'overdue' : ''}>
          <strong>{counts.overdue}</strong> {t('overdue')}
        </span>
        <span>
          {t('Synthetic response target: {target}').replace(
            '{target}',
            duration(slaMinutes * minute),
          )}
        </span>
      </div>
      <div className="insurer-filters">
        <Field label={t('Show')}>
          <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
            <option value="open">{t('Open')}</option>
            <option value="overdue">{t('Overdue')}</option>
            <option value="decided">{t('Decided')}</option>
            <option value="superseded">{t('Superseded')}</option>
            <option value="all">{t('All')}</option>
          </select>
        </Field>
        <Field label={t('Request type')}>
          <select value={kind} onChange={(e) => setKind(e.target.value as KindFilter)}>
            <option value="all">{t('All types')}</option>
            <option value="bind">{t('Bind')}</option>
            <option value="endorse">{t('Endorsement')}</option>
          </select>
        </Field>
        <Field label={t('Case reference')}>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ET-2026-"
          />
        </Field>
      </div>
      <div className="insurer-split">
        <section className="insurer-list" aria-label={t('Cases')}>
          {shown.length === 0 ? (
            <div className="panel" role="status">
              <h2>{t('Nothing to show')}</h2>
              <p>{t('No cases match these filters.')}</p>
            </div>
          ) : (
            <ul>
              {shown.map(({ item, sla }) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`insurer-row${item.id === selected ? ' selected' : ''}${
                      sla.state === 'overdue' ? ' overdue' : ''
                    }`}
                    aria-current={item.id === selected ? 'true' : undefined}
                    onClick={() => open(item.id)}
                  >
                    <span className="insurer-row-head">
                      <strong>{item.caseReference}</strong>
                      <ItemStatus item={item} sla={sla} />
                    </span>
                    <span className="insurer-row-meta">
                      {kindLabel(item.kind)} · {versionLabel(item)} · {item.travellerCount}{' '}
                      {item.travellerCount === 1 ? t('traveller') : t('travellers')}
                    </span>
                    <SlaLine sla={sla} slaMinutes={slaMinutes} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="insurer-detail" aria-label={t('Case detail')}>
          {current ? (
            <CaseDetail
              key={current.item.id}
              me={me}
              item={current.item}
              sla={current.sla}
              slaMinutes={slaMinutes}
              heading={detail}
              newer={
                current.item.current
                  ? null
                  : (items.find((i) => i.taskId === current.item.taskId && i.current) ?? null)
              }
              onOpen={open}
              onDecided={() => load()}
            />
          ) : (
            <div className="panel insurer-empty">
              <h2 tabIndex={-1} ref={detail}>
                {t('Choose a case')}
              </h2>
              <p>{t('Select a case from the queue to see its insured set and decide.')}</p>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

function CaseDetail({
  me,
  item,
  sla,
  slaMinutes,
  heading,
  newer,
  onOpen,
  onDecided,
}: {
  me: Me;
  item: InsurerWorkItem;
  sla: Sla;
  slaMinutes: number;
  heading: RefObject<HTMLHeadingElement | null>;
  newer: InsurerWorkItem | null;
  onOpen: (id: string) => void;
  onDecided: () => Promise<void>;
}) {
  const [choice, setChoice] = useState<InsurerOutcome | null>(null);
  const [reason, setReason] = useState('');
  const [checking, setChecking] = useState<{ key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState<InsurerDecision | null>(null);
  const confirmHeading = useRef<HTMLHeadingElement>(null);
  const decided = final(item);
  const needsReason = choice === 'decline' || choice === 'refer';
  const reasonOk = !needsReason || reason.trim().length >= 5;
  const change =
    item.previousTravellerCount !== null
      ? t('Roster change: {from} → {to} travellers')
          .replace('{from}', String(item.previousTravellerCount))
          .replace('{to}', String(item.travellerCount))
      : null;

  const submit = async () => {
    if (!choice || !checking || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ decision: InsurerDecision }>(
        '/insurer/workspace/decisions',
        me,
        'POST',
        {
          taskId: item.taskId,
          setVersion: item.setVersion,
          insuredHash: item.insuredHash,
          outcome: choice,
          reason: reason.trim(),
          idempotencyKey: checking.key,
        },
      );
      setDone(result.decision);
      setChecking(null);
      setChoice(null);
      setReason('');
      await onDecided();
    } catch (e) {
      setError(e as ApiError);
      // A stale or changed version: refresh so the queue shows what is current now.
      if (e instanceof ApiError && e.status === 409) {
        setChecking(null);
        await onDecided();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="panel insurer-case">
      <div className="section-title">
        <div>
          <span className="eyebrow">
            {kindLabel(item.kind)} · {versionLabel(item)}
          </span>
          <h2 tabIndex={-1} ref={heading}>
            {item.caseReference}
          </h2>
        </div>
        <ItemStatus item={item} sla={sla} />
      </div>
      <p className="insurer-demo-note">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>
          {item.delegatedIssue
            ? t(
                'Demonstration only. The demo ePolicy was already issued under delegated insurer authority; you review it after issue. Accept confirms it. Decline is recorded as an exception: the agency cancels the trip insurance and a refund is assessed. No insurance cover exists.',
              )
            : t(
                'Demonstration only. A decision here binds no insurance cover and issues no ePolicy.',
              )}
        </span>
      </p>
      <dl className="insurer-facts">
        <div>
          <dt>{t('Trip dates')}</dt>
          <dd>
            {item.trip
              ? `${day(item.trip.startDate)} – ${day(item.trip.endDate)}`
              : t('Not recorded for this older request')}
          </dd>
        </div>
        <div>
          <dt>{t('Destination')}</dt>
          <dd>{item.trip ? item.trip.destination : t('Not recorded for this older request')}</dd>
        </div>
        <div>
          <dt>{t('Travellers by age')}</dt>
          <dd>
            {item.trip
              ? ageBandsText(item.trip.ageBands)
              : t('Not recorded for this older request')}
          </dd>
        </div>
        <div>
          <dt>{t('TeleTour')}</dt>
          <dd>
            {item.tripKind === 'individual' ? (
              t('Not needed: individual trip')
            ) : (
              <>
                <span className={`badge ${teletourTone(item.teletour.state)}`}>
                  <span />
                  {teletourLabel(item.teletour.state)}
                </span>
                {item.teletour.version !== null && (
                  <span className="muted">
                    {' '}
                    · {t('version')} {item.teletour.version}
                  </span>
                )}
                {item.teletour.approvedAt && (
                  <span className="muted"> · {stamp(item.teletour.approvedAt)}</span>
                )}
              </>
            )}
          </dd>
        </div>
        {item.kind === 'bind' && (
          <div>
            <dt>{t('ePolicy')}</dt>
            <dd>
              {item.delegatedIssue
                ? t('Issued under delegated authority (demo)')
                : t('Not issued yet')}
            </dd>
          </div>
        )}
        <div>
          <dt>{t('Package')}</dt>
          <dd>{item.productName}</dd>
        </div>
        <div>
          <dt>{t('Insured travellers')}</dt>
          <dd>
            {item.travellerCount}
            {change && <span className="muted"> · {change}</span>}
          </dd>
        </div>
        <div>
          <dt>{t('Demonstration premium')}</dt>
          <dd>{money(item.amountMinor, item.currency)}</dd>
        </div>
        <div>
          <dt>{t('Insured set')}</dt>
          <dd>
            {t('version')} {item.setVersion} ·{' '}
            <code title={item.insuredHash}>{shortHash(item.insuredHash)}</code>
          </dd>
        </div>
        <div>
          <dt>{t('Reached insurer')}</dt>
          <dd>{stamp(item.receivedAt)}</dd>
        </div>
        <div>
          <dt>{t('Response target')}</dt>
          <dd>
            <SlaLine sla={sla} slaMinutes={slaMinutes} />
          </dd>
        </div>
      </dl>
      <p className="muted insurer-privacy">
        {t('Traveller names and document numbers are not shown in the insurer workspace.')}
      </p>

      {item.history.length > 0 && (
        <section className="insurer-history" aria-label={t('Decisions on this version')}>
          <h3>{t('Decisions on this version')}</h3>
          <ol>
            {item.history.map((d) => (
              <li key={d.id}>
                <span className={`badge ${outcomeTone(d.outcome)}`}>
                  <span />
                  {outcomeLabel(d.outcome)}
                </span>{' '}
                <span className="muted">{stamp(d.decidedAt)}</span>
                {d.reason && <p>{d.reason}</p>}
              </li>
            ))}
          </ol>
        </section>
      )}

      {done && (
        <div className="notice" role="status">
          <strong>
            {t('Demonstration decision recorded: {outcome}').replace(
              '{outcome}',
              outcomeLabel(done.outcome),
            )}
          </strong>
          <span>{t('No cover is bound and no policy is issued.')}</span>
        </div>
      )}
      <ErrorBox error={error} clear={() => setError(null)} />

      {!item.current && !decided ? (
        <div className="notice" role="status">
          <strong>{t('A newer version is in the queue')}</strong>
          <span>
            {t(
              'This version was replaced before a decision. A decision is never carried to another version.',
            )}
          </span>
          {newer && (
            <button type="button" className="button secondary" onClick={() => onOpen(newer.id)}>
              {t('Open version {n}').replace('{n}', String(newer.setVersion))}
            </button>
          )}
        </div>
      ) : decided ? (
        <p className="muted">
          {t('This version has a final demonstration decision. A change needs a new version.')}
        </p>
      ) : checking && choice ? (
        <section className="insurer-confirm" aria-labelledby="insurer-confirm-title">
          <h3 id="insurer-confirm-title" tabIndex={-1} ref={confirmHeading}>
            {t('Check before you submit')}
          </h3>
          <dl className="insurer-facts">
            <div>
              <dt>{t('Case')}</dt>
              <dd>{item.caseReference}</dd>
            </div>
            <div>
              <dt>{t('Request')}</dt>
              <dd>
                {kindLabel(item.kind)} · {versionLabel(item)}
              </dd>
            </div>
            <div>
              <dt>{t('Insured set hash')}</dt>
              <dd>
                <code className="insurer-hash">{item.insuredHash}</code>
              </dd>
            </div>
            <div>
              <dt>{t('Insured travellers')}</dt>
              <dd>{item.travellerCount}</dd>
            </div>
            <div>
              <dt>{t('Your decision')}</dt>
              <dd>
                <strong>{choiceLabel[choice]()}</strong>
              </dd>
            </div>
            {reason.trim() && (
              <div>
                <dt>{t('Reason')}</dt>
                <dd>{reason.trim()}</dd>
              </div>
            )}
          </dl>
          <p className="insurer-demo-note">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>
              {t(
                'This records a synthetic demonstration decision for this exact version only. It is not a real bind and creates no coverage.',
              )}
            </span>
          </p>
          <div className="insurer-actions">
            <button
              type="button"
              className="button secondary"
              onClick={() => setChecking(null)}
              disabled={busy}
            >
              <ArrowLeft size={16} aria-hidden="true" /> {t('Back')}
            </button>
            <button type="button" className="button primary" onClick={submit} disabled={busy}>
              {busy ? t('Submitting…') : t('Submit demonstration decision')}
            </button>
          </div>
        </section>
      ) : (
        <form
          className="insurer-decide"
          onSubmit={(e) => {
            e.preventDefault();
            if (!choice || !reasonOk) return;
            setChecking({ key: crypto.randomUUID() });
            requestAnimationFrame(() => confirmHeading.current?.focus());
          }}
        >
          <fieldset>
            <legend>{t('Decision')}</legend>
            {(['accept', 'decline', 'refer'] as const).map((value) => (
              <label key={value} className="insurer-choice">
                <input
                  type="radio"
                  name={`decision-${item.id}`}
                  value={value}
                  checked={choice === value}
                  onChange={() => setChoice(value)}
                />
                <span>{choiceLabel[value]()}</span>
              </label>
            ))}
          </fieldset>
          {needsReason && (
            <Field
              label={t('Reason (required)')}
              hint={t('At least 5 characters. Do not enter traveller identity details.')}
            >
              <textarea
                value={reason}
                maxLength={500}
                rows={3}
                required
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
          )}
          <button type="submit" className="button primary" disabled={!choice || !reasonOk}>
            {t('Review decision')}
          </button>
        </form>
      )}
    </article>
  );
}

function Network({ me }: { me: Me }) {
  const lang = useLanguage();
  const [data, setData] = useState<InsurerNetwork | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [province, setProvince] = useState('');
  const [onlyMarked, setOnlyMarked] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api<InsurerNetwork>('/insurer/workspace/network', me, 'GET', undefined, controller.signal)
      .then(setData)
      .catch((e: Error) => {
        if (!controller.signal.aborted) setFailed(e.message);
      });
    return () => controller.abort();
  }, [me]);

  const mark = (facilityId: string, inNetwork: boolean) =>
    setData((d) =>
      d
        ? {
            ...d,
            items: d.items.map((f) => (f.facilityId === facilityId ? { ...f, inNetwork } : f)),
          }
        : d,
    );
  // Shown at once, put back if the server refuses.
  const toggle = async (facilityId: string, inNetwork: boolean) => {
    mark(facilityId, inNetwork);
    setSaving(facilityId);
    setError(null);
    try {
      await api(`/insurer/workspace/network/${facilityId}`, me, 'PUT', { inNetwork });
    } catch (e) {
      mark(facilityId, !inNetwork);
      setError(e as ApiError);
    } finally {
      setSaving(null);
    }
  };

  if (failed && !data)
    return (
      <div className="panel" role="status">
        {t('The hospital network could not be loaded.')} {failed}
      </div>
    );
  if (!data)
    return (
      <div className="panel loading" role="status">
        {t('Loading…')}
      </div>
    );
  const provinces = [
    ...new Map(data.items.map((f) => [f.province.id, f.province] as const)).values(),
  ];
  const shown = data.items.filter(
    (f) => (!province || f.province.id === province) && (!onlyMarked || f.inNetwork),
  );
  const marked = data.items.filter((f) => f.inNetwork).length;
  return (
    <section className="insurer-network" aria-labelledby="insurer-network-title">
      <h2 id="insurer-network-title">{t('Demonstration hospital network')}</h2>
      <p className="insurer-demo-note">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>
          {t(
            'Marks are a demonstration. They are not a contract, direct billing or verified cover. Travellers with a trip insured by you see an "In network (demo)" label in the hospital finder.',
          )}
        </span>
      </p>
      <p role="status">
        {t('{count} of {total} facilities marked')
          .replace('{count}', String(marked))
          .replace('{total}', String(data.items.length))}
      </p>
      <ErrorBox error={error} clear={() => setError(null)} />
      <div className="insurer-filters">
        <Field label={t('Choose a province')}>
          <select value={province} onChange={(e) => setProvince(e.target.value)}>
            <option value="">{t('All provinces')}</option>
            {provinces.map((p) => (
              <option key={p.id} value={p.id}>
                {lang === 'lo' ? p.lo : p.en}
              </option>
            ))}
          </select>
        </Field>
        <label className="insurer-check">
          <input
            type="checkbox"
            checked={onlyMarked}
            onChange={(e) => setOnlyMarked(e.target.checked)}
          />
          <span>{t('Only facilities in the network')}</span>
        </label>
      </div>
      {shown.length === 0 ? (
        <div className="panel" role="status">
          {t('No facilities match these filters.')}
        </div>
      ) : (
        <ul className="insurer-facilities">
          {shown.map((f) => (
            <li key={f.facilityId} className="panel">
              <label className="insurer-check">
                <input
                  type="checkbox"
                  checked={f.inNetwork}
                  aria-busy={saving === f.facilityId}
                  onChange={(e) => toggle(f.facilityId, e.target.checked)}
                />
                <span>
                  <strong lang={lang}>{lang === 'lo' ? f.nameLo : f.nameEn}</strong>
                  <span className="muted">
                    {f.kind === 'hospital' ? (
                      <Hospital size={14} aria-hidden="true" />
                    ) : (
                      <Stethoscope size={14} aria-hidden="true" />
                    )}{' '}
                    {f.kind === 'hospital' ? t('Hospital') : t('Clinic')} ·{' '}
                    {lang === 'lo' ? f.district.lo : placeRefEn('district', f.district)},{' '}
                    {lang === 'lo' ? f.province.lo : placeRefEn('province', f.province)}
                  </span>
                </span>
              </label>
              {f.inNetwork && <span className="badge demo">{t('In network (demo)')}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
