// Hospital/clinic portal v1 (ADR-038). A lazy chunk: only a hospital account with the
// `portal.hospital` flag on downloads it. Phone-first, one column, synthetic data only.
// The card shows a masked name, trip dates and three separate synthetic statuses; it never
// proves coverage. A visit notice never guarantees payment or opens a claim.
import { lazy, Suspense, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  Building2,
  CalendarClock,
  CalendarX2,
  CircleCheck,
  CircleX,
  Globe2,
  LogOut,
  QrCode,
  ShieldAlert,
  ShieldQuestion,
} from 'lucide-react';
import { api, ApiError, date, type Me } from '../lib';
import { Brand, ErrorBox, Field } from '../components';
import { t } from '../i18n';
import { insurerName } from '../insurers';
import { isEnabled } from '../flags';
import { InboxBell } from '../InboxBell';
import type { GopRequest } from '../../shared/gop';
import { StateMessage } from '../traveller/StateMessage';
import {
  coverCheckPurposes,
  noteProblem,
  noticeLimits,
  noticeReasons,
  tokenFromReference,
  type CoverCheckPurpose,
  type CoverCheckResult,
  type CoverStatus,
  type HospitalHome,
  type HospitalNotice,
  type NoticeReason,
} from '../../shared/hospital';
import { parseShortRef } from '../../shared/qrRef';
import '../traveller/traveller.css';
import './hospital.css';
import { issueLine, statusTone, statusWord } from '../status';

// Guarantee of payment (ADR-042): its own lazy chunk, downloaded only while `gop` is on.
const gopModule = () => import('./GopHospital');
const GopRequestForm = lazy(() => gopModule().then((m) => ({ default: m.GopRequestForm })));
const GopHospitalList = lazy(() => gopModule().then((m) => ({ default: m.GopHospitalList })));

const purposeLabels: Record<CoverCheckPurpose, string> = {
  admission: 'Admission',
  outpatient_visit: 'Outpatient visit',
  emergency_attendance: 'Emergency attendance',
  follow_up: 'Follow-up visit',
};
const reasonLabels: Record<NoticeReason, string> = {
  outpatient_visit: 'Outpatient visit',
  emergency_attendance: 'Emergency attendance',
  admission: 'Admission',
  transfer: 'Transfer to another facility',
};
const validityCopy = {
  VALID: {
    icon: <CircleCheck size={28} />,
    title: 'Traveller found',
    body: 'This QR matches the current version of a trip that has not ended.',
  },
  NOT_STARTED: {
    icon: <CalendarClock size={28} />,
    title: 'Cover has not started',
    body: 'This QR belongs to a trip that has not started yet. Do not request a guarantee of payment for care before the first trip day.',
  },
  EXPIRED: {
    icon: <CalendarX2 size={28} />,
    title: 'Trip has ended',
    body: 'This QR belongs to a trip whose last day has passed.',
  },
  CANCELLED: {
    icon: <CircleX size={28} />,
    title: 'Cancelled',
    body: 'This QR belongs to a trip, or a traveller, cancelled by an approved refund. Do not request a guarantee of payment.',
  },
  CANNOT_CONFIRM: {
    icon: <ShieldQuestion size={28} />,
    title: 'Cannot confirm this QR',
    body: 'This code no longer matches the current trip, for example after the traveller list changed.',
  },
} as const;

/** Today's calendar date in Laos, as YYYY-MM-DD. */
const laoToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Vientiane',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const laoDaysAgo = (days: number) => {
  const d = new Date(laoToday() + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};

type BarcodeDetectorLike = {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
};
type BarcodeDetectorCtor = new (options: { formats: string[] }) => BarcodeDetectorLike;
const barcodeDetector = () =>
  (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;

/**
 * Camera QR reading where the browser offers BarcodeDetector. Nothing is uploaded: the read
 * text fills the reference field and the camera stops. Without it, staff type or paste.
 */
function QrScanner({ onRead, onClose }: { onRead: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const Detector = barcodeDetector();
    let stream: MediaStream | null = null;
    let timer = 0;
    let stopped = false;
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (stopped || !video.current || !Detector) return;
        video.current.srcObject = stream;
        await video.current.play();
        const detector = new Detector({ formats: ['qr_code'] });
        const tick = async () => {
          if (stopped || !video.current) return;
          const codes = await detector.detect(video.current).catch(() => []);
          if (codes[0]?.rawValue) onRead(codes[0].rawValue);
          else timer = window.setTimeout(tick, 300);
        };
        void tick();
      } catch {
        setFailed(true);
      }
    })();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [onRead]);
  return (
    <div className="hospital-scanner">
      {failed ? (
        <p role="alert">{t('The camera could not be opened. Type or paste the QR reference.')}</p>
      ) : (
        <video ref={video} muted playsInline aria-label={t('Camera view for the QR code')} />
      )}
      <button type="button" className="button secondary" onClick={onClose}>
        {t('Stop camera')}
      </button>
    </div>
  );
}

function StatusRow({ title, status }: { title: string; status: CoverStatus }) {
  return (
    <div className="hospital-status">
      <dt>{title}</dt>
      <dd>
        <span className={`badge ${statusTone(status)}`}>
          <span />
          {statusWord(status)}
        </span>
        <span className="hospital-demo-tag">{t('Demonstration · not coverage')}</span>
      </dd>
    </div>
  );
}

function NoticeForm({
  me,
  result,
  onRecorded,
}: {
  me: Me;
  result: CoverCheckResult;
  onRecorded: (notice: HospitalNotice) => void;
}) {
  const [visitDate, setVisitDate] = useState(laoToday);
  const [reason, setReason] = useState<NoticeReason>(
    result.purpose === 'follow_up' ? 'outpatient_visit' : result.purpose,
  );
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState<HospitalNotice | null>(null);
  // One key per notice: a retry after a lost answer records nothing twice.
  const key = useRef(crypto.randomUUID());
  const problem = note.trim() ? noteProblem(note.trim()) : null;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (problem) return;
    setBusy(true);
    setError(null);
    try {
      const notice = await api<HospitalNotice>('/hospital/notices', me, 'POST', {
        checkId: result.checkId,
        visitDate,
        reason,
        ...(note.trim() ? { note: note.trim() } : {}),
        idempotencyKey: key.current,
      });
      setDone(notice);
      onRecorded(notice);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause : new ApiError(0, t('Request failed.')));
    } finally {
      setBusy(false);
    }
  };
  if (done)
    return (
      <StateMessage
        tone="success"
        icon={<CircleCheck size={28} />}
        title={t('Visit notice recorded')}
        body={
          <p>
            {t(
              'The traveller side and the insurer handling this trip, if any, see it in the app. It is not a guarantee of payment or a claim.',
            )}
          </p>
        }
      />
    );
  return (
    <form className="hospital-form panel" onSubmit={(e) => void submit(e)} noValidate>
      <h2>{t('Record a visit notice')}</h2>
      <p className="traveller-note">
        {t('Notices cannot be changed or deleted after they are recorded.')}
      </p>
      <ErrorBox error={error} clear={() => setError(null)} />
      <Field label={t('Visit date')}>
        <input
          type="date"
          required
          value={visitDate}
          min={laoDaysAgo(noticeLimits.pastDays)}
          max={laoToday()}
          onChange={(e) => setVisitDate(e.target.value)}
        />
      </Field>
      <Field label={t('Reason')}>
        <select value={reason} onChange={(e) => setReason(e.target.value as NoticeReason)}>
          {noticeReasons.map((r) => (
            <option key={r} value={r}>
              {t(reasonLabels[r])}
            </option>
          ))}
        </select>
      </Field>
      <Field
        label={t('Short note (optional)')}
        hint={t('No names, document numbers, contact details or medical details.')}
      >
        <textarea
          rows={2}
          maxLength={noticeLimits.noteMax}
          value={note}
          aria-invalid={problem ? true : undefined}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      {problem && (
        <p className="hospital-field-error" role="alert">
          {problem === 'NOTE_IDENTITY'
            ? t('Remove names, document numbers, dates of birth and contact details from the note.')
            : t(
                'Remove medical details from the note. Record only the visit and its reason category.',
              )}
        </p>
      )}
      <button className="button primary full" disabled={busy || !!problem}>
        {busy ? t('Saving…') : t('Record notice')}
      </button>
    </form>
  );
}

function NoticeList({ notices, lao }: { notices: HospitalNotice[]; lao: boolean }) {
  const titleId = useId();
  if (!notices.length) return null;
  return (
    <section className="hospital-notices" aria-labelledby={titleId}>
      <h2 id={titleId}>{t('Recent visit notices')}</h2>
      <ul>
        {notices.map((n) => (
          <li key={n.id}>
            <strong>{t(reasonLabels[n.reason])}</strong>
            <span>
              {date(n.visitDate)} · {lao ? n.facility.nameLo : n.facility.nameEn}
            </span>
            {n.note && <span className="hospital-note">{n.note}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HospitalPortal({
  me,
  lao,
  busy,
  onToggleLanguage,
  onSignOut,
}: {
  me: Me;
  lao: boolean;
  busy: boolean;
  onToggleLanguage: () => void;
  onSignOut: () => void;
}) {
  const [home, setHome] = useState<HospitalHome | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [facilityId, setFacilityId] = useState('');
  const [reference, setReference] = useState('');
  const [birthDate, setBirthDate] = useState('');
  // The 8-character reference under the QR needs the traveller's date of birth (ADR-077).
  const shortRef = !tokenFromReference(reference) && parseShortRef(reference) !== null;
  const [purpose, setPurpose] = useState<CoverCheckPurpose>('admission');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [result, setResult] = useState<CoverCheckResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [gopAdded, setGopAdded] = useState<GopRequest | null>(null);
  const gop = isEnabled(me, 'gop');
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const [noCamera, setNoCamera] = useState(false);
  const canScan = typeof window !== 'undefined' && !!barcodeDetector() && !!navigator.mediaDevices;
  useEffect(() => {
    const abort = new AbortController();
    api<HospitalHome>('/hospital/home', me, 'GET', undefined, abort.signal)
      .then((data) => {
        setHome(data);
        setFacilityId((current) => current || data.facilities[0]?.id || '');
      })
      .catch((cause) => {
        if (!abort.signal.aborted)
          setLoadError(cause instanceof ApiError ? cause : new ApiError(0, t('Request failed.')));
      });
    return () => abort.abort();
  }, [me]);
  useEffect(() => {
    if (result) resultHeading.current?.focus();
  }, [result]);
  const check = async (event: FormEvent) => {
    event.preventDefault();
    setChecking(true);
    setError(null);
    setResult(null);
    try {
      setResult(
        await api<CoverCheckResult>('/hospital/cover-checks', me, 'POST', {
          facilityId,
          reference: reference.trim(),
          purpose,
          ...(shortRef ? { birthDate } : {}),
        }),
      );
      // The date of birth is used for this one check only.
      setBirthDate('');
    } catch (cause) {
      setError(cause instanceof ApiError ? cause : new ApiError(0, t('Request failed.')));
    } finally {
      setChecking(false);
    }
  };
  const facility = home?.facilities.find((f) => f.id === facilityId);
  const copy = result?.card ? validityCopy[result.card.validity] : null;
  return (
    <div className="traveller-app hospital-portal" lang={lao ? 'lo' : 'en'}>
      <header className="traveller-top">
        <Brand />
        <div className="traveller-top-actions">
          <InboxBell me={me} caseLinks={false} />
          <button
            type="button"
            className="language-button"
            aria-label={`Switch language: ${lao ? 'EN (English)' : 'ລາວ (ພາສາລາວ)'}`}
            aria-pressed={lao}
            onClick={onToggleLanguage}
          >
            <Globe2 size={16} aria-hidden="true" />
            <span lang={lao ? 'en' : 'lo'}>{lao ? 'EN' : 'ລາວ'}</span>
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={t('Sign out')}
            title={t('Sign out')}
            disabled={busy}
            onClick={onSignOut}
          >
            <LogOut size={18} aria-hidden="true" />
          </button>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="traveller-main">
        <div className="public-demo-banner" role="note">
          <ShieldAlert size={28} aria-hidden="true" />
          <strong>{t('Demonstration · not proof of coverage')}</strong>
          <span>
            {t(
              'Synthetic data only. A status here is not insurance coverage, a payment or a guarantee of payment.',
            )}
          </span>
        </div>
        <span className="eyebrow">{t('Hospital portal')}</span>
        <h1>{t('Check a traveller')}</h1>
        {loadError ? (
          <ErrorBox error={loadError} clear={() => setLoadError(null)} />
        ) : !home ? (
          <p className="panel" role="status">
            {t('Loading…')}
          </p>
        ) : !home.facilities.length ? (
          <StateMessage
            icon={<Building2 size={28} />}
            title={t('No facility is assigned to this account')}
            body={<p>{t('Ask eTravel to link your account to your hospital or clinic.')}</p>}
          />
        ) : (
          <>
            <form className="hospital-form panel" onSubmit={(e) => void check(e)}>
              {home.facilities.length > 1 ? (
                <Field label={t('Facility')}>
                  <select value={facilityId} onChange={(e) => setFacilityId(e.target.value)}>
                    {home.facilities.map((f) => (
                      <option key={f.id} value={f.id}>
                        {lao ? f.nameLo : f.nameEn}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : (
                <p className="hospital-facility">
                  <Building2 size={18} aria-hidden="true" />
                  <span>
                    {t('Facility')}: <strong>{lao ? facility?.nameLo : facility?.nameEn}</strong>
                  </span>
                </p>
              )}
              <Field
                label={t('Traveller QR reference')}
                hint={t(
                  'Scan the QR on the traveller’s phone, paste its link, or type the 8-character reference printed under it.',
                )}
              >
                <input
                  required
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={300}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              </Field>
              {shortRef && (
                <Field
                  label={t('Traveller’s date of birth')}
                  hint={t(
                    'Ask the traveller. A short reference is checked only together with the date of birth, which is not stored.',
                  )}
                >
                  <input
                    type="date"
                    required
                    autoComplete="off"
                    value={birthDate}
                    onChange={(e) => setBirthDate(e.target.value)}
                  />
                </Field>
              )}
              {scanning ? (
                <QrScanner
                  onRead={(text) => {
                    setReference(text);
                    setScanning(false);
                  }}
                  onClose={() => setScanning(false)}
                />
              ) : (
                <button
                  type="button"
                  className="button secondary full"
                  onClick={() => {
                    // Finding 7: always offered; a browser without a QR reader says so.
                    if (canScan) setScanning(true);
                    else setNoCamera(true);
                  }}
                >
                  <QrCode size={18} aria-hidden="true" /> {t('Scan QR with camera')}
                </button>
              )}
              {noCamera && !canScan && (
                <p className="traveller-note" role="status">
                  {t(
                    'This browser cannot read QR codes with the camera. Paste the QR link the traveller shares, or open the code on their phone.',
                  )}
                </p>
              )}
              <Field
                label={t('Purpose of this check')}
                hint={t('Every check is recorded with its purpose.')}
              >
                <select
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value as CoverCheckPurpose)}
                >
                  {coverCheckPurposes.map((p) => (
                    <option key={p} value={p}>
                      {t(purposeLabels[p])}
                    </option>
                  ))}
                </select>
              </Field>
              <ErrorBox error={error} clear={() => setError(null)} />
              <button
                className="button primary full"
                disabled={checking || !reference.trim() || !facilityId || (shortRef && !birthDate)}
              >
                {checking ? t('Checking this reference…') : t('Check status')}
              </button>
            </form>
            {result && (
              <section className="hospital-result" aria-labelledby="hospital-result-title">
                <h2 id="hospital-result-title" ref={resultHeading} tabIndex={-1}>
                  {t('Result')}
                </h2>
                {!result.card || !copy ? (
                  <StateMessage
                    tone="error"
                    icon={<ShieldQuestion size={28} />}
                    title={t('QR reference not found')}
                    body={
                      <p>
                        {t(
                          'No traveller matches this reference. Check the code with the traveller. This check was recorded.',
                        )}
                      </p>
                    }
                  />
                ) : (
                  <>
                    <StateMessage
                      tone={result.card.validity === 'VALID' ? 'success' : 'neutral'}
                      icon={copy.icon}
                      title={
                        result.card.validity === 'NOT_STARTED' && result.card.trip
                          ? `${t(copy.title)} · ${t('starts')} ${date(result.card.trip.startDate)}`
                          : t(copy.title)
                      }
                      body={<p>{t(copy.body)}</p>}
                    />
                    <dl className="public-facts">
                      {result.card.maskedName && (
                        <div>
                          <dt>{t('Traveller')}</dt>
                          <dd>{result.card.maskedName}</dd>
                        </div>
                      )}
                      {result.card.trip && (
                        <div>
                          <dt>{t('Trip dates')}</dt>
                          <dd>
                            {date(result.card.trip.startDate)} – {date(result.card.trip.endDate)}
                          </dd>
                        </div>
                      )}
                    </dl>
                    <dl className="hospital-statuses">
                      <StatusRow title={t('Insurer outcome')} status={result.card.insurer.status} />
                      <StatusRow title={t('Payment')} status={result.card.payment.status} />
                      <StatusRow title={t('ePolicy')} status={result.card.ePolicy.status} />
                    </dl>
                    {result.card.issue && (
                      <p className="issue-line" data-testid="issue-line">
                        {issueLine(result.card.issue, result.card.validity === 'VALID')}
                      </p>
                    )}
                    <p className="traveller-note">
                      {t(
                        'Three separate synthetic records. None of them is insurance coverage. Names are partly hidden; document numbers and medical data are never shown.',
                      )}
                    </p>
                    {result.card.package && (
                      <section className="hospital-package" aria-label={t('Package benefits')}>
                        <h3>
                          {t('Package benefits')} · {result.card.package.name} ·{' '}
                          {insurerName(result.card.package.insurerName)}
                        </h3>
                        <p
                          className={
                            'hospital-network ' + (result.card.package.inNetwork ? 'in' : 'out')
                          }
                        >
                          <strong>
                            {result.card.package.inNetwork
                              ? t('In the insurer’s network (demo)')
                              : t('Not in the insurer’s network')}
                          </strong>{' '}
                          {result.card.package.inNetwork
                            ? t('A guarantee of payment can be requested for an admission.')
                            : t(
                                'No guarantee of payment here: the traveller pays the hospital and claims the cost from the insurer later.',
                              )}
                        </p>
                        <ul>
                          {result.card.package.benefits.map((benefit) => (
                            <li key={benefit}>{benefit}</li>
                          ))}
                        </ul>
                        {result.card.package.note && (
                          <p className="traveller-note">{result.card.package.note}</p>
                        )}
                      </section>
                    )}
                    {gop && result.card.validity === 'VALID' && result.card.package?.inNetwork && (
                      <Suspense
                        fallback={
                          <p className="panel" role="status">
                            {t('Loading…')}
                          </p>
                        }
                      >
                        <GopRequestForm
                          key={'gop-' + result.checkId}
                          me={me}
                          checkId={result.checkId}
                          trip={result.card.trip}
                          onCreated={setGopAdded}
                        />
                      </Suspense>
                    )}
                    {result.card.validity !== 'CANNOT_CONFIRM' && (
                      <NoticeForm
                        key={result.checkId}
                        me={me}
                        result={result}
                        onRecorded={(notice) =>
                          setHome((h) => h && { ...h, notices: [notice, ...h.notices] })
                        }
                      />
                    )}
                  </>
                )}
              </section>
            )}
            <NoticeList notices={home.notices} lao={lao} />
            {gop ? (
              <Suspense
                fallback={
                  <p className="panel" role="status">
                    {t('Loading…')}
                  </p>
                }
              >
                <GopHospitalList me={me} lao={lao} added={gopAdded} />
              </Suspense>
            ) : (
              <p className="traveller-note hospital-later">
                {t(
                  'Guarantee of payment, claims and invoices come later. Nothing here promises payment.',
                )}
              </p>
            )}
          </>
        )}
      </main>
    </div>
  );
}
