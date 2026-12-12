// TeleTour contract upgrade (ADR-036, flag `teletour.v2`). Loaded with the TeleTour and
// review screens only. Everything shown here is a demonstration: no version, decision,
// contract number or QR is a government permit, ministry approval or insurance coverage.
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CircleDashed,
  Info,
  MessageSquareWarning,
  Printer,
} from 'lucide-react';
import type { CaseDetail } from '../../shared/contracts';
import { pointLabel } from '../../shared/checkpointNames';
import {
  commentFieldLabel,
  readinessLabels,
  type ReadinessItem,
  type ReturnComment,
  type ReviewPolicy,
  type StageSla,
  type TeletourCase,
  type TeletourReviewInfo,
} from '../../shared/teletour';
import { api, date, destinationLabel, type Me } from '../lib';
import { Badge, QrReference } from '../components';
import { SlaTimer } from '../ui/kit';
import { t } from '../i18n';

const stageName = (stage: string) => (stage === 'tourism' ? t('Tourism') : t('Public security'));
const orderText: Record<ReviewPolicy['stageOrder'], string> = {
  tourism_then_security: 'Tourism first, then Public security',
  security_then_tourism: 'Public security first, then Tourism',
  parallel: 'Tourism and Public security in parallel',
};
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Vientiane',
  });

/** Loads the agency's TeleTour version history; null while loading or when unavailable. */
export function useTeletourCase(me: Me, caseId: string, refreshKey: string) {
  const [data, setData] = useState<TeletourCase | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    api<TeletourCase>(`/teletour/cases/${caseId}`, me, 'GET', undefined, abort.signal).then(
      setData,
      () => {
        if (!abort.signal.aborted) setFailed(true);
      },
    );
    return () => abort.abort();
  }, [me, caseId, refreshKey]);
  return { data, failed };
}

/** The open comments of the latest version when it was returned for correction. */
export const openComments = (data: TeletourCase | null): ReturnComment[] => {
  const latest = data?.versions[0];
  return latest?.status === 'RETURNED' ? (latest.review?.comments ?? []) : [];
};

export function StageClock({ clock }: { clock: StageSla }) {
  if (clock.decidedAt)
    return (
      <span className="sla-timer on-track">
        {t('Decided')} {when(clock.decidedAt)}
      </span>
    );
  if (!clock.dueAt)
    return <span className="sla-timer on-track">{t('Waiting for the earlier stage')}</span>;
  return <SlaTimer dueAt={new Date(clock.dueAt)} now={new Date()} warnMinutes={12 * 60} />;
}

/** SLA line for one review stage, with the configured hours. */
export function StageSlaRow({ info, stage }: { info: TeletourReviewInfo; stage: string }) {
  const clock = info.clocks.find((c) => c.stage === stage);
  if (!clock) return null;
  return (
    <span className="teletour-sla">
      <span>
        {stageName(stage)} · {t('target')} {clock.slaHours} h
      </span>
      <StageClock clock={clock} />
    </span>
  );
}

export function CommentList({ comments, title }: { comments: ReturnComment[]; title: string }) {
  if (!comments.length) return null;
  return (
    <section className="teletour-comments" aria-label={title}>
      <h3>
        <MessageSquareWarning size={18} aria-hidden="true" /> {title}
      </h3>
      <ul>
        {comments.map((c) => (
          <li key={`${c.stage}:${c.field}`}>
            <strong>{t(commentFieldLabel(c.field))}</strong>
            <span>{c.comment}</span>
            <small>
              {stageName(c.stage)} · {when(c.createdAt)}
            </small>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A reviewer's comment shown next to the field it was pinned to. */
export function FieldNote({ comments, field }: { comments: ReturnComment[]; field: string }) {
  const matches = comments.filter((c) => c.field === field || c.field.startsWith(field + '.'));
  if (!matches.length) return null;
  return (
    <div className="field-note" role="note">
      <MessageSquareWarning size={16} aria-hidden="true" />
      <div>
        {matches.map((c) => (
          <p key={`${c.stage}:${c.field}`}>
            <strong>
              {t('Reviewer comment')} · {t(commentFieldLabel(c.field))}:
            </strong>{' '}
            {c.comment}
          </p>
        ))}
      </div>
    </div>
  );
}

const stateIcon = {
  ready: <CheckCircle2 size={18} aria-hidden="true" />,
  blocked: <AlertTriangle size={18} aria-hidden="true" />,
  advisory: <Info size={18} aria-hidden="true" />,
};
const stateWord = { ready: 'Ready', blocked: 'Blocks submit', advisory: 'Advisory' };

export function ReadinessChecklist({ items }: { items: ReadinessItem[] | null }) {
  if (!items)
    return (
      <p className="muted" role="status">
        <CircleDashed size={16} aria-hidden="true" /> {t('Checking readiness…')}
      </p>
    );
  return (
    <ul className="readiness-list" aria-label={t('Readiness checklist')}>
      {items.map((item) => (
        <li key={item.id} className={`readiness-${item.state}`}>
          {stateIcon[item.state]}
          <div>
            <strong>{t(readinessLabels[item.id])}</strong>
            <span className="readiness-state">{t(stateWord[item.state])}</span>
            {item.reasons.map((reason) => (
              <small key={reason}>{t(reason)}</small>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function PolicyNote({ policy }: { policy: ReviewPolicy }) {
  return (
    <p className="fineprint">
      {t('Review order')}: {t(orderText[policy.stageOrder])} · {t('targets')}{' '}
      {policy.tourismSlaHours} h / {policy.securitySlaHours} h.{' '}
      {policy.decisionStatus === 'PENDING_ADR_004' &&
        t('Placeholder configuration: real order and service levels await ministry decision.')}
    </p>
  );
}

/** Frozen version history: each submission, its decisions, comments, SLA and contract. */
export function VersionHistory({ data, caseId }: { data: TeletourCase; caseId: string }) {
  if (!data.versions.length) return null;
  return (
    <section className="panel" aria-labelledby="teletour-history-title">
      <div className="section-title">
        <h2 id="teletour-history-title">{t('Submitted versions')}</h2>
      </div>
      <p className="muted">
        {t(
          'Each submission is frozen. A change needs a new version and a new review; an earlier approval never carries over.',
        )}
      </p>
      <ol className="version-history">
        {data.versions.map((v) => (
          <li key={v.snapshotId}>
            <div className="version-head">
              <strong>
                {t('Version')} {v.version}
              </strong>
              <Badge value={v.status} />
            </div>
            <small className="muted">
              {t('Submitted')} {when(v.submittedAt)} · {t('snapshot')}{' '}
              <code>{v.snapshotHash.slice(0, 12)}…</code>
            </small>
            {v.review && v.status !== 'RETURNED' && v.status !== 'REJECTED' && (
              <div className="teletour-sla-group">
                {(['tourism', 'security'] as const).map((stage) => (
                  <StageSlaRow key={stage} info={v.review!} stage={stage} />
                ))}
              </div>
            )}
            {v.decisions.map((d) => (
              <p key={d.stage} className="version-decision">
                {stageName(d.stage)}: <Badge value={d.outcome} /> {d.reason}
              </p>
            ))}
            {v.review && <CommentList comments={v.review.comments} title={t('Field comments')} />}
            {v.contract && (
              <a className="button secondary" href={`#tour/${caseId}/contract`}>
                {t('Open demonstration contract')} {v.contract.contractNumber}
              </a>
            )}
          </li>
        ))}
      </ol>
      <PolicyNote policy={data.policy} />
    </section>
  );
}

function Qr({ text, label, size = 168 }: { text: string; label: string; size?: number }) {
  const [image, setImage] = useState('');
  useEffect(() => {
    let active = true;
    void QRCode.toDataURL(text, { width: size, margin: 1 }).then((url) => {
      if (active) setImage(url);
    });
    return () => {
      active = false;
    };
  }, [text, size]);
  return image ? (
    <img src={image} width={size} height={size} alt={label} />
  ) : (
    <span className="qr-placeholder" style={{ width: size, height: size }} />
  );
}

/** Printable demonstration contract for the approved version. */
export function ContractView({ detail: d, data }: { detail: CaseDetail; data: TeletourCase }) {
  const approved = data.versions.find((v) => v.contract);
  const contract = approved?.contract;
  if (!approved || !contract)
    return (
      <div className="panel" role="status">
        <a href={`#tour/${d.id}`} className="back-link">
          <ArrowLeft size={17} /> {t('Back to TeleTour case')}
        </a>
        <p>{t('No demonstration contract has been recorded for this case.')}</p>
      </div>
    );
  const stale = data.versions[0].snapshotId !== approved.snapshotId;
  const tour = d.tour?.snapshotId === approved.snapshotId ? d.tour.payload : null;
  const names = new Map(d.payload.travellers.map((row) => [row.membershipId, row.name]));
  const contractQr = `ETRAVEL-DEMO-CONTRACT|${contract.contractNumber}|${contract.snapshotHash.slice(0, 16)}|NOT-A-PERMIT`;
  return (
    <>
      <a href={`#tour/${d.id}`} className="back-link no-print">
        <ArrowLeft size={17} /> {t('Back to TeleTour case')}
      </a>
      <article className="panel contract-sheet" aria-labelledby="contract-title">
        <div className="contract-stamp" role="note">
          {t('DEMONSTRATION · NOT A GOVERNMENT PERMIT · NO INSURANCE COVERAGE')}
        </div>
        <header className="contract-header">
          <div>
            <span className="eyebrow">{t('TeleTour group contract · demonstration')}</span>
            <h1 id="contract-title">{contract.contractNumber}</h1>
            <p>
              {d.reference} · {t('Version')} {contract.version}
            </p>
          </div>
          <figure className="contract-qr">
            <Qr text={contractQr} label={t('Contract reference QR (demonstration)')} />
            <figcaption>{t('Contract reference QR · demonstration only')}</figcaption>
          </figure>
        </header>
        {stale && (
          <p className="error-copy" role="alert">
            {t('A newer version exists. This contract belongs to an earlier version only.')}
          </p>
        )}
        <dl className="summary-grid">
          <div>
            <dt>{t('Valid from')}</dt>
            <dd>{date(contract.validFrom)}</dd>
          </div>
          <div>
            <dt>{t('Valid to')}</dt>
            <dd>{date(contract.validTo)}</dd>
          </div>
          <div>
            <dt>{t('Destination')}</dt>
            <dd>{destinationLabel(d.destination)}</dd>
          </div>
          <div>
            <dt>{t('Travellers')}</dt>
            <dd>{d.travellerCount}</dd>
          </div>
          {tour && (
            <div>
              <dt>{t('Planned entry and exit')}</dt>
              <dd>
                {pointLabel(tour.entryPoint, tour.entryBorder)} →{' '}
                {pointLabel(tour.exitPoint, tour.exitBorder)}
              </dd>
            </div>
          )}
          <div>
            <dt>{t('Recorded')}</dt>
            <dd>{when(contract.issuedAt)}</dd>
          </div>
        </dl>
        <h2>{t('Review decisions (demonstration)')}</h2>
        {approved.decisions.map((decision) => (
          <p key={decision.stage}>
            {stageName(decision.stage)}: <Badge value={decision.outcome} /> {decision.reason}
          </p>
        ))}
        <h2>{t('Traveller QR codes')}</h2>
        <p className="muted">
          {t(
            'Each code opens the dual-status check for one traveller. It shows separate insurance and TeleTour demonstration statuses.',
          )}
        </p>
        <div className="contract-travellers">
          {d.verification.map(({ token, travellerIndex, membershipId }) => {
            const name = names.get(membershipId) ?? `${t('Traveller')} ${travellerIndex + 1}`;
            return (
              <figure key={token}>
                <Qr
                  text={`${location.origin}/#verify/${token}`}
                  label={`${t('Verification QR for')} ${name}`}
                  size={120}
                />
                <figcaption>
                  {name} <QrReference token={token} />
                </figcaption>
              </figure>
            );
          })}
        </div>
        <p className="fineprint">
          {t('Snapshot')} <code>{contract.snapshotHash}</code>
        </p>
        <p className="fineprint">
          {t(
            'Synthetic demonstration record. It is not issued by the Ministry of Culture and Tourism or the Ministry of Public Security and does not authorise travel, entry or exit. Licence declarations were not verified.',
          )}
        </p>
        <button className="button primary no-print" type="button" onClick={() => window.print()}>
          <Printer size={16} /> {t('Print or save as PDF')}
        </button>
      </article>
    </>
  );
}
