import { useEffect, useState, type ReactNode } from 'react';
import { PlaneTakeoff, UsersRound, ChevronRight, ArrowLeft } from 'lucide-react';
import type { Application, CaseDetail } from '../../shared/contracts';
import { api, type ActionProps } from '../lib';
import { Field, PageHeading } from '../components';
import { BorderPicker, PlacePicker, useLaoReferences } from '../references';
import { t } from '../i18n';
import {
  addDays,
  endAfterStartMove,
  lastTripEnd,
  tripEnd,
  vientianeToday,
} from '../../shared/tripDates';
import { useDefaultTripDays } from '../catalog';
import { destinationText, RateCard, JourneyStep } from './shared';
export function NewApplication({
  me,
  busy,
  act,
  next = 'insurance',
}: ActionProps & { next?: 'insurance' | 'tour' }) {
  // Vientiane dates (L1): cover may start today, never earlier (H1).
  const today = vientianeToday(),
    tomorrow = addDays(today, 1);
  // One default trip length from Settings (M7); the end follows it until the person sets it.
  const tripDays = useDefaultTripDays();
  const [startDate, setStartDate] = useState(tomorrow);
  const [endDate, setEndDate] = useState(() => tripEnd(tomorrow, tripDays));
  const [endChosen, setEndChosen] = useState(false);
  useEffect(() => {
    if (!endChosen) setEndDate((end) => (startDate ? tripEnd(startDate, tripDays) : end));
    // Only a new default moves the end; start changes are handled where they happen.
  }, [tripDays]);
  const [destination, setDestination] = useState('');
  const [destinationPlace, setDestinationPlace] = useState<Application['destinationPlace']>();
  const [entryPoint, setEntryPoint] = useState('');
  const [entryBorder, setEntryBorder] = useState<Application['entryBorder']>();
  const { catalog, error: referenceError } = useLaoReferences();
  // Insurance starts the single folding form at step 1; TeleTour keeps its own page.
  const wrapJourney = (form: ReactNode) =>
    next === 'tour' ? (
      form
    ) : (
      <div className="journey" aria-label={t('Application steps')}>
        <JourneyStep index={0} state="active" open summary={t('Dates, destination and entry')}>
          {form}
        </JourneyStep>
        {[1, 2, 3].map((i) => (
          <JourneyStep
            key={i}
            index={i}
            state="locked"
            open={false}
            summary={t('Opens after the step before it')}
          />
        ))}
      </div>
    );
  return (
    <>
      <a href={next === 'tour' ? '#tele-tour' : '#applications'} className="back-link">
        <ArrowLeft size={17} />
        {next === 'tour' ? t('TeleTour cases') : t('All applications')}
      </a>
      <PageHeading
        eyebrow={t('LET’S BEGIN')}
        title={
          me.role === 'customer' ? t('Start an insurance application') : t('Create a group trip')
        }
        subtitle={
          me.role === 'customer'
            ? t(
                'Create a trip draft, then add the insured travellers and choose proposed cover. No policy is issued at this step.',
              )
            : t(
                'Enter the trip once: group insurance and TeleTour both use it. Insure the group first. No document is issued at this step.',
              )
        }
      />
      {me.demoWorkflows === false && (
        // Test finding 1: say before the form, not at Pay, that payment cannot run here.
        <p className="notice" role="note">
          {t(
            'Submitting, payment and cover are not available here yet: no partner contract is live. You can prepare and save a draft, but you cannot submit or pay for it.',
          )}
        </p>
      )}
      {wrapJourney(
        <form
          className={next === 'tour' ? 'panel new-form' : 'new-form'}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            // On the group page the operator picks insurance first (default) or TeleTour first.
            const first =
              next === 'tour' &&
              (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'tour'
                ? 'tour'
                : 'insurance';
            void act(async () => {
              const c = await api<CaseDetail>('/cases', me, 'POST', {
                kind: me.role === 'customer' ? 'individual' : 'group',
                destination,
                ...(destinationPlace ? { destinationPlace } : {}),
                ...(entryPoint.trim() ? { entryPoint: entryPoint.trim() } : {}),
                ...(entryBorder ? { entryBorder } : {}),
                startDate: f.get('startDate'),
                endDate: f.get('endDate'),
                travellers: [],
                itinerary: [],
              });
              location.hash = (first === 'tour' ? 'tour/' : 'case/') + c.id;
            });
          }}
        >
          <div className="form-section-title">
            <span className="small-icon">
              {me.role === 'customer' ? <PlaneTakeoff /> : <UsersRound />}
            </span>
            <div>
              <h2>{me.role === 'customer' ? t('Individual travel') : t('Group trip')}</h2>
              <p>
                {me.role === 'customer'
                  ? t('For you and the people travelling with you.')
                  : t(
                      'Insure the group first, then prepare TeleTour with the same trip and traveller roster.',
                    )}
              </p>
            </div>
          </div>
          <div className="trip-layout">
            <div className="trip-fields">
              {/* One trip form for both entries: insurance and TeleTour read the same fields. */}
              <BorderPicker
                title={t('Planned entry')}
                catalog={catalog}
                value={entryBorder}
                text={entryPoint}
                required={false}
                onChange={(text, border) => {
                  setEntryPoint(text);
                  setEntryBorder(border);
                }}
              />
              {referenceError ? (
                <Field
                  label={t('Destination')}
                  hint={t('The place list is unavailable; enter the destination.')}
                >
                  <input
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    required
                    minLength={2}
                    maxLength={160}
                  />
                </Field>
              ) : (
                <PlacePicker
                  level="district"
                  required
                  title={t('Destination')}
                  catalog={catalog}
                  error={referenceError}
                  value={destinationPlace}
                  onChange={(place) => {
                    setDestinationPlace(place);
                    setDestination(place ? destinationText(place) : '');
                  }}
                />
              )}
              {referenceError && (
                <p className="muted" role="status">
                  {t('Place and border')} {t('references are unavailable. Enter details manually.')}
                </p>
              )}
              <div className="form-grid">
                <Field label={t('Planned entry date / requested cover start')}>
                  <input
                    name="startDate"
                    type="date"
                    min={today}
                    value={startDate}
                    onChange={(e) => {
                      setStartDate(e.target.value);
                      // The end keeps the default length until set, and never falls before the start.
                      if (e.target.value)
                        setEndDate(
                          endChosen
                            ? endAfterStartMove(e.target.value, endDate, tripDays)
                            : tripEnd(e.target.value, tripDays),
                        );
                    }}
                    required
                  />
                </Field>
                <Field label={t('Planned exit date / requested cover end')}>
                  <input
                    name="endDate"
                    type="date"
                    min={startDate}
                    max={startDate ? lastTripEnd(startDate) : undefined}
                    value={endDate}
                    onChange={(e) => {
                      setEndChosen(true);
                      setEndDate(e.target.value);
                    }}
                    required
                  />
                </Field>
              </div>
            </div>
            <RateCard startDate={startDate} endDate={endDate} />
          </div>
          <div className="form-actions">
            <a href={next === 'tour' ? '#tele-tour' : '#applications'} className="button secondary">
              {t('Cancel')}
            </a>
            {next === 'tour' && (
              <button className="button secondary" disabled={busy} value="tour">
                {t('Start with TeleTour')}
              </button>
            )}
            <button className="button primary" disabled={busy} value="insurance">
              {next === 'tour'
                ? t('Continue to group insurance')
                : t('Continue to cover & travellers')}{' '}
              <ChevronRight size={17} />
            </button>
          </div>
        </form>,
      )}
    </>
  );
}
