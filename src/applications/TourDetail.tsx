import { type InsuranceStage } from '../../shared/insuranceStage';
import { ChevronRight, ArrowLeft } from 'lucide-react';
import type { CaseDetail } from '../../shared/contracts';
import { date, destinationLabel, type ActionProps } from '../lib';
import { Badge, PageHeading } from '../components';
import { t } from '../i18n';
import { caseInsuranceStage, useCoverChoice } from './shared';
import { GroupVerification } from './GroupVerification';
import { DraftEditor } from './DraftEditor';
import { TourEditor } from './TourEditor';
import { isEnabled } from '../flags';
import { teletourFlag, type TeletourCase } from '../../shared/teletour';
import {
  CommentList,
  ContractView,
  VersionHistory,
  openComments,
  useTeletourCase,
} from './TeleTour';
const insuranceNext: Record<InsuranceStage, string> = {
  NOT_STARTED: 'Choose an insurer and package, then pay for the group.',
  QUOTE_ACCEPTED: 'Quote accepted. Complete payment for the group.',
  PAID_AWAITING_INSURER:
    'Payment received (demo). The selected insurer confirms after TeleTour approval.',
  DELEGATED_REVIEW_PENDING:
    'Demo ePolicy issued under delegated insurer authority. The insurer reviews it after issue. No real coverage exists.',
  DELEGATED_DECLINED:
    'The insurer declined after issue (demo). Cancel the group insurance; a refund is assessed.',
  INSURER_CONFIRMED_DEMO: 'Insurer confirmed (demo). No real coverage exists.',
};
/** Insurance shown as the first step of a group trip (planned rule: needed before TeleTour approval). */
function GroupInsuranceReadiness({ detail: d }: { detail: CaseDetail }) {
  const stage = caseInsuranceStage(d);
  const ready =
    stage === 'PAID_AWAITING_INSURER' ||
    stage === 'DELEGATED_REVIEW_PENDING' ||
    stage === 'INSURER_CONFIRMED_DEMO';
  return (
    <section className="panel" aria-labelledby="group-insurance-title">
      <div className="section-title">
        <h2 id="group-insurance-title">{t('Step 1 · Group insurance')}</h2>
        <Badge value={stage} />
      </div>
      <p>{t(insuranceNext[stage])}</p>
      <p className="muted">
        {t(
          'Planned rule: Tourism and Public Security will approve TeleTour only for an insured group. This demonstration does not enforce it yet.',
        )}
      </p>
      <a href={`#case/${d.id}`} className={`button ${ready ? 'secondary' : 'primary'}`}>
        {ready ? t('Open group insurance') : t('Continue group insurance')}{' '}
        <ChevronRight size={17} />
      </a>
    </section>
  );
}
export function TourDetail(props: ActionProps & { detail: CaseDetail; view?: string }) {
  // teletour.v2 (ADR-036): version history, field comments, readiness and contract view.
  return isEnabled(props.me, teletourFlag) && props.detail.kind === 'group' ? (
    <TourDetailV2 {...props} />
  ) : (
    <TourDetailBody {...props} teletour={null} />
  );
}
function TourDetailV2(props: ActionProps & { detail: CaseDetail; view?: string }) {
  const d = props.detail;
  const { data, failed } = useTeletourCase(
    props.me,
    d.id,
    `${d.version}:${d.tour?.version ?? 0}:${d.tour?.status ?? ''}:${d.updatedAt}`,
  );
  if (props.view === 'contract')
    return data ? (
      <ContractView detail={d} data={data} />
    ) : (
      <div className="panel loading" role="status">
        {failed ? t('The contract could not be loaded.') : t('Loading contract…')}
      </div>
    );
  return <TourDetailBody {...props} teletour={data} />;
}
function TourDetailBody({
  detail: d,
  me,
  busy,
  act,
  teletour,
}: ActionProps & { detail: CaseDetail; teletour: TeletourCase | null }) {
  // Same per-case choice as the insurance page, so it carries between the two (finding 5).
  const { insurerId, setInsurerId, productId, setProductId } = useCoverChoice(d, me);
  if (d.kind !== 'group') {
    return (
      <div className="panel" role="status">
        {t('TeleTour is available only for group trips.')}{' '}
        <a href={`#case/${d.id}`}>{t('Open insurance')}</a>.
      </div>
    );
  }
  const sharedEditable =
    d.status === 'DRAFT' && (!d.tour || ['RETURNED', 'REJECTED'].includes(d.tour.status));
  const tourLocked =
    d.bind?.status === 'SIMULATED_CONFIRMED' ||
    (d.tour &&
      ['RETURNED', 'REJECTED'].includes(d.tour.status) &&
      d.payments.some((payment) => payment.status === 'SIMULATED_SUCCEEDED'));
  return (
    <>
      <a href="#tele-tour" className="back-link">
        <ArrowLeft size={17} /> {t('TeleTour cases')}
      </a>
      <PageHeading
        eyebrow={`${d.reference} · ${t('GROUP TRIP')}`}
        title={t('TeleTour Contract')}
        subtitle={`${destinationLabel(d.destination)} · ${date(d.startDate)} – ${date(d.endDate)}`}
        action={<Badge value={d.tour?.status ?? 'NOT_SUBMITTED'} />}
      />
      <div className="panel">
        <h2>{t('Shared trip and traveller roster')}</h2>
        <p>
          {destinationLabel(d.destination)} · {date(d.startDate)} – {date(d.endDate)} ·{' '}
          {d.travellerCount} {t('traveller')}
          {d.travellerCount === 1 ? '' : 's'}
        </p>
        <p className="muted">
          {t(
            'These case details are reused by insurance and TeleTour. Each submission freezes its own workflow snapshot; neither snapshot is an issued policy or permit.',
          )}
        </p>
      </div>
      <GroupInsuranceReadiness detail={d} />
      {teletour && (
        <CommentList
          comments={openComments(teletour)}
          title={t('Correction requested on these fields')}
        />
      )}
      {teletour && <VersionHistory data={teletour} caseId={d.id} />}
      {sharedEditable && (
        <details className="shared-editor-details" open={d.travellerCount === 0}>
          <summary>{t('Edit shared trip and travellers')}</summary>
          <DraftEditor
            key={`${d.id}-${d.version}`}
            detail={d}
            me={me}
            busy={busy}
            act={act}
            workflow="tour"
            insurerId={insurerId}
            onInsurerChange={setInsurerId}
            productId={productId}
            onProductChange={setProductId}
          />
        </details>
      )}
      {d.travellerCount === 0 ? (
        <div className="panel" role="status">
          {t('Save at least one traveller in the shared roster before submitting TeleTour.')}
        </div>
      ) : tourLocked ? (
        <div className="panel" role="status">
          {t(
            'This paid or bound group needs reconciliation before another TeleTour version can be submitted. Payment cancellation or refund requires separate assessment. No coverage or permit is established by this demonstration.',
          )}
        </div>
      ) : !['TOURISM_REVIEW', 'SECURITY_REVIEW', 'CORRECTION_REQUIRED', 'REJECTED'].includes(
          d.status,
        ) ? (
        <TourEditor
          key={`${d.id}-${d.version}-${d.rosterVersion}-${d.tour?.version ?? 0}-${d.tour?.status ?? ''}`}
          detail={d}
          me={me}
          busy={busy}
          act={act}
          teletour={teletour}
        />
      ) : (
        <div className="panel" role="status">
          {t(
            'This legacy review version must finish or be revised before a new TeleTour submission.',
          )}
        </div>
      )}
      <GroupVerification detail={d} me={me} busy={busy} act={act} />
    </>
  );
}
