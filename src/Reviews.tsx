import { useEffect, useRef, useState } from 'react';
import { ListChecks, ChevronRight, Check, ArrowLeft, FileCheck2 } from 'lucide-react';
import { api, date, type ReviewPage, type ActionProps } from './lib';
import { Field, Badge, PageHeading } from './components';
import { t } from './i18n';
type Outcome = 'DEMO_APPROVED' | 'RETURNED' | 'REJECTED';
const outcomeOptions = (role: string): { value: Outcome; title: string; consequence: string }[] => [
  {
    value: 'DEMO_APPROVED',
    title: 'Approve demonstration',
    consequence:
      role === 'tourism'
        ? 'Moves this version to security review. Not an official ministry approval.'
        : 'Completes officer review of this version. Not an official ministry approval.',
  },
  {
    value: 'RETURNED',
    title: 'Request correction',
    consequence:
      'Returns this version to the applicant to correct and resubmit. Linked insurance issuance stays blocked.',
  },
  {
    value: 'REJECTED',
    title: 'Reject submission',
    consequence: 'Ends this version. Linked insurance issuance is blocked.',
  },
];
export function ReviewWorkspace({
  page,
  pageNumber,
  onStatus,
  onReference,
  onPage,
  me,
  busy,
  act,
}: ActionProps & {
  page: ReviewPage;
  pageNumber: number;
  onStatus: (status: ReviewPage['status'], reference: string) => void;
  onReference: (reference: string) => void;
  onPage: (cursor: string | null) => void;
}) {
  const reviews = page.items;
  const [selected, setSelected] = useState<string | null>(null),
    [draftReference, setDraftReference] = useState(page.reference),
    [decisionRecorded, setDecisionRecorded] = useState(false),
    [reason, setReason] = useState(''),
    [outcome, setOutcome] = useState<Outcome | ''>(''),
    [confirming, setConfirming] = useState(false);
  const confirmHeading = useRef<HTMLHeadingElement>(null);
  const review = reviews.find((r) => r.id === selected);
  const options = outcomeOptions(me.role);
  const chosen = options.find((o) => o.value === outcome);
  useEffect(() => {
    setReason('');
    setOutcome('');
    setConfirming(false);
  }, [selected]);
  useEffect(() => {
    if (confirming) confirmHeading.current?.focus();
  }, [confirming]);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (selected) detailHeading.current?.focus();
  }, [selected]);
  const decided = review?.decisions.some((d) => d.stage === me.role),
    stageReady =
      me.role === 'tourism' ||
      review?.decisions.some((d) => d.stage === 'tourism' && d.outcome === 'DEMO_APPROVED');
  return (
    <>
      <PageHeading
        eyebrow={t('ASSIGNED CASES ONLY')}
        title={me.role === 'tourism' ? t('Tourism review desk') : t('Security review desk')}
        subtitle={`${page.total} ${t('assigned versions · page')} ${pageNumber}, ${reviews.length} ${t('shown. Each decision applies to one frozen version.')}`}
      />
      <form
        className="panel list-filters"
        onSubmit={(event) => {
          event.preventDefault();
          onReference(draftReference.trim().toUpperCase());
        }}
      >
        <label>
          {t('Review status')}{' '}
          <select
            value={page.status}
            onChange={(event) =>
              onStatus(
                event.target.value as ReviewPage['status'],
                draftReference.trim().toUpperCase(),
              )
            }
          >
            <option value="all">{t('All assigned')}</option>
            <option value="pending">{t('Pending this stage')}</option>
            <option value="decided">{t('Decided this stage')}</option>
          </select>
        </label>
        <label>
          {t('Case reference')}{' '}
          <input
            value={draftReference}
            maxLength={40}
            onChange={(event) => setDraftReference(event.target.value)}
            placeholder="ET-2026-XXXXXXXX"
          />
        </label>
        <button className="button secondary" type="submit">
          {t('Find assigned case')}
        </button>
        {page.reference && (
          <button className="button secondary" type="button" onClick={() => onReference('')}>
            {t('Clear reference')}
          </button>
        )}
      </form>
      {review ? (
        <>
          <button className="back-link" onClick={() => setSelected(null)}>
            <ArrowLeft size={17} />
            {t('Back to assigned queue')}
          </button>
          <div className="detail-layout">
            <div className="panel">
              <span className="eyebrow">
                {review.reference} · {t('VERSION')} {review.version}
              </span>
              <h2 ref={detailHeading} tabIndex={-1}>
                {review.payload.destination}
              </h2>
              {review.payload.destinationPlace && (
                <p>
                  {t('Destination:')} {review.payload.destinationPlace.province.en} /{' '}
                  {review.payload.destinationPlace.district.en}
                  {review.payload.destinationPlace.village
                    ? ` / ${review.payload.destinationPlace.village.en}`
                    : ''}{' '}
                  {t('· reference')} {review.payload.destinationPlace.catalogVersion}
                </p>
              )}
              <p>
                {date(review.payload.startDate)} – {date(review.payload.endDate)}
              </p>
              {review.payload.entryPoint && (
                <p>
                  {t('Planned entry Border of Access:')} {review.payload.entryPoint}
                  {review.payload.entryBorder &&
                    ` · ${review.payload.entryBorder.crossingType}, ${review.payload.entryBorder.province} · reference ${review.payload.entryBorder.catalogVersion}`}
                </p>
              )}
              {review.payload.exitPoint && (
                <p>
                  {t('Planned exit Border of Access:')} {review.payload.exitPoint}
                  {review.payload.exitBorder &&
                    ` · ${review.payload.exitBorder.crossingType}, ${review.payload.exitBorder.province} · reference ${review.payload.exitBorder.catalogVersion}`}
                </p>
              )}
              <p className="licence-status">
                <span>{t('Group insurance when submitted')}</span>
                <Badge value={review.insuranceAtSubmission ?? 'NOT_RECORDED'} />
              </p>
              <p className="fineprint">
                {t(
                  'Planned rule: approve TeleTour only for an insured group. Not enforced in this demonstration; no stage here is coverage.',
                )}
              </p>
              <h3>{t('Travellers · permitted fields')}</h3>
              <div className="review-travellers">
                {review.payload.travellers.map((person, i) => (
                  <div key={i}>
                    <span>{i + 1}</span>
                    <strong>{person.name}</strong>
                    <small>{person.nationality}</small>
                  </div>
                ))}
              </div>
              <h3>{t('Licence declarations')}</h3>
              {(['companyLicence', 'guideLicence'] as const).map((k) => (
                <p key={k} className="licence-status">
                  <span>
                    {t(k === 'companyLicence' ? 'Company' : 'Guide')} {t('· valid until')}{' '}
                    {review.payload[k]?.expiresOn ?? t('Missing')}
                  </span>
                  <Badge value="UNVERIFIED" />
                </p>
              ))}
              {review.payload.vehicleLicence && (
                <p className="licence-status">
                  <span>
                    {t('Vehicle · valid until')} {review.payload.vehicleLicence.expiresOn} ·{' '}
                    {review.payload.vehicleLicence.capacity} {t('seats')}
                  </span>
                  <Badge value="UNVERIFIED" />
                </p>
              )}
              {review.payload.vehicles?.map((vehicle, index) => (
                <p className="licence-status" key={index}>
                  <span>
                    {t('Vehicle')} {index + 1} {t('· valid until')} {vehicle.expiresOn} ·{' '}
                    {vehicle.capacity} {t('seats · travellers')}{' '}
                    {vehicle.travellerIndexes.map((i) => i + 1).join(', ')}
                  </span>
                  <Badge value="UNVERIFIED" />
                </p>
              ))}
              <h3>{t('Itinerary')}</h3>
              {review.payload.itinerary.map((d) => (
                <div className="review-day" key={d.date}>
                  <strong>{date(d.date)}</strong>
                  <p>{d.route}</p>
                  <small>
                    {t('Meals:')} {d.meals} {t('· Stay:')} {d.stay} {t('· Shopping:')} {d.shopping}
                  </small>
                  {d.stayPlace && (
                    <small>
                      {' '}
                      {t('· Location:')} {d.stayPlace.province.en} / {d.stayPlace.district.en} /{' '}
                      {d.stayPlace.village.en} {t('· village')} {d.stayPlace.village.id}{' '}
                      {t('· reference')} {d.stayPlace.catalogVersion}
                    </small>
                  )}
                </div>
              ))}
              <p className="fineprint">
                {t('Snapshot:')} <code>{review.snapshotHash}</code>
              </p>
            </div>
            <aside className="panel decision-panel">
              <h2>{t('Your stage decision')}</h2>
              <div className="notice">
                <strong>{t('Demonstration review')}</strong>
                <span>{t('This action does not record an official ministry approval.')}</span>
              </div>
              {decided ? (
                <p className="success-copy">
                  <Check size={17} />
                  {t('An immutable decision has been recorded for this stage.')}
                </p>
              ) : !stageReady ? (
                <p>
                  {t(
                    'Waiting for the tourism stage to complete. You cannot decide this stage yet.',
                  )}
                </p>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!chosen) return;
                    if (!confirming) {
                      setConfirming(true);
                      return;
                    }
                    void act(async () => {
                      await api(`/reviews/${review.id}/decisions`, me, 'POST', {
                        snapshotHash: review.snapshotHash,
                        outcome: chosen.value,
                        reason,
                      });
                      setConfirming(false);
                      if (page.status === 'pending') setDecisionRecorded(true);
                    });
                  }}
                >
                  {confirming && chosen ? (
                    <div className="decision-confirm">
                      <h3 ref={confirmHeading} tabIndex={-1}>
                        {t('Check before recording')}
                      </h3>
                      <dl>
                        <div>
                          <dt>{t('Outcome')}</dt>
                          <dd>{chosen.title}</dd>
                        </div>
                        <div>
                          <dt>{t('What happens')}</dt>
                          <dd>{chosen.consequence}</dd>
                        </div>
                        <div>
                          <dt>{t('Reason')}</dt>
                          <dd>{reason}</dd>
                        </div>
                      </dl>
                      <p className="fineprint">
                        {t('The decision is permanent for version')} {review.version}
                        {t('. It cannot be edited after you record it.')}
                      </p>
                      <button className="button primary full" disabled={busy}>
                        {t('Record decision for version')} {review.version} <Check size={16} />
                      </button>
                      <button
                        className="button secondary full"
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirming(false)}
                      >
                        {t('Change decision')}
                      </button>
                    </div>
                  ) : (
                    <>
                      <fieldset className="decision-options">
                        <legend>{t('Outcome')}</legend>
                        {options.map((o) => (
                          <label className="package-option" key={o.value}>
                            <input
                              type="radio"
                              name={`outcome-${review.id}`}
                              value={o.value}
                              required
                              checked={outcome === o.value}
                              onChange={() => setOutcome(o.value)}
                            />
                            <span>
                              <strong>{o.title}</strong>
                              <small>{o.consequence}</small>
                            </span>
                          </label>
                        ))}
                      </fieldset>
                      <Field
                        label={t('Reason')}
                        hint={t('Record a clear reason. Do not include raw identity numbers.')}
                      >
                        <textarea
                          required
                          minLength={3}
                          maxLength={500}
                          rows={5}
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                        />
                      </Field>
                      <button className="button primary full" disabled={busy}>
                        {t('Review decision')}
                      </button>
                    </>
                  )}
                </form>
              )}
            </aside>
          </div>
        </>
      ) : (
        <div className="panel">
          {decisionRecorded && (
            <p className="success-copy" role="status">
              {t('Decision recorded. Find this version under Decided this stage.')}
            </p>
          )}
          {reviews.length ? (
            <div className="review-queue">
              {reviews.map((r) => (
                <button
                  key={r.id}
                  className="review-queue-row"
                  onClick={() => {
                    setSelected(r.id);
                    setDecisionRecorded(false);
                  }}
                >
                  <span className="case-icon">
                    <FileCheck2 size={21} />
                  </span>
                  <div>
                    <strong>{r.payload.destination}</strong>
                    <small>
                      {r.reference} · v{r.version} · {r.payload.travellers.length} {t('travellers')}
                    </small>
                  </div>
                  <Badge
                    value={
                      r.decisions.find((d) => d.stage === me.role)?.outcome ?? 'AWAITING_DECISION'
                    }
                  />
                  <ChevronRight size={18} />
                </button>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <span className="empty-icon">
                <ListChecks size={29} />
              </span>
              <h3>
                {page.total
                  ? t('No versions on this page')
                  : page.reference
                    ? t('No assigned case matches this reference')
                    : t('You’re all caught up')}
              </h3>
              <p>
                {page.total
                  ? t('Use Previous to return to assigned versions.')
                  : page.reference
                    ? t('Check the reference or clear the filter. Unassigned cases remain private.')
                    : t(
                        'Assigned submitted snapshots will appear here. Unassigned cases remain private.',
                      )}
              </p>
            </div>
          )}
          <div className="page-controls">
            <button
              className="button secondary"
              disabled={pageNumber === 1}
              onClick={() => onPage(null)}
            >
              {t('Previous')}
            </button>
            <button
              className="button secondary"
              disabled={page.nextCursor === null}
              onClick={() => onPage(page.nextCursor)}
            >
              {t('Next')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
