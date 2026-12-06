import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import {
  Phone,
  MapPin,
  MessageSquareText,
  Hospital,
  HeartPulse,
  TriangleAlert,
  UsersRound,
  ChevronRight,
} from 'lucide-react';
import type { CaseSummary } from '../../shared/contracts';
import { useEmergencyNumbers } from '../catalog';
import { api, type Me } from '../lib';
import { isEnabled } from '../flags';
import { sosDeskFlag, type SosMyCase, type SosStatus } from '../../shared/sos';
import { getLang, t } from '../i18n';
import { focusTrip, localDate } from './tripPhase';
import {
  buildSosMessage,
  clearMedicalId,
  emptyMedicalId,
  loadMedicalId,
  saveMedicalId,
  smsHref,
  type MedicalId,
  type SosLocation,
} from './sosDevice';

export const HOLD_MS = 1500;

type Share =
  | { step: 'idle' }
  | { step: 'confirm' }
  | { step: 'locating' }
  | { step: 'ready'; location: SosLocation | null; problem: string | null };

const locationProblem = (error: GeolocationPositionError | null) => {
  if (!error) return t('This phone or browser cannot share a location.');
  if (error.code === error.PERMISSION_DENIED) return t('Location permission was denied.');
  if (error.code === error.TIMEOUT) return t('Finding your location took too long.');
  return t('Your location is not available right now.');
};

/** Press-and-hold, then one location read and a prepared SMS. Nothing is sent by eTravel. */
function ShareLocation({ reference }: { reference: string | null }) {
  const [share, setShare] = useState<Share>({ step: 'idle' });
  const [progress, setProgress] = useState(0);
  const [hint, setHint] = useState('');
  const hold = useRef<{ start: number; frame: number } | null>(null);
  const done = useRef(false);

  const stopHold = () => {
    if (hold.current) cancelAnimationFrame(hold.current.frame);
    hold.current = null;
    setProgress(0);
  };
  useEffect(() => stopHold, []);

  const locate = () => {
    setShare({ step: 'locating' });
    const geo = typeof navigator !== 'undefined' ? navigator.geolocation : undefined;
    if (!geo) {
      setShare({ step: 'ready', location: null, problem: locationProblem(null) });
      return;
    }
    geo.getCurrentPosition(
      (p) =>
        setShare({
          step: 'ready',
          location: {
            latitude: p.coords.latitude,
            longitude: p.coords.longitude,
            accuracy: p.coords.accuracy,
          },
          problem: null,
        }),
      (e) => setShare({ step: 'ready', location: null, problem: locationProblem(e) }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  };

  const tick = () => {
    if (!hold.current) return;
    const value = Math.min(1, (performance.now() - hold.current.start) / HOLD_MS);
    setProgress(value);
    if (value >= 1) {
      done.current = true;
      stopHold();
      locate();
    } else hold.current.frame = requestAnimationFrame(tick);
  };
  const startHold = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || share.step === 'locating') return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    done.current = false;
    setHint('');
    hold.current = { start: performance.now(), frame: requestAnimationFrame(tick) };
  };
  const endHold = () => {
    if (hold.current && !done.current)
      setHint(t('Keep holding for about 2 seconds, or use “Share without holding”.'));
    stopHold();
  };

  const message =
    share.step === 'ready'
      ? buildSosMessage({ location: share.location, reference, lang: getLang() })
      : '';

  return (
    <section className="sos-card" aria-labelledby="sos-share-title">
      <h2 id="sos-share-title">
        <MapPin size={20} aria-hidden="true" /> {t('Share my location by SMS')}
      </h2>
      <p>
        {t(
          'Your phone reads your location once and writes a text message. You choose who to send it to in your messages app. eTravel does not send or receive it.',
        )}
      </p>
      {share.step === 'ready' ? (
        <div className="sos-ready">
          {share.problem && (
            <p className="sos-problem" role="status">
              {share.problem} {t('You can still send a message without your location.')}
            </p>
          )}
          {share.location && (
            <p role="status">{t('Location found. Check the message, then open it.')}</p>
          )}
          <pre className="sos-message" aria-label={t('Message preview')}>
            {message}
          </pre>
          <a className="button primary full sos-open-sms" href={smsHref(message)}>
            <MessageSquareText size={20} aria-hidden="true" /> {t('Open messages app')}
          </a>
          <div className="sos-row">
            <button type="button" className="button secondary" onClick={locate}>
              {t('Try location again')}
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => setShare({ step: 'idle' })}
            >
              {t('Start again')}
            </button>
          </div>
        </div>
      ) : share.step === 'confirm' ? (
        <div className="sos-confirm" role="group" aria-labelledby="sos-confirm-text">
          <p id="sos-confirm-text">
            {t('Read your location now and prepare a text message? Nothing is sent yet.')}
          </p>
          <div className="sos-row">
            <button type="button" className="button primary" onClick={locate} autoFocus>
              {t('Get my location')}
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => setShare({ step: 'idle' })}
            >
              {t('Cancel')}
            </button>
          </div>
        </div>
      ) : (
        <>
          <button
            type="button"
            className="sos-hold"
            style={{ ['--hold' as string]: String(progress) }}
            aria-describedby="sos-hold-help"
            disabled={share.step === 'locating'}
            onPointerDown={startHold}
            onPointerUp={endHold}
            onPointerCancel={stopHold}
            onLostPointerCapture={endHold}
            onContextMenu={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ')
                setHint(t('Keep holding for about 2 seconds, or use “Share without holding”.'));
            }}
          >
            <span className="sos-hold-fill" aria-hidden="true" />
            <span className="sos-hold-label">
              {share.step === 'locating' ? t('Finding your location…') : t('Hold to share')}
            </span>
          </button>
          <p id="sos-hold-help" className="sos-help">
            {t('Press and hold for about 2 seconds.')}
          </p>
          <p className="sos-help" role="status" aria-live="polite">
            {hint}
          </p>
          <button
            type="button"
            className="button secondary full"
            disabled={share.step === 'locating'}
            onClick={() => setShare({ step: 'confirm' })}
          >
            {t('Share without holding')}
          </button>
        </>
      )}
    </section>
  );
}

const drillStatus = (s: SosStatus) =>
  t(
    {
      open: 'Open',
      acknowledged: 'Acknowledged',
      responder_assigned: 'Responder assigned',
      escalated: 'Escalated',
      resolved: 'Resolved',
    }[s],
  );

/**
 * Desk drills linked to this traveller (ADR-043), shown only while `sos.desk` is on for them
 * and only when one exists. Status only, each labelled as a drill: nobody is coming.
 */
function DrillStatus({ me }: { me: Me }) {
  const [items, setItems] = useState<SosMyCase[]>([]);
  useEffect(() => {
    const abort = new AbortController();
    api<{ items: SosMyCase[] }>('/sos/my-cases', me, 'GET', undefined, abort.signal)
      .then((r) => setItems(r.items))
      .catch(() => setItems([]));
    return () => abort.abort();
  }, [me.userId, me.tenantId]);
  if (items.length === 0) return null;
  return (
    <section className="sos-card" aria-labelledby="sos-drill-title">
      <h2 id="sos-drill-title">{t('Desk drill status (testing)')}</h2>
      <p className="sos-help">
        {t(
          'Drill only. These are training cases for the eTravel desk. Nobody is sent to help and your SOS is not monitored.',
        )}
      </p>
      <ul className="sos-drills">
        {items.map((item) => (
          <li key={item.reference}>
            <strong>
              {item.drill ? t('Drill') : 'SOS'} {item.reference}
            </strong>{' '}
            · {drillStatus(item.status)}
          </li>
        ))}
      </ul>
    </section>
  );
}

const bloodTypes = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

/** Optional medical ID kept only in this browser, per signed-in user; never sent to eTravel. */
function MedicalIdCard({ userId }: { userId: string }) {
  const [saved, setSaved] = useState<MedicalId | null>(() => loadMedicalId(userId));
  const [draft, setDraft] = useState<MedicalId | null>(null);
  const [note, setNote] = useState('');
  const rows: { key: keyof MedicalId; label: string; long?: boolean }[] = [
    { key: 'allergies', label: t('Allergies'), long: true },
    { key: 'conditions', label: t('Medical conditions'), long: true },
    { key: 'medications', label: t('Medications'), long: true },
    { key: 'contactName', label: t('Emergency contact name') },
    { key: 'contactPhone', label: t('Emergency contact phone') },
  ];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    if (!saveMedicalId(userId, draft)) {
      setNote(t('This browser would not save it. Private browsing can block storage.'));
      return;
    }
    setSaved(loadMedicalId(userId));
    setDraft(null);
    setNote(t('Medical ID saved on this device only.'));
  };
  const remove = () => {
    clearMedicalId(userId);
    setSaved(null);
    setDraft(null);
    setNote(t('Medical ID deleted from this device.'));
  };
  return (
    <section className="sos-card" aria-labelledby="sos-medical-title">
      <h2 id="sos-medical-title">
        <HeartPulse size={20} aria-hidden="true" /> {t('Medical ID')}
      </h2>
      <p>
        {t(
          'Optional. Stored only in this browser on this phone and never sent to eTravel. Anyone who can open this app on this phone can read it. It is deleted when you sign out.',
        )}
      </p>
      {draft ? (
        <form className="sos-medical-form" onSubmit={submit}>
          <label className="field">
            <span>{t('Blood type')}</span>
            <select
              value={draft.bloodType}
              onChange={(e) => setDraft({ ...draft, bloodType: e.target.value })}
            >
              <option value="">{t('Not known')}</option>
              {bloodTypes.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
          {rows.map((r) => (
            <label key={r.key} className="field">
              <span>{r.label}</span>
              {r.long ? (
                <textarea
                  rows={2}
                  maxLength={500}
                  value={draft[r.key]}
                  onChange={(e) => setDraft({ ...draft, [r.key]: e.target.value })}
                />
              ) : (
                <input
                  type={r.key === 'contactPhone' ? 'tel' : 'text'}
                  autoComplete="off"
                  maxLength={r.key === 'contactPhone' ? 40 : 160}
                  value={draft[r.key]}
                  onChange={(e) => setDraft({ ...draft, [r.key]: e.target.value })}
                />
              )}
            </label>
          ))}
          <div className="sos-row">
            <button type="submit" className="button primary">
              {t('Save on this device')}
            </button>
            <button type="button" className="button secondary" onClick={() => setDraft(null)}>
              {t('Cancel')}
            </button>
          </div>
        </form>
      ) : saved ? (
        <>
          <dl className="sos-medical">
            <div>
              <dt>{t('Blood type')}</dt>
              <dd>{saved.bloodType || t('Not known')}</dd>
            </div>
            {rows
              .filter((r) => saved[r.key].trim())
              .map((r) => (
                <div key={r.key}>
                  <dt>{r.label}</dt>
                  <dd>
                    {r.key === 'contactPhone' ? (
                      <a href={`tel:${saved.contactPhone.replace(/[^\d+]/g, '')}`}>
                        {saved.contactPhone}
                      </a>
                    ) : (
                      saved[r.key]
                    )}
                  </dd>
                </div>
              ))}
          </dl>
          <div className="sos-row">
            <button
              type="button"
              className="button secondary"
              onClick={() => setDraft({ ...saved })}
            >
              {t('Edit medical ID')}
            </button>
            <button type="button" className="button secondary sos-delete" onClick={remove}>
              {t('Delete medical ID')}
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          className="button secondary full"
          onClick={() => setDraft({ ...emptyMedicalId })}
        >
          {t('Add medical ID')}
        </button>
      )}
      <p className="sos-help" role="status" aria-live="polite">
        {note}
      </p>
    </section>
  );
}

/**
 * SOS v1 (ADR-030). No 24/7 desk exists, so this screen never promises a response: it puts
 * emergency numbers one tap away, prepares an SMS the traveller sends themselves, and shows
 * an optional on-device medical ID. The only server call is the desk drill status, made
 * only while `sos.desk` is on (ADR-043); the live alert (`sos.live_alert`) is not offered.
 */
export function TravellerSos({
  me,
  cases,
  today = localDate(new Date()),
}: {
  me: Me;
  cases: CaseSummary[];
  today?: string;
}) {
  const lao = getLang() === 'lo';
  const emergencyNumbers = useEmergencyNumbers();
  const focus = focusTrip(cases, today);
  const current = focus.phase === 'during' || focus.phase === 'before' ? focus.trip : null;
  return (
    <div className="traveller-sos">
      <h1>SOS</h1>
      <div className="sos-warning" role="note">
        <TriangleAlert size={22} aria-hidden="true" />
        <p>
          <strong>{t('This is not a monitored emergency service.')}</strong>{' '}
          {t('Call emergency services first.')}
        </p>
      </div>

      <section aria-labelledby="sos-numbers-title">
        <h2 id="sos-numbers-title" className="sos-section-title">
          {t('Emergency numbers in Laos')}
        </h2>
        <ul className="sos-numbers">
          {emergencyNumbers.map((n) => (
            <li key={n.id}>
              <a className="sos-call" href={`tel:${n.number}`} data-number={n.id}>
                <Phone size={24} aria-hidden="true" />
                <span className="sos-call-text">
                  <span className="sos-call-label">{lao ? n.label.lo : n.label.en}</span>{' '}
                  <span className="sos-call-number">{n.number}</span>
                </span>
              </a>
              {n.status === 'unconfirmed' && (
                <span className="sos-pending">{t('Pending Ministry confirmation')}</span>
              )}
            </li>
          ))}
        </ul>
        <p className="sos-help">
          {t(
            'These numbers are commonly published. The Ministry of Public Security has not confirmed them for this app yet.',
          )}
        </p>
      </section>

      {current?.kind === 'group' && (
        <section className="sos-card" aria-labelledby="sos-group-title">
          <h2 id="sos-group-title">
            <UsersRound size={20} aria-hidden="true" /> {t('Call your tour operator')}
          </h2>
          <p>
            {t(
              'You are on group trip {reference}. Call your tour operator or guide on the number they gave you.',
            ).replace('{reference}', current.reference)}
          </p>
          <p className="sos-help">
            {t(
              'Your agency is not notified automatically. Tell them yourself after you have called emergency services.',
            )}
          </p>
        </section>
      )}

      <ShareLocation reference={current?.reference ?? null} />

      <a className="sos-link" href="#hospitals">
        <Hospital size={22} aria-hidden="true" />
        <span>{t('Find a hospital or clinic')}</span>
        <ChevronRight size={20} aria-hidden="true" />
      </a>

      <MedicalIdCard key={me.userId} userId={me.userId} />

      {isEnabled(me, sosDeskFlag) && <DrillStatus me={me} />}
    </div>
  );
}
