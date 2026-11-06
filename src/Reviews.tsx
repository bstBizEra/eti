import { useEffect, useState } from 'react';
import { ListChecks, ChevronRight, Check, ArrowLeft, FileCheck2 } from 'lucide-react';
import {
  api,
  date,
  label,
  type ReviewPage,
  type ReviewDetail,
  type ReviewTravellersPage,
  type ActionProps,
} from './lib';
import { Field, Badge, PageHeading } from './components';
export function ReviewWorkspace({
  page,
  refreshToken,
  pageNumber,
  onStatus,
  onReference,
  onPage,
  me,
  busy,
  act,
}: ActionProps & {
  page: ReviewPage;
  refreshToken: number;
  pageNumber: number;
  onStatus: (
    status: ReviewPage['status'],
    reference: string,
    purpose: ReviewPage['purpose'],
    age: ReviewPage['age'],
  ) => void;
  onReference: (reference: string) => void;
  onPage: (cursor: string | null) => void;
}) {
  const reviews = page.items;
  const [selected, setSelected] = useState<string | null>(null),
    [draftReference, setDraftReference] = useState(page.reference),
    [decisionRecorded, setDecisionRecorded] = useState(false),
    [reviewingDecision, setReviewingDecision] = useState(false),
    [reason, setReason] = useState(''),
    [outcome, setOutcome] = useState(''),
    [manifestQuery, setManifestQuery] = useState(''),
    [manifestPage, setManifestPage] = useState(0),
    [reviewDetail, setReviewDetail] = useState<ReviewDetail | null>(null),
    [roster, setRoster] = useState<ReviewTravellersPage | null>(null),
    [readError, setReadError] = useState(''),
    [refresh, setRefresh] = useState(0);
  const review = reviewDetail?.id === selected ? reviewDetail : null;
  const permittedTravellers = roster?.items ?? [];
  const travellerPages = Math.ceil((roster?.total ?? 0) / 20);
  const otherDecision = review?.decisions.find((d) => d.stage !== me.role);
  useEffect(() => {
    if (!selected) return;
    const abort = new AbortController();
    setReviewDetail(null);
    setReadError('');
    void api<ReviewDetail>(`/reviews/${selected}`, me, 'GET', undefined, abort.signal)
      .then(setReviewDetail)
      .catch((error: Error) => {
        if (!abort.signal.aborted) setReadError(error.message);
      });
    return () => abort.abort();
  }, [selected, refreshToken, refresh, me]);
  useEffect(() => {
    if (!selected) return;
    const abort = new AbortController();
    setRoster(null);
    const query = new URLSearchParams({
      q: manifestQuery.trim(),
      offset: String(manifestPage * 20),
    });
    void api<ReviewTravellersPage>(
      `/reviews/${selected}/travellers?${query}`,
      me,
      'GET',
      undefined,
      abort.signal,
    )
      .then(setRoster)
      .catch((error: Error) => {
        if (!abort.signal.aborted) setReadError(error.message);
      });
    return () => abort.abort();
  }, [selected, manifestQuery, manifestPage, refreshToken, refresh, me]);
  useEffect(() => {
    setReason('');
    setOutcome('');
    setManifestQuery('');
    setManifestPage(0);
    setReviewingDecision(false);
  }, [selected]);
  const decided = review?.decisions.some((d) => d.stage === me.role),
    approved = review?.decisions.some((d) => d.stage === me.role && d.outcome === 'DEMO_APPROVED'),
    endorsed = review?.endorsements.some((e) => e.stage === me.role),
    stageReady =
      me.role === 'tourism' ||
      review?.purpose === 'teletour' ||
      review?.decisions.some((d) => d.stage === 'tourism' && d.outcome === 'DEMO_APPROVED');
  if (selected && !review)
    return (
      <>
        <button className="back-link officer-back-link" onClick={() => setSelected(null)}>
          <ArrowLeft size={17} />
          Back to assigned queue
        </button>
        <div className="panel" role="status">
          {readError || 'Loading assigned case…'}
        </div>
      </>
    );
  return (
    <>
      <PageHeading
        eyebrow="ASSIGNED CASES ONLY"
        title={me.role === 'tourism' ? 'Tourism review desk' : 'Security review desk'}
        subtitle={`${page.total} assigned versions · page ${pageNumber}, ${reviews.length} shown. Each decision applies to one frozen version.`}
      />
      {!selected && (
        <form
          className="panel list-filters officer-filters"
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
                  page.purpose,
                  page.age,
                )
              }
            >
              <option value="all">All assigned</option>
              <option value="pending">Pending this stage</option>
              <option value="decided">Decided this stage</option>
            </select>
          </label>
          <label>
            Workflow{' '}
            <select
              value={page.purpose}
              onChange={(event) =>
                onStatus(
                  page.status,
                  draftReference.trim().toUpperCase(),
                  event.target.value as ReviewPage['purpose'],
                  page.age,
                )
              }
            >
              <option value="all">All assigned workflows</option>
              <option value="teletour">TeleTour</option>
              <option value="insurance">Insurance review</option>
            </select>
          </label>
          <label>
            Assignment age{' '}
            <select
              value={page.age}
              onChange={(event) =>
                onStatus(
                  page.status,
                  draftReference.trim().toUpperCase(),
                  page.purpose,
                  event.target.value as ReviewPage['age'],
                )
              }
            >
              <option value="all">Any age</option>
              <option value="recent">Last 7 days</option>
              <option value="older">Older than 7 days</option>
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
      )}
      {review ? (
        <>
          <button className="back-link officer-back-link" onClick={() => setSelected(null)}>
            <ArrowLeft size={17} />
            Back to assigned queue
          </button>
          <button
            className="button secondary"
            type="button"
            onClick={() => setRefresh((value) => value + 1)}
          >
            Refresh case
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
              <p className="muted">
                Assigned version received{' '}
                {new Date(review.createdAt).toLocaleString('en-GB', { timeZone: 'Asia/Vientiane' })}{' '}
                ICT ·{' '}
                {Math.max(
                  0,
                  Math.floor((Date.now() - new Date(review.createdAt).getTime()) / 86400000),
                )}{' '}
                day(s) old.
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
              <label>
                Search permitted traveller list{' '}
                <input
                  className="officer-roster-search"
                  value={manifestQuery}
                  onChange={(event) => {
                    setManifestQuery(event.target.value);
                    setManifestPage(0);
                  }}
                  maxLength={100}
                  placeholder="Name or nationality"
                />
              </label>
              <p role="status">
                {roster?.total ?? 0} matching traveller(s) ·{' '}
                {roster?.total === 0 ? (
                  'No matching traveller pages'
                ) : (
                  <>
                    page {Math.min(manifestPage + 1, Math.max(travellerPages, 1))} of{' '}
                    {Math.max(travellerPages, 1)}
                  </>
                )}
              </p>
              {!roster && <p role="status">Loading permitted travellers…</p>}
              {readError && <p role="alert">{readError}</p>}
              <div className="review-travellers">
                {permittedTravellers.map((t, i) => (
                  <div key={manifestPage * 20 + i}>
                    <span>{manifestPage * 20 + i + 1}</span>
                    <strong>{t.name}</strong>
                    <small>{t.nationality}</small>
                  </div>
                ))}
              </div>
              {manifestQuery && roster && permittedTravellers.length === 0 && (
                <p role="status">
                  No permitted travellers match this search.{' '}
                  <button
                    className="text-link officer-clear-search"
                    onClick={() => setManifestQuery('')}
                  >
                    Clear search
                  </button>
                </p>
              )}
              {travellerPages > 1 && (
                <nav className="page-controls" aria-label="Permitted traveller pages">
                  <button
                    className="button secondary"
                    disabled={manifestPage === 0}
                    onClick={() => setManifestPage(manifestPage - 1)}
                  >
                    Previous travellers
                  </button>
                  <button
                    className="button secondary"
                    disabled={!roster?.nextOffset}
                    onClick={() => setManifestPage(manifestPage + 1)}
                  >
                    Next travellers
                  </button>
                </nav>
              )}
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
                    · {vehicle.assignedCount} assigned travellers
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
                <span>Licence declarations are unverified in this local exercise.</span>
                <span>
                  No licence files or ministry validation results are available in this local case.
                </span>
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
                {review.endorsements.map((endorsement) => (
                  <p key={endorsement.stage}>
                    {endorsement.stage === 'tourism' ? 'MoCT' : 'MoPS'} local endorsement ·{' '}
                    {new Date(endorsement.createdAt).toLocaleString()}
                  </p>
                ))}
              </section>
              {decided ? (
                <>
                  <p className="success-copy">
                    <Check size={17} /> An immutable decision has been recorded for this stage.
                  </p>
                  {review.purpose === 'teletour' &&
                    approved &&
                    !review.decisions.some((item) => item.outcome !== 'DEMO_APPROVED') &&
                    (endorsed ? (
                      <p role="status">
                        Local endorsement recorded. This is not an official ministry signature.
                      </p>
                    ) : (
                      <button
                        className="button secondary full"
                        disabled={busy}
                        onClick={() =>
                          void act(() =>
                            api(`/reviews/${review.id}/endorsements`, me, 'POST', {
                              snapshotHash: review.snapshotHash,
                            }),
                          )
                        }
                      >
                        Endorse local Telex version
                      </button>
                    ))}
                </>
              ) : !stageReady ? (
                <p>Waiting for the tourism stage to complete. You cannot decide this stage yet.</p>
              ) : reviewingDecision ? (
                <section aria-label="Final local decision review">
                  <h3>Review this final local decision</h3>
                  <p>
                    {review.reference} · version {review.version} ·{' '}
                    {me.role === 'tourism' ? 'MoCT' : 'MoPS'}
                  </p>
                  <p>
                    <strong>{label(outcome)}</strong>
                  </p>
                  <p>{reason}</p>
                  <p className="fineprint">
                    This demonstration decision cannot be changed for this version. It is not an
                    official ministry approval.
                  </p>
                  <button
                    className="button secondary full"
                    type="button"
                    onClick={() => setReviewingDecision(false)}
                  >
                    Edit decision
                  </button>
                  <button
                    className="button primary full"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await api(`/reviews/${review.id}/decisions`, me, 'POST', {
                          snapshotHash: review.snapshotHash,
                          outcome,
                          reason,
                        });
                        if (page.status === 'pending') {
                          setSelected(null);
                          setDecisionRecorded(true);
                        }
                      })
                    }
                  >
                    Confirm immutable decision <Check size={16} />
                  </button>
                </section>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setReviewingDecision(true);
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
                    <strong>{r.destination}</strong>
                    <small>
                      {r.reference} · v{r.version} · {r.travellerCount} travellers ·{' '}
                      {r.purpose === 'teletour' ? 'TeleTour' : 'insurance'}
                    </small>
                  </div>
                  <Badge
                    value={
                      r.decisions.find((d) => d.stage === me.role)?.outcome ?? 'PENDING_REVIEW'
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
