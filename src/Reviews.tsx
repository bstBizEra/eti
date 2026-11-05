import { useEffect, useState } from 'react';
import { ListChecks, ChevronRight, Check, ArrowLeft, FileCheck2 } from 'lucide-react';
import { api, date, label, type ReviewPage, type ActionProps } from './lib';
import { Field, Badge, PageHeading } from './components';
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
    [outcome, setOutcome] = useState('');
  const review = reviews.find((r) => r.id === selected);
  const otherDecision = review?.decisions.find((d) => d.stage !== me.role);
  useEffect(() => {
    setReason('');
    setOutcome('');
  }, [selected]);
  const decided = review?.decisions.some((d) => d.stage === me.role),
    stageReady =
      me.role === 'tourism' ||
      review?.purpose === 'teletour' ||
      review?.decisions.some((d) => d.stage === 'tourism' && d.outcome === 'DEMO_APPROVED');
  return (
    <>
      <PageHeading
        eyebrow="ASSIGNED CASES ONLY"
        title={me.role === 'tourism' ? 'Tourism review desk' : 'Security review desk'}
        subtitle={`${page.total} assigned versions · page ${pageNumber}, ${reviews.length} shown. Each decision applies to one frozen version.`}
      />
      <form
        className="panel list-filters"
        onSubmit={(event) => {
          event.preventDefault();
          onReference(draftReference.trim().toUpperCase());
        }}
      >
        <label>
          Review status{' '}
          <select
            value={page.status}
            onChange={(event) =>
              onStatus(
                event.target.value as ReviewPage['status'],
                draftReference.trim().toUpperCase(),
              )
            }
          >
            <option value="all">All assigned</option>
            <option value="pending">Pending this stage</option>
            <option value="decided">Decided this stage</option>
          </select>
        </label>
        <label>
          Case reference{' '}
          <input
            value={draftReference}
            maxLength={40}
            onChange={(event) => setDraftReference(event.target.value)}
            placeholder="ET-2026-XXXXXXXX"
          />
        </label>
        <button className="button secondary" type="submit">
          Find assigned case
        </button>
        {page.reference && (
          <button className="button secondary" type="button" onClick={() => onReference('')}>
            Clear reference
          </button>
        )}
      </form>
      {review ? (
        <>
          <button className="back-link" onClick={() => setSelected(null)}>
            <ArrowLeft size={17} />
            Back to assigned queue
          </button>
          <div className="detail-layout">
            <div className="panel">
              <span className="eyebrow">
                {review.reference} · VERSION {review.version}
              </span>
              <h2>{review.payload.destination}</h2>
              {review.payload.destinationPlace && (
                <p>
                  Destination: {review.payload.destinationPlace.province.en} /{' '}
                  {review.payload.destinationPlace.district.en} /{' '}
                  {review.payload.destinationPlace.village.en} · reference{' '}
                  {review.payload.destinationPlace.catalogVersion}
                </p>
              )}
              <p>
                {date(review.payload.startDate)} – {date(review.payload.endDate)}
              </p>
              {review.payload.entryPoint && (
                <p>
                  Planned entry Border of Access: {review.payload.entryPoint}
                  {review.payload.entryBorder &&
                    ` · ${review.payload.entryBorder.crossingType}, ${review.payload.entryBorder.province} · reference ${review.payload.entryBorder.catalogVersion}`}
                </p>
              )}
              {review.payload.exitPoint && (
                <p>
                  Planned exit Border of Access: {review.payload.exitPoint}
                  {review.payload.exitBorder &&
                    ` · ${review.payload.exitBorder.crossingType}, ${review.payload.exitBorder.province} · reference ${review.payload.exitBorder.catalogVersion}`}
                </p>
              )}
              <h3>Travellers · permitted fields</h3>
              <div className="review-travellers">
                {review.payload.travellers.map((t, i) => (
                  <div key={i}>
                    <span>{i + 1}</span>
                    <strong>{t.name}</strong>
                    <small>{t.nationality}</small>
                  </div>
                ))}
              </div>
              <h3>Licence declarations</h3>
              {(['companyLicence', 'guideLicence'] as const).map((k) => (
                <p key={k} className="licence-status">
                  <span>
                    {k.replace('Licence', '')} · valid until{' '}
                    {review.payload[k]?.expiresOn ?? 'Missing'}
                  </span>
                  <Badge value="UNVERIFIED" />
                </p>
              ))}
              {review.payload.vehicleLicence && (
                <p className="licence-status">
                  <span>
                    Vehicle · valid until {review.payload.vehicleLicence.expiresOn} ·{' '}
                    {review.payload.vehicleLicence.capacity} seats
                  </span>
                  <Badge value="UNVERIFIED" />
                </p>
              )}
              {review.payload.vehicles?.map((vehicle, index) => (
                <p className="licence-status" key={index}>
                  <span>
                    Vehicle {index + 1} · valid until {vehicle.expiresOn} · {vehicle.capacity} seats
                    · travellers {vehicle.travellerIndexes.map((i) => i + 1).join(', ')}
                  </span>
                  <Badge value="UNVERIFIED" />
                </p>
              ))}
              <h3>Itinerary</h3>
              {review.payload.itinerary.map((d) => (
                <div className="review-day" key={d.date}>
                  <strong>{date(d.date)}</strong>
                  <p>{d.route}</p>
                  <small>
                    Meals: {d.meals} · Stay: {d.stay} · Shopping: {d.shopping}
                  </small>
                  {d.stayPlace && (
                    <small>
                      {' '}
                      · Location: {d.stayPlace.province.en} / {d.stayPlace.district.en} /{' '}
                      {d.stayPlace.village.en} · village {d.stayPlace.village.id} · reference{' '}
                      {d.stayPlace.catalogVersion}
                    </small>
                  )}
                </div>
              ))}
              <p className="fineprint">
                Snapshot: <code>{review.snapshotHash}</code>
              </p>
            </div>
            <aside className="panel decision-panel">
              <h2>Your stage decision</h2>
              <div className="notice">
                <strong>Demonstration review</strong>
                <span>This action does not record an official ministry approval.</span>
              </div>
              <section className="stage-trail" aria-label="Other ministry decision">
                <h3>Other ministry stage</h3>
                {otherDecision ? (
                  <>
                    <p>
                      <strong>
                        {otherDecision.stage === 'tourism' ? 'MoCT' : 'MoPS'}:{' '}
                        {label(otherDecision.outcome)}
                      </strong>{' '}
                      ·{' '}
                      <time dateTime={otherDecision.createdAt}>
                        {new Date(otherDecision.createdAt).toLocaleString('en-GB', {
                          timeZone: 'Asia/Vientiane',
                        })}{' '}
                        ICT
                      </time>
                    </p>
                    <p>{otherDecision.reason}</p>
                  </>
                ) : (
                  <p>{me.role === 'tourism' ? 'MoPS' : 'MoCT'} has not decided this version.</p>
                )}
              </section>
              {decided ? (
                <p className="success-copy">
                  <Check size={17} />
                  An immutable decision has been recorded for this stage.
                </p>
              ) : !stageReady ? (
                <p>Waiting for the tourism stage to complete. You cannot decide this stage yet.</p>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act(async () => {
                      await api(`/reviews/${review.id}/decisions`, me, 'POST', {
                        snapshotHash: review.snapshotHash,
                        outcome,
                        reason,
                      });
                      if (page.status === 'pending') setDecisionRecorded(true);
                    });
                  }}
                >
                  <Field label="Outcome">
                    <select required value={outcome} onChange={(e) => setOutcome(e.target.value)}>
                      <option value="" disabled>
                        Choose an outcome
                      </option>
                      <option value="DEMO_APPROVED">Approve demonstration</option>
                      <option value="RETURNED">Request correction</option>
                      <option value="REJECTED">Reject submission</option>
                    </select>
                  </Field>
                  <Field
                    label="Reason"
                    hint="Record a clear reason. Do not include raw identity numbers."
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
                    Record immutable decision <Check size={16} />
                  </button>
                </form>
              )}
            </aside>
          </div>
        </>
      ) : (
        <div className="panel">
          {decisionRecorded && (
            <p className="success-copy" role="status">
              Decision recorded. Find this version under Decided this stage.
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
                      {r.reference} · v{r.version} · {r.payload.travellers.length} travellers
                    </small>
                  </div>
                  <Badge
                    value={r.decisions.find((d) => d.stage === me.role)?.outcome ?? 'PENDING'}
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
              <h2>
                {page.total
                  ? 'No versions on this page'
                  : page.reference
                    ? 'No assigned case matches this reference'
                    : 'You’re all caught up'}
              </h2>
              <p>
                {page.total
                  ? 'Use Previous to return to assigned versions.'
                  : page.reference
                    ? 'Check the reference or clear the filter. Unassigned cases remain private.'
                    : 'Assigned submitted snapshots will appear here. Unassigned cases remain private.'}
              </p>
            </div>
          )}
          <div className="page-controls">
            <button
              className="button secondary"
              disabled={pageNumber === 1}
              onClick={() => onPage(null)}
            >
              Previous
            </button>
            <button
              className="button secondary"
              disabled={page.nextCursor === null}
              onClick={() => onPage(page.nextCursor)}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </>
  );
}
