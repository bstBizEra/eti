import { Fragment, useEffect, useRef, useState } from 'react';
import { ListChecks, ChevronRight, Check, ArrowLeft, FileCheck2 } from 'lucide-react';
import { api, date, type ReviewPage, type ActionProps } from './lib';
import { Field, Badge, PageHeading } from './components';
import { t } from './i18n';
import { commentFields, commentFieldLabels, stageOpen } from '../shared/teletour';
import { CommentList, StageClock, StageSlaRow } from './applications/TeleTour';
import { placeRefEn, villageEn } from '../shared/placeNames';
import { pointLabel } from '../shared/checkpointNames';
import { useVillageNames } from './references';
type FieldComment = { field: string; comment: string };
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
  const villageNames = useVillageNames();
  const reviews = page.items;
  const [selected, setSelected] = useState<string | null>(null),
    [draftReference, setDraftReference] = useState(page.reference),
    [decisionRecorded, setDecisionRecorded] = useState(false),
    [reason, setReason] = useState(''),
    [outcome, setOutcome] = useState<Outcome | ''>(''),
    [confirming, setConfirming] = useState(false),
    [fieldComments, setFieldComments] = useState<FieldComment[]>([]);
  const confirmHeading = useRef<HTMLHeadingElement>(null);
  const review = reviews.find((r) => r.id === selected);
  const options = outcomeOptions(me.role);
  const chosen = options.find((o) => o.value === outcome);
  useEffect(() => {
    setReason('');
    setFieldComments([]);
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
    // teletour.v2 versions follow their frozen order (ADR-036); others: tourism first.
    v2 = review?.teletour ?? null,
    closed = !!v2 && !!review?.decisions.some((d) => d.outcome !== 'DEMO_APPROVED'),
    stageReady = v2
      ? !closed && stageOpen(v2.order, me.role as 'tourism' | 'security', review!.decisions)
      : me.role === 'tourism' ||
        review?.decisions.some((d) => d.stage === 'tourism' && d.outcome === 'DEMO_APPROVED'),
    pinComments = !!v2 && outcome === 'RETURNED';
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
                  {t('Destination:')}{' '}
                  {placeRefEn('province', review.payload.destinationPlace.province)} /{' '}
                  {placeRefEn('district', review.payload.destinationPlace.district)}
                  {review.payload.destinationPlace.village
                    ? ` / ${villageEn(villageNames, review.payload.destinationPlace.village.id, review.payload.destinationPlace.village.en)}`
                    : ''}
                </p>
              )}
              <p>
                {date(review.payload.startDate)} – {date(review.payload.endDate)}
              </p>
              {review.payload.entryPoint && (
                <p>
                  {t('Planned entry Border of Access:')}{' '}
                  {pointLabel(review.payload.entryPoint, review.payload.entryBorder)}
                  {review.payload.entryBorder &&
                    ` · ${review.payload.entryBorder.crossingType}, ${review.payload.entryBorder.province}`}
                </p>
              )}
              {review.payload.exitPoint && (
                <p>
                  {t('Planned exit Border of Access:')} {review.payload.exitPoint}
                  {review.payload.exitBorder &&
                    ` · ${review.payload.exitBorder.crossingType}, ${review.payload.exitBorder.province}`}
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
                    {t(k === 'companyLicence' ? 'Company' : 'Guide')}
                    {review.payload[k]?.number && (
                      <>
                        {' '}
                        <code translate="no">{review.payload[k]?.number}</code>
                      </>
                    )}{' '}
                    {t('· valid until')} {review.payload[k]?.expiresOn ?? t('Missing')}
                  </span>
                  <Badge value="UNVERIFIED" />
                </p>
              ))}
              {review.payload.vehicleLicence && (
                <p className="licence-status">
                  <span>
                    {t('Vehicle')}
                    {review.payload.vehicleLicence.number && (
                      <>
                        {' '}
                        <code translate="no">{review.payload.vehicleLicence.number}</code>
                      </>
                    )}{' '}
                    {t('· valid until')} {review.payload.vehicleLicence.expiresOn} ·{' '}
                    {review.payload.vehicleLicence.capacity} {t('seats')}
                  </span>
                  <Badge value="UNVERIFIED" />
                </p>
              )}
              {review.payload.vehicles?.map((vehicle, index) => (
                <p className="licence-status" key={index}>
                  <span>
                    {t('Vehicle')} {index + 1}
                    {vehicle.number && (
                      <>
                        {' '}
                        <code translate="no">{vehicle.number}</code>
                      </>
                    )}{' '}
                    {t('· valid until')} {vehicle.expiresOn} · {vehicle.capacity}{' '}
                    {t('seats · travellers')}{' '}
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
                    {t('Meals:')} {d.meals || t('None')} {t('· Stay:')} {d.stay} {t('· Shopping:')}{' '}
                    {d.shopping || t('None')}
                  </small>
                  {d.stayPlace && (
                    <small>
                      {' '}
                      {t('· Location:')} {placeRefEn('province', d.stayPlace.province)} /{' '}
                      {placeRefEn('district', d.stayPlace.district)} /{' '}
                      {villageEn(villageNames, d.stayPlace.village.id, d.stayPlace.village.en)}
                    </small>
                  )}
                </div>
              ))}
              {/* Finding 11: catalogue IDs and the snapshot hash are for audit, not the review. */}
              <details className="review-ids">
                <summary>{t('Reference IDs')}</summary>
                <dl>
                  {review.payload.destinationPlace && (
                    <>
                      <dt>{t('Destination')}</dt>
                      <dd>{review.payload.destinationPlace.catalogVersion}</dd>
                    </>
                  )}
                  {review.payload.entryBorder && (
                    <>
                      <dt>{t('Planned entry Border of Access:')}</dt>
                      <dd>{review.payload.entryBorder.catalogVersion}</dd>
                    </>
                  )}
                  {review.payload.exitBorder && (
                    <>
                      <dt>{t('Planned exit Border of Access:')}</dt>
                      <dd>{review.payload.exitBorder.catalogVersion}</dd>
                    </>
                  )}
                  {review.payload.itinerary
                    .filter((d) => d.stayPlace)
                    .map((d) => (
                      <Fragment key={d.date}>
                        <dt>
                          {date(d.date)} {t('· village')}
                        </dt>
                        <dd>
                          {d.stayPlace!.village.id} · {d.stayPlace!.catalogVersion}
                        </dd>
                      </Fragment>
                    ))}
                  <dt>{t('Snapshot:')}</dt>
                  <dd>
                    <code>{review.snapshotHash}</code>
                  </dd>
                </dl>
              </details>
              {v2 && <CommentList comments={v2.comments} title={t('Field comments')} />}
            </div>
            <aside className="panel decision-panel">
              <h2>{t('Your stage decision')}</h2>
              {v2 && (
                <p className="teletour-sla-group">
                  <StageSlaRow info={v2} stage={me.role} />
                </p>
              )}
              <div className="notice">
                <strong>{t('Demonstration review')}</strong>
                <span>{t('This action does not record an official ministry approval.')}</span>
              </div>
              {decided ? (
                <p className="success-copy">
                  <Check size={17} />
                  {t('An immutable decision has been recorded for this stage.')}
                </p>
              ) : closed ? (
                <p>
                  {t('Another stage returned or rejected this version. No decision is needed.')}
                </p>
              ) : !stageReady ? (
                <p>
                  {v2
                    ? t(
                        'Waiting for the earlier stage to complete. You cannot decide this stage yet.',
                      )
                    : t(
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
                        ...(pinComments ? { fieldComments } : {}),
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
                        {pinComments &&
                          fieldComments.map((c) => (
                            <div key={c.field}>
                              <dt>
                                {t(commentFieldLabels[c.field as keyof typeof commentFieldLabels])}
                              </dt>
                              <dd>{c.comment}</dd>
                            </div>
                          ))}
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
                      {pinComments && (
                        <FieldCommentEditor value={fieldComments} onChange={setFieldComments} />
                      )}
                      <button
                        className="button primary full"
                        disabled={
                          busy ||
                          (pinComments &&
                            (!fieldComments.length ||
                              fieldComments.some((c) => c.comment.trim().length < 3)))
                        }
                      >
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
                  {r.teletour && !r.decisions.some((d) => d.outcome !== 'DEMO_APPROVED') && (
                    <StageClock clock={r.teletour.clocks.find((c) => c.stage === me.role)!} />
                  )}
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

/** Comments pinned to specific fields of the version being returned (teletour.v2). */
function FieldCommentEditor({
  value,
  onChange,
}: {
  value: FieldComment[];
  onChange: (next: FieldComment[]) => void;
}) {
  const unused = commentFields.filter((field) => !value.some((c) => c.field === field));
  return (
    <fieldset className="field-comments">
      <legend>{t('Comments on fields')}</legend>
      <p className="fineprint">
        {t(
          'Pin at least one comment to the field the agency must correct. Do not include raw identity numbers.',
        )}
      </p>
      {value.map((item, index) => (
        <div className="field-comment-row" key={index}>
          <Field label={`${t('Field')} ${index + 1}`}>
            <select
              value={item.field}
              onChange={(e) =>
                onChange(value.map((c, i) => (i === index ? { ...c, field: e.target.value } : c)))
              }
            >
              {[item.field, ...unused].map((field) => (
                <option key={field} value={field}>
                  {t(commentFieldLabels[field as keyof typeof commentFieldLabels])}
                </option>
              ))}
            </select>
          </Field>
          <Field label={`${t('Comment')} ${index + 1}`}>
            <textarea
              required
              minLength={3}
              maxLength={500}
              rows={3}
              value={item.comment}
              onChange={(e) =>
                onChange(value.map((c, i) => (i === index ? { ...c, comment: e.target.value } : c)))
              }
            />
          </Field>
          <button
            type="button"
            className="button secondary"
            onClick={() => onChange(value.filter((_, i) => i !== index))}
          >
            {t('Remove comment')} {index + 1}
          </button>
        </div>
      ))}
      {unused.length > 0 && (
        <button
          type="button"
          className="button secondary"
          onClick={() => onChange([...value, { field: unused[0], comment: '' }])}
        >
          {t('Add field comment')}
        </button>
      )}
    </fieldset>
  );
}
