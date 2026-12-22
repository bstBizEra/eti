import { useEffect, useRef, useState } from 'react';
import { travelDays } from '../../shared/products';
import { ArrowUpRight, CalendarDays, Copy } from 'lucide-react';
import type { Application, CaseDetail } from '../../shared/contracts';
import { api, date, destinationLabel, type ActionProps } from '../lib';
import { Field, Badge } from '../components';
import { BorderPicker, PlacePicker, useLaoReferences, useVillageNames } from '../references';
import { t } from '../i18n';
import { caseInsuranceStage, sharedDraftPayload } from './shared';
import { baseDayFieldRule, type TeletourCase, type TeletourReadiness } from '../../shared/teletour';
import { FieldNote, PolicyNote, ReadinessChecklist, openComments } from './TeleTour';
import { placeRefEn, villageEn } from '../../shared/placeNames';
import { pointLabel } from '../../shared/checkpointNames';
export function TourEditor({
  detail,
  me,
  busy,
  act,
  teletour = null,
}: ActionProps & { detail: CaseDetail; teletour?: TeletourCase | null }) {
  const tour = detail.tour;
  // teletour.v2 (ADR-036): comments pinned by reviewers and the readiness checklist.
  const comments = openComments(teletour);
  const [readiness, setReadiness] = useState<TeletourReadiness | null>(null);
  const [passportDeclared, setPassportDeclared] = useState(false);
  const shared = sharedDraftPayload(detail);
  const entry =
    detail.insuranceEntry ??
    (tour && ['RETURNED', 'REJECTED'].includes(tour.status) && !shared.entryPoint
      ? tour.payload
      : shared);
  const { catalog, error: referenceError } = useLaoReferences();
  const villageNames = useVillageNames();
  const [reviewing, setReviewing] = useState(false);
  const [assignmentPage, setAssignmentPage] = useState(0);
  const [vehicleResult, setVehicleResult] = useState('');
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  // L4 (7 Dec retest): on a long plan the browser bubble alone hides what is missing, so a
  // summary above the review button lists every empty required field with a jump to it.
  // N4 (12 Dec test): the review button stays active; a daily plan that does not cover every
  // travel day is listed in the same summary, with a jump to "Generate days".
  const [missing, setMissing] = useState<{ label: string; el: HTMLElement; plan?: true }[]>([]);
  const missingCheck = useRef(false);
  const generateButton = useRef<HTMLButtonElement>(null);
  const listMissing = (form: HTMLFormElement) =>
    setMissing([
      ...[...form.querySelectorAll<HTMLInputElement>('input:invalid, select:invalid')].map((el) => {
        const field = el.id
          ? form.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent?.trim()
          : undefined;
        const day = el.closest('fieldset.itinerary-day')?.querySelector('legend')?.textContent;
        const label = field || el.getAttribute('aria-label') || t('Required field');
        return { label: day ? `${day} · ${label}` : label, el };
      }),
      ...(planShort && generateButton.current
        ? [
            {
              label: `${t('Daily travel plan')} · ${t('press Generate days')}`,
              el: generateButton.current,
              plan: true as const,
            },
          ]
        : []),
    ]);
  const entryInput = useRef<HTMLInputElement>(null);
  const reviewed = useRef(false);
  const [p, setP] = useState<Application>(() => {
    const prior = tour?.payload ?? detail.payload;
    const legacyRoster = detail.payload.travellers.some((row) => !row.membershipId);
    const currentIds = new Set(detail.payload.travellers.map((row) => row.membershipId));
    const priorVehicles = prior.vehicles
      ?.map((vehicle) => ({
        ...vehicle,
        travellerIds: vehicle.travellerIds.filter((id) => currentIds.has(id)),
      }))
      .filter((vehicle) => vehicle.travellerIds.length);
    return {
      ...detail.payload,
      ...prior,
      vehicleLicence: legacyRoster ? prior.vehicleLicence : undefined,
      vehicles: legacyRoster
        ? undefined
        : priorVehicles?.length
          ? priorVehicles
          : [
              {
                number: prior.vehicleLicence?.number ?? '',
                expiresOn: prior.vehicleLicence?.expiresOn ?? '',
                capacity:
                  prior.vehicleLicence?.capacity ?? Math.max(1, detail.payload.travellers.length),
                travellerIds: detail.payload.travellers.flatMap((row) =>
                  row.membershipId ? [row.membershipId] : [],
                ),
              },
            ],
      startDate: detail.payload.startDate,
      endDate: detail.payload.endDate,
      destination: detail.payload.destination,
      destinationPlace: detail.payload.destinationPlace,
      entryPoint: entry.entryPoint,
      entryBorder: entry.entryBorder,
      travellers: detail.payload.travellers,
      itinerary: tour?.payload.itinerary ?? detail.payload.itinerary,
    };
  });
  // M3 (13 Dec data-input review): a new tour starts from the licences this agency declared
  // on its earlier TeleTour versions instead of retyping them. Only an empty company licence
  // is filled, and the form says where it came from.
  const recent = teletour?.recentLicences;
  const [prefilled, setPrefilled] = useState(false);
  useEffect(() => {
    if (!editable || !recent?.company || p.companyLicence?.number || prefilled) return;
    setP((current) =>
      current.companyLicence?.number ? current : { ...current, companyLicence: recent.company! },
    );
    setPrefilled(true);
  }, [recent]);
  // M4: route and accommodation every day; meals and shopping only when the TeleTour review
  // policy in Settings says so (ADR-100).
  const dayRule = teletour?.policy ?? baseDayFieldRule;
  const dayRequired = {
    route: true,
    meals: dayRule.requireMeals,
    stay: true,
    shopping: dayRule.requireShopping,
  };
  const dayLabel = {
    route: t('Route'),
    meals: t('Meals'),
    stay: t('Accommodation'),
    shopping: t('Shopping'),
  };
  const expiresTooSoon = (expiresOn: string | undefined) =>
    !!expiresOn && !!p.endDate && expiresOn < p.endDate;
  const planDays = travelDays(p.startDate, p.endDate);
  const planShort = p.itinerary.length !== planDays;
  // The plan entry leaves the summary once "Generate days" fixes it (a click, not a change).
  const shownMissing = planShort ? missing : missing.filter((item) => !item.plan);
  const legacyRoster = p.travellers.some((row) => !row.membershipId);
  const assignmentPageSize = 20;
  const firstAssignment = assignmentPage * assignmentPageSize;
  const assignmentPages = Math.ceil(p.travellers.length / assignmentPageSize);
  const assignedIds = new Set(p.vehicles?.flatMap((vehicle) => vehicle.travellerIds));
  const assignedCount = p.travellers.filter(
    (row) => row.membershipId && assignedIds.has(row.membershipId),
  ).length;
  const vehicleSeats = p.vehicles?.reduce((total, vehicle) => total + vehicle.capacity, 0) ?? 0;
  const canDistribute =
    (p.vehicles?.length ?? 0) > 0 &&
    p.travellers.length > 0 &&
    p.travellers.every((row) => row.membershipId) &&
    p.vehicles?.every(
      (vehicle) =>
        Number.isInteger(vehicle.capacity) && vehicle.capacity >= 1 && vehicle.capacity <= 1000,
    ) &&
    vehicleSeats >= p.travellers.length;
  const assignmentPager =
    assignmentPages > 1 ? (
      <nav className="page-controls traveller-pages" aria-label={t('Vehicle assignment pages')}>
        <span className="list-count">
          {t('Travellers')} {firstAssignment + 1}–
          {Math.min(firstAssignment + assignmentPageSize, p.travellers.length)} {t('of')}{' '}
          {p.travellers.length}
        </span>
        <select
          aria-label={t('Vehicle assignment page')}
          value={assignmentPage}
          onChange={(event) => setAssignmentPage(Number(event.target.value))}
        >
          {Array.from({ length: assignmentPages }, (_, page) => (
            <option key={page} value={page}>
              {t('Page')} {page + 1} {t('of')} {assignmentPages}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="button secondary"
          disabled={assignmentPage === 0}
          onClick={() => setAssignmentPage(assignmentPage - 1)}
        >
          {t('Previous travellers')}
        </button>
        <button
          type="button"
          className="button secondary"
          disabled={assignmentPage >= assignmentPages - 1}
          onClick={() => setAssignmentPage(assignmentPage + 1)}
        >
          {t('Next travellers')}
        </button>
      </nav>
    ) : null;
  useEffect(() => {
    if (!teletour || !reviewing) return;
    const abort = new AbortController();
    setReadiness(null);
    api<TeletourReadiness>(
      `/teletour/cases/${detail.id}/readiness`,
      me,
      'POST',
      { payload: p, passportValidityDeclared: passportDeclared },
      abort.signal,
    ).then(setReadiness, () => undefined);
    return () => abort.abort();
    // p is fixed while reviewing; the declaration toggles a fresh check.
  }, [teletour, reviewing, passportDeclared, detail.id, me]);
  useEffect(() => {
    if (reviewing) {
      reviewed.current = true;
      reviewHeading.current?.focus();
    } else if (reviewed.current) entryInput.current?.focus();
  }, [reviewing]);
  const editable =
    me.role === 'submitter' &&
    (!tour || ['RETURNED', 'REJECTED'].includes(tour.status) || detail.tourNeedsResubmission);
  function generateDays() {
    const days: Application['itinerary'] = [];
    for (
      let t = Date.parse(p.startDate);
      t <= Date.parse(p.endDate) && days.length < 90;
      t += 86400000
    ) {
      const day = new Date(t).toISOString().slice(0, 10);
      days.push(
        p.itinerary.find((row) => row.date === day) ?? {
          date: day,
          route: '',
          meals: '',
          stay: '',
          shopping: dayRule.requireShopping ? 'None' : '',
        },
      );
    }
    setP({ ...p, itinerary: days });
  }
  return (
    <section className="panel" id="teletour">
      <div className="section-title">
        <div>
          <span className="eyebrow">{t('SEPARATE GROUP WORKFLOW')}</span>
          <h2>{t('Plan and evidence')}</h2>
        </div>
        <Badge value={tour?.status ?? 'NOT_SUBMITTED'} />
      </div>
      <p className="muted">
        {t('The shared trip and')} {p.travellers.length}{' '}
        {t(p.travellers.length === 1 ? 'traveller' : 'travellers')}{' '}
        {t(
          'are reused. Each TeleTour submission creates a separate immutable version. Local reviewer decisions are demonstrations, not government permits.',
        )}
      </p>
      {tour && (
        <p>
          {t('TeleTour version')} {tour.version} {t('· snapshot')}{' '}
          <code>{tour.snapshotHash.slice(0, 16)}…</code>
        </p>
      )}
      {tour &&
        ['tourism', 'security'].map((stage) => {
          const decision = tour.decisions.find((item) => item.stage === stage);
          return (
            <p key={stage}>
              {stage === 'tourism' ? t('Tourism') : t('Public security')}:{' '}
              {decision ? (
                <>
                  <Badge value={decision.outcome} /> {decision.reason}
                </>
              ) : (
                t('Awaiting assigned reviewer')
              )}
            </p>
          );
        })}
      {detail.tourNeedsResubmission && (
        <p className="notice" role="status">
          {t(
            'The roster changed after this TeleTour version was reviewed. Its review no longer applies: submit a new version for Tourism and Public Security review.',
          )}
        </p>
      )}
      {me.role === 'preparer' && (
        <p>{t('Only a submitter in this workspace can submit a TeleTour version.')}</p>
      )}
      {editable && !reviewing && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (planShort) {
              listMissing(event.currentTarget);
              return;
            }
            setMissing([]);
            setReviewing(true);
          }}
          onInvalidCapture={(event) => {
            // One invalid event per field: collect them all once, after the last one.
            if (missingCheck.current) return;
            missingCheck.current = true;
            const form = event.currentTarget;
            queueMicrotask(() => {
              missingCheck.current = false;
              listMissing(form);
            });
          }}
          onChangeCapture={(event) => {
            if (missing.length) {
              const form = event.currentTarget;
              requestAnimationFrame(() => listMissing(form));
            }
          }}
        >
          <div className="form-grid">
            {detail.insuranceEntry ? (
              <Field label={t('Entry checkpoint · frozen with insurance')}>
                <input ref={entryInput} readOnly value={p.entryPoint ?? ''} />
              </Field>
            ) : (
              <BorderPicker
                title={t('Entry')}
                catalog={catalog}
                value={p.entryBorder}
                text={p.entryPoint ?? ''}
                inputRef={entryInput}
                onChange={(entryPoint, entryBorder) => setP({ ...p, entryPoint, entryBorder })}
              />
            )}
            <BorderPicker
              title={t('Exit')}
              catalog={catalog}
              value={p.exitBorder}
              text={p.exitPoint ?? ''}
              onChange={(exitPoint, exitBorder) => setP({ ...p, exitPoint, exitBorder })}
            />
          </div>
          <FieldNote comments={comments} field="entryPoint" />
          <FieldNote comments={comments} field="exitPoint" />
          {referenceError && (
            <p className="muted" role="status">
              {t('Border references are unavailable. Enter checkpoint details manually.')}
            </p>
          )}
          <div className="notice">
            <strong>{t('Licence declarations · unverified')}</strong>
            <span>
              {t(
                'References are checked locally for completeness and dates only. They are not authority verified.',
              )}
            </span>
          </div>
          {(['companyLicence', 'guideLicence'] as const).map((key) => (
            <fieldset className="licence-form" key={key}>
              <legend>
                {key === 'companyLicence' ? t('Company') : t('Guide')} {t('licence')}
              </legend>
              <FieldNote comments={comments} field={key} />
              {key === 'companyLicence' && prefilled && (
                <p className="muted" role="status">
                  {t("Filled from your agency's last TeleTour. Check it is still current.")}
                </p>
              )}
              {key === 'guideLicence' && editable && !!recent?.guides.length && (
                <Field label={t('Guide from an earlier tour')}>
                  <select
                    value=""
                    onChange={(e) => {
                      const guide = recent.guides[Number(e.target.value)];
                      if (guide) setP({ ...p, guideLicence: { ...guide } });
                    }}
                  >
                    <option value="">{t('Choose a guide')}</option>
                    {recent.guides.map((guide, i) => (
                      <option key={guide.number} value={i}>
                        {guide.number} · {t('Valid until').toLowerCase()} {date(guide.expiresOn)}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <div className="form-grid">
                <Field label={t('Licence reference')}>
                  <input
                    required
                    minLength={2}
                    maxLength={80}
                    value={p[key]?.number ?? ''}
                    onChange={(e) =>
                      setP({
                        ...p,
                        [key]: {
                          ...p[key],
                          number: e.target.value,
                          expiresOn: p[key]?.expiresOn ?? '',
                        },
                      })
                    }
                  />
                </Field>
                <Field label={t('Valid until')}>
                  <input
                    required
                    type="date"
                    value={p[key]?.expiresOn ?? ''}
                    onChange={(e) =>
                      setP({
                        ...p,
                        [key]: {
                          ...p[key],
                          number: p[key]?.number ?? '',
                          expiresOn: e.target.value,
                        },
                      })
                    }
                  />
                </Field>
              </div>
              {expiresTooSoon(p[key]?.expiresOn) && (
                <p className="warning-copy" role="status">
                  {t('This licence expires before the trip ends. Ministry review will refuse it.')}
                </p>
              )}
            </fieldset>
          ))}
          {legacyRoster ? (
            <fieldset className="licence-form">
              <legend>{t('Legacy vehicle licence')}</legend>
              <p className="muted">
                {t(
                  'This historical roster has no stable traveller IDs. Its single vehicle declaration remains available for an amendment.',
                )}
              </p>
              <div className="form-grid">
                <Field label={t('Licence reference')}>
                  <input
                    required
                    minLength={2}
                    maxLength={80}
                    value={p.vehicleLicence?.number ?? ''}
                    onChange={(e) =>
                      setP({
                        ...p,
                        vehicleLicence: {
                          number: e.target.value,
                          expiresOn: p.vehicleLicence?.expiresOn ?? '',
                          capacity: p.vehicleLicence?.capacity ?? p.travellers.length,
                        },
                      })
                    }
                  />
                </Field>
                <Field label={t('Valid until')}>
                  <input
                    required
                    type="date"
                    value={p.vehicleLicence?.expiresOn ?? ''}
                    onChange={(e) =>
                      setP({
                        ...p,
                        vehicleLicence: {
                          number: p.vehicleLicence?.number ?? '',
                          expiresOn: e.target.value,
                          capacity: p.vehicleLicence?.capacity ?? p.travellers.length,
                        },
                      })
                    }
                  />
                </Field>
                <Field label={t('Passenger capacity')}>
                  <input
                    required
                    type="number"
                    min={p.travellers.length}
                    max={1000}
                    value={p.vehicleLicence?.capacity ?? p.travellers.length}
                    onChange={(e) =>
                      setP({
                        ...p,
                        vehicleLicence: {
                          number: p.vehicleLicence?.number ?? '',
                          expiresOn: p.vehicleLicence?.expiresOn ?? '',
                          capacity: Number(e.target.value),
                        },
                      })
                    }
                  />
                </Field>
              </div>
            </fieldset>
          ) : (
            <>
              <div className="section-title">
                <div>
                  <h3>{t('Vehicles and traveller assignments')}</h3>
                  <FieldNote comments={comments} field="vehicles" />
                  <p className="muted">
                    {assignedCount} {t('of')} {p.travellers.length}{' '}
                    {t(
                      'travellers assigned. Each traveller must have one vehicle; capacity is checked per vehicle.',
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() =>
                    setP({
                      ...p,
                      vehicles: [
                        ...(p.vehicles ?? []),
                        { number: '', expiresOn: '', capacity: 1, travellerIds: [] },
                      ],
                    })
                  }
                >
                  {t('Add vehicle')}
                </button>
              </div>
              {p.vehicles?.map((vehicle, index) => (
                <fieldset className="licence-form" key={index}>
                  <legend>
                    {t('Vehicle')} {index + 1} · {vehicle.travellerIds.length} {t('assigned')}
                  </legend>
                  <div className="form-grid">
                    <Field label={t('Licence reference')}>
                      <input
                        required
                        minLength={2}
                        maxLength={80}
                        value={vehicle.number}
                        onChange={(e) =>
                          setP({
                            ...p,
                            vehicles: p.vehicles?.map((row, i) =>
                              i === index ? { ...row, number: e.target.value } : row,
                            ),
                          })
                        }
                      />
                    </Field>
                    <Field label={t('Valid until')}>
                      <input
                        required
                        type="date"
                        value={vehicle.expiresOn}
                        onChange={(e) =>
                          setP({
                            ...p,
                            vehicles: p.vehicles?.map((row, i) =>
                              i === index ? { ...row, expiresOn: e.target.value } : row,
                            ),
                          })
                        }
                      />
                    </Field>
                    <Field label={t('Passenger capacity')}>
                      <input
                        required
                        type="number"
                        min={1}
                        max={1000}
                        value={vehicle.capacity}
                        onChange={(e) =>
                          setP({
                            ...p,
                            vehicles: p.vehicles?.map((row, i) =>
                              i === index ? { ...row, capacity: Number(e.target.value) } : row,
                            ),
                          })
                        }
                      />
                    </Field>
                  </div>
                  {(p.vehicles?.length ?? 0) > 1 && (
                    <button
                      type="button"
                      className="button secondary"
                      disabled={vehicle.travellerIds.length > 0}
                      onClick={() =>
                        setP({ ...p, vehicles: p.vehicles?.filter((_, i) => i !== index) })
                      }
                    >
                      {t('Remove empty vehicle')}
                    </button>
                  )}
                </fieldset>
              ))}
              {(p.vehicles?.length ?? 0) > 0 && (
                <div className="form-actions">
                  <button
                    type="button"
                    className="button secondary"
                    disabled={busy || !canDistribute}
                    onClick={() => {
                      const ids = p.travellers.flatMap((row) =>
                        row.membershipId ? [row.membershipId] : [],
                      );
                      let next = 0;
                      const vehicles = p.vehicles
                        ?.map((vehicle) => {
                          const travellerIds = ids.slice(next, next + vehicle.capacity);
                          next += vehicle.capacity;
                          return { ...vehicle, travellerIds };
                        })
                        .filter((vehicle) => vehicle.travellerIds.length > 0);
                      setP({ ...p, vehicles });
                      const removed = (p.vehicles?.length ?? 0) - (vehicles?.length ?? 0);
                      setVehicleResult(
                        t(
                          removed === 1
                            ? 'Draft assignments updated. {n} unused vehicle removed.'
                            : 'Draft assignments updated. {n} unused vehicles removed.',
                        ).replace('{n}', String(removed)),
                      );
                    }}
                  >
                    {t('Redistribute roster and remove unused vehicles')}
                  </button>
                  <span className="muted">
                    {vehicleSeats} {t('seats for')} {p.travellers.length}{' '}
                    {t(
                      'travellers. Replaces draft assignments in roster order and removes vehicles left empty. Review before submission.',
                    )}
                  </span>
                  <span role="status">{vehicleResult}</span>
                </div>
              )}
              <div className="traveller-summary" role="list">
                {p.travellers
                  .slice(firstAssignment, firstAssignment + assignmentPageSize)
                  .map((traveller, offset) => {
                    const index = firstAssignment + offset;
                    return (
                      <div key={traveller.membershipId ?? index} role="listitem">
                        <span>
                          {traveller.name} {t('· document ending')}{' '}
                          {traveller.documentNumber.slice(-3)}
                        </span>
                        <Field label={`${t('Vehicle for traveller')} ${index + 1}`}>
                          <select
                            required
                            value={
                              p.vehicles?.findIndex((vehicle) =>
                                vehicle.travellerIds.includes(traveller.membershipId ?? ''),
                              ) ?? -1
                            }
                            onChange={(e) => {
                              const id = traveller.membershipId;
                              if (!id) return;
                              const selected = Number(e.target.value);
                              setP({
                                ...p,
                                vehicles: p.vehicles?.map((vehicle, i) => ({
                                  ...vehicle,
                                  travellerIds: [
                                    ...vehicle.travellerIds.filter((member) => member !== id),
                                    ...(i === selected ? [id] : []),
                                  ],
                                })),
                              });
                            }}
                          >
                            <option value={-1}>{t('Select vehicle')}</option>
                            {p.vehicles?.map((_, i) => (
                              <option key={i} value={i}>
                                {t('Vehicle')} {i + 1}
                              </option>
                            ))}
                          </select>
                        </Field>
                      </div>
                    );
                  })}
              </div>
              {assignmentPager}
            </>
          )}
          <div className="section-title">
            <div>
              <h3>{t('Daily travel plan')}</h3>
              <p className="muted">
                {t(
                  'Route and accommodation for every travel day; meals and shopping when they apply.',
                )}
              </p>
              <FieldNote comments={comments} field="itinerary" />
            </div>
            <button
              ref={generateButton}
              type="button"
              className="button secondary"
              onClick={generateDays}
            >
              <CalendarDays size={16} /> {t('Generate days')}
            </button>
          </div>
          {p.itinerary.map((day, i) => (
            <fieldset className="itinerary-day" key={day.date}>
              <legend>{date(day.date)}</legend>
              {i > 0 && (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => {
                    const before = p.itinerary[i - 1];
                    setP({
                      ...p,
                      itinerary: p.itinerary.map((row, n) =>
                        n === i
                          ? {
                              ...row,
                              route: before.route,
                              meals: before.meals,
                              stay: before.stay,
                              stayPlace: before.stayPlace,
                              shopping: before.shopping,
                            }
                          : row,
                      ),
                    });
                  }}
                >
                  <Copy size={14} /> {t('Copy previous day')}
                  <span className="visually-hidden"> {date(day.date)}</span>
                </button>
              )}
              <div className="form-grid">
                {(['route', 'meals', 'stay', 'shopping'] as const).map((key) => (
                  <Field
                    key={key}
                    label={dayRequired[key] ? dayLabel[key] : `${dayLabel[key]} ${t('(optional)')}`}
                  >
                    <input
                      required={dayRequired[key]}
                      maxLength={300}
                      value={day[key]}
                      onChange={(e) =>
                        setP({
                          ...p,
                          itinerary: p.itinerary.map((row, n) =>
                            n === i
                              ? {
                                  ...row,
                                  [key]: e.target.value,
                                  ...(key === 'stay' ? { stayPlace: undefined } : {}),
                                }
                              : row,
                          ),
                        })
                      }
                    />
                  </Field>
                ))}
              </div>
              <PlacePicker
                key={`${day.date}:${day.stay}`}
                title={t('Accommodation location')}
                catalog={catalog}
                error={referenceError}
                value={day.stayPlace}
                onChange={(place) =>
                  setP({
                    ...p,
                    itinerary: p.itinerary.map((row, n) =>
                      n === i
                        ? {
                            ...row,
                            stayPlace: place,
                          }
                        : row,
                    ),
                  })
                }
              />
            </fieldset>
          ))}
          <p className="licence-status">
            <span>{t('Group insurance')}</span>
            <Badge value={caseInsuranceStage(detail)} />
          </p>
          {shownMissing.length > 0 && (
            <div className="notice missing-summary" role="alert" aria-labelledby="tour-missing">
              <strong id="tour-missing">
                {shownMissing.length === 1
                  ? t('1 required field is empty')
                  : `${shownMissing.length} ${t('required fields are empty')}`}
              </strong>
              <ul>
                {shownMissing.map(({ label, el }, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => {
                        el.focus({ preventScroll: true });
                        el.scrollIntoView({ block: 'center' });
                      }}
                    >
                      {label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {planShort && (
            <p className="muted" id="tour-plan-hint">
              {t('Daily travel plan')}: {p.itinerary.length} / {planDays} {t('days')}.{' '}
              {t('Press Generate days to add one plan per travel day.')}
            </p>
          )}
          <button
            className="button primary"
            disabled={busy}
            aria-describedby={planShort ? 'tour-plan-hint' : undefined}
          >
            {t('Review TeleTour version')} <ArrowUpRight size={16} />
          </button>
        </form>
      )}
      {editable && reviewing && (
        <div role="region" aria-labelledby="tour-review-title">
          <h3 id="tour-review-title" ref={reviewHeading} tabIndex={-1}>
            {t('Review TeleTour version')} {(tour?.version ?? 0) + 1}
          </h3>
          <p className="muted">
            {t(
              'Confirm the shared trip, roster and declared evidence. Submission freezes this version for separate Tourism and Public Security demonstration review.',
            )}
          </p>
          <dl className="summary-grid">
            <div>
              <dt>{t('Trip and dates')}</dt>
              <dd>
                {destinationLabel(p.destination)} · {date(p.startDate)} – {date(p.endDate)}
                {p.destinationPlace && (
                  <small>
                    {' '}
                    · {placeRefEn('province', p.destinationPlace.province)} /{' '}
                    {placeRefEn('district', p.destinationPlace.district)}
                    {p.destinationPlace.village
                      ? ` / ${villageEn(villageNames, p.destinationPlace.village.id, p.destinationPlace.village.en)}`
                      : ''}
                  </small>
                )}
              </dd>
            </div>
            <div>
              <dt>{t('Border of Access · planned entry and exit')}</dt>
              <dd>
                {pointLabel(p.entryPoint, p.entryBorder)} → {pointLabel(p.exitPoint, p.exitBorder)}
                {(p.entryBorder || p.exitBorder) && (
                  <small>
                    {' '}
                    {t('· reference IDs')} {p.entryBorder?.id ?? t('manual')} →{' '}
                    {p.exitBorder?.id ?? t('manual')}
                    {t('; catalog only')}
                  </small>
                )}
              </dd>
            </div>
          </dl>
          <h4>
            {t('Traveller roster ·')} {p.travellers.length}
          </h4>
          {p.vehicles && (
            <p className="muted">
              {assignedCount} {t('of')} {p.travellers.length} {t('travellers assigned across')}{' '}
              {p.vehicles.length} {t('vehicles.')}
            </p>
          )}
          <div className="traveller-summary" role="list">
            {p.travellers
              .slice(firstAssignment, firstAssignment + assignmentPageSize)
              .map((traveller, offset) => {
                const index = firstAssignment + offset;
                return (
                  <div key={traveller.membershipId ?? index} role="listitem">
                    <span className="mini-avatar">{index + 1}</span>
                    <strong>{traveller.name}</strong>
                    <span>
                      {traveller.nationality} {t('· document ending')}{' '}
                      {traveller.documentNumber.slice(-3)}
                      {' · '}
                      {t('Vehicle')}{' '}
                      {(p.vehicles?.findIndex((vehicle) =>
                        vehicle.travellerIds.includes(traveller.membershipId ?? ''),
                      ) ?? -1) + 1 || t('unassigned')}
                    </span>
                  </div>
                );
              })}
          </div>
          {assignmentPager}
          <h4>{t('Licence declarations · unverified')}</h4>
          <dl className="summary-grid">
            {(['companyLicence', 'guideLicence'] as const).map((key) => (
              <div key={key}>
                <dt>{key === 'companyLicence' ? t('Company') : t('Guide')}</dt>
                <dd>
                  {p[key]?.number} {t('· valid until')} {p[key]?.expiresOn}
                </dd>
              </div>
            ))}
            {p.vehicles?.map((vehicle, index) => (
              <div key={index}>
                <dt>
                  {t('Vehicle')} {index + 1}
                </dt>
                <dd>
                  {vehicle.number} {t('· valid until')} {vehicle.expiresOn} · {vehicle.capacity}{' '}
                  {t('seats ·')} {vehicle.travellerIds.length} {t('assigned')}
                </dd>
              </div>
            ))}
            {p.vehicleLicence && (
              <div>
                <dt>{t('Legacy vehicle')}</dt>
                <dd>
                  {p.vehicleLicence.number} {t('· valid until')} {p.vehicleLicence.expiresOn} ·{' '}
                  {p.vehicleLicence.capacity} {t('seats')}
                </dd>
              </div>
            )}
          </dl>
          <h4>{t('Daily travel plan')}</h4>
          <div role="list">
            {p.itinerary.map((day) => (
              <div className="itinerary-day" key={day.date} role="listitem">
                <strong>{date(day.date)}</strong>
                <p>
                  {t('Route:')} {day.route}
                </p>
                <p>
                  {t('Meals:')} {day.meals || t('None')}
                </p>
                <p>
                  {t('Accommodation:')} {day.stay}
                </p>
                {day.stayPlace && (
                  <p>
                    {t('Location:')} {placeRefEn('province', day.stayPlace.province)} /{' '}
                    {placeRefEn('district', day.stayPlace.district)} /{' '}
                    {villageEn(villageNames, day.stayPlace.village.id, day.stayPlace.village.en)}{' '}
                    {t('· reference')} {day.stayPlace.village.id}
                  </p>
                )}
                <p>
                  {t('Shopping:')} {day.shopping || t('None')}
                </p>
              </div>
            ))}
          </div>
          {teletour && (
            <section className="readiness-panel" aria-labelledby="readiness-title">
              <h4 id="readiness-title">{t('Readiness checklist')}</h4>
              <p className="muted">
                {t('Every item must be ready before this version can be submitted.')}
              </p>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={passportDeclared}
                  onChange={(event) => setPassportDeclared(event.target.checked)}
                />
                <span>
                  {t('I confirm every traveller’s passport is valid at least')}{' '}
                  {readiness?.policy.passportMarginDays ?? teletour.policy.passportMarginDays}{' '}
                  {t(
                    'days after the trip ends. Passport expiry dates are not stored in this system.',
                  )}
                </span>
              </label>
              <ReadinessChecklist items={readiness?.items ?? null} />
              <PolicyNote policy={teletour.policy} />
            </section>
          )}
          <div className="notice" role="note">
            {t(
              'This is a local demonstration submission. Licence declarations and reviewer decisions are not government verification or a permit.',
            )}
          </div>
          <div className="form-actions">
            <button className="button secondary" type="button" onClick={() => setReviewing(false)}>
              {t('Edit details')}
            </button>
            <button
              className="button primary"
              type="button"
              disabled={busy || (!!teletour && !readiness?.ready)}
              onClick={() =>
                void act(() =>
                  api(`/cases/${detail.id}/teletour`, me, 'POST', {
                    expectedVersion: tour?.version ?? 0,
                    idempotencyKey: crypto.randomUUID(),
                    attested: true,
                    payload: p,
                    ...(teletour ? { passportValidityDeclared: passportDeclared } : {}),
                  }),
                )
              }
            >
              {t('Confirm and submit version')} <ArrowUpRight size={16} />
            </button>
          </div>
          {teletour && readiness && !readiness.ready && (
            <p className="muted" role="status">
              {t('Submit becomes available when every checklist item is ready.')}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
