import { t } from './i18n';
import type {
  Application,
  CaseDetail,
  CaseSummary,
  Traveller,
  FieldError,
  Role,
  Jurisdiction,
  FeatureFlags,
} from '../shared/contracts';
import type { InsuranceStage } from '../shared/insuranceStage';
import type { TeletourReviewInfo } from '../shared/teletour';
export type Me = {
  userId: string;
  tenantId: string;
  role: Role;
  name: string;
  csrf: string;
  mode: string;
  memberships: { id: string; name: string; role: string }[];
  jurisdictions: Jurisdiction[];
  flags: FeatureFlags;
  /** Unread in-app notifications in the selected tenant (ADR-022). */
  unreadNotifications: number;
};
export type Review = {
  id: string;
  reference: string;
  caseId: string;
  version: number;
  stage: string;
  snapshotHash: string;
  /** Group insurance stage frozen when this TeleTour version was submitted; null for older versions. */
  insuranceAtSubmission: InsuranceStage | null;
  decisions: CaseDetail['decisions'];
  /** teletour.v2 versions only (ADR-036): frozen order, SLA clocks and return comments. */
  teletour?: TeletourReviewInfo | null;
  payload: Omit<
    Application,
    'travellers' | 'companyLicence' | 'guideLicence' | 'vehicleLicence' | 'vehicles'
  > & {
    travellers: Pick<Traveller, 'name' | 'nationality'>[];
    // Declared licence numbers for both ministries (ADR-064); never verification.
    companyLicence: { number?: string; expiresOn: string; provenance: string } | null;
    guideLicence: { number?: string; expiresOn: string; provenance: string } | null;
    vehicleLicence: {
      number?: string;
      expiresOn: string;
      capacity: number;
      provenance: string;
    } | null;
    vehicles:
      | {
          number?: string;
          expiresOn: string;
          capacity: number;
          travellerIndexes: number[];
          provenance: string;
        }[]
      | null;
  };
};
export type Actor = { id: string; name: string };
export type CasePage = {
  items: CaseSummary[];
  total: number;
  offset: number;
  nextOffset: number | null;
};
export type ReviewPage = {
  items: Review[];
  total: number;
  status: 'all' | 'pending' | 'decided';
  reference: string;
  cursor: string | null;
  nextCursor: string | null;
};
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fields: FieldError[] = [],
    /** The API's error code (e.g. REAUTH_REQUIRED), when the response carried one. */
    public code?: string,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  me: Pick<Me, 'csrf' | 'tenantId'> | null,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch('/api/v1' + path, {
    method,
    credentials: 'same-origin',
    signal,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(me ? { 'X-CSRF-Token': me.csrf, 'X-Tenant-ID': me.tenantId } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    // A proxy or gateway error (e.g. the dev proxy's 502) has no JSON body.
    const data = await response.json().catch(() => null);
    throw new ApiError(
      response.status,
      data?.error?.message ?? 'Request failed.',
      data?.error?.fields ?? [],
      typeof data?.error?.code === 'string' ? data.error.code : undefined,
    );
  }
  return (await response.json()) as T;
}
// A group draft can exist before its destination is entered.
export const destinationLabel = (destination: string) => destination || t('Destination not set');
export const label = (value: string) =>
  t(
    {
      DRAFT: 'Draft',
      TOURISM_REVIEW: 'Tourism review',
      SECURITY_REVIEW: 'Security review',
      CORRECTION_REQUIRED: 'Needs correction',
      READY_FOR_QUOTE: 'Ready for a quote',
      DEMO_COMPLETE: 'Demo complete',
      DEMO_DECLINED: 'Demo declined',
      BIND_UNKNOWN: 'Bind outcome unknown',
      REJECTED: 'Rejected',
      DEMO_APPROVED: 'Demo approved',
      RETURNED: 'Correction requested',
      SIMULATED_SUCCEEDED: 'Payment simulated',
      SIMULATED_FAILED: 'Payment failed (demo)',
      PENDING: 'Payment pending',
      NOT_STARTED: 'Not started',
      NOT_SUBMITTED: 'Not submitted',
      NOT_APPLICABLE: 'Not applicable',
      NOT_ISSUED: 'Not issued',
      PAYMENT_PENDING: 'Payment pending',
      PAYMENT_FAILED: 'Payment failed (demo)',
      ISSUANCE_PENDING: 'Insurance issuance pending',
      ISSUANCE_BLOCKED_PERMIT: 'Insurance issuance blocked by TeleTour decision',
      PRE_REVIEW_DEMO: 'Pre-review (demo)',
      ACCEPTED_DEMO: 'Insurer accepted (demo)',
      DECLINED_DEMO: 'Insurer declined (demo)',
      REFERRED_DEMO: 'Insurer needs information (demo)',
      SIMULATED_CONFIRMED: 'Insurer confirmed (demo)',
      SIMULATED_DECLINED: 'Insurer declined (demo)',
      SIMULATED_UNKNOWN: 'Insurer outcome unknown',
      AWAITING_DECISION: 'Awaiting your decision',
      QUOTE_ACCEPTED: 'Quote accepted',
      PAID_AWAITING_INSURER: 'Paid · awaiting insurer',
      INSURER_CONFIRMED_DEMO: 'Insurer confirmed (demo)',
      NOT_RECORDED: 'Not recorded (older version)',
      AWAITING_INSURER: 'Awaiting insurer',
      DEMO_RECORD_ONLY: 'Demonstration record only',
      EPOLICY_NOT_ISSUED: 'Not issued',
    }[value] ?? value.replaceAll('_', ' ').toLowerCase(),
  );
export const money = (amount: number, currency: string) =>
  new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 0 }).format(
    amount / 100,
  );
export const date = (value: string) =>
  new Date(value + 'T12:00:00').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
export const emptyTraveller = (): Traveller => ({
  name: '',
  nationality: 'LA',
  birthDate: '',
  documentNumber: '',
});
export type ActionProps = {
  me: Me;
  busy: boolean;
  act: (fn: () => Promise<unknown>, refresh?: boolean) => Promise<void>;
};
/** One status for a case everywhere: past the quote, the insurance stage says more than READY_FOR_QUOTE. */
export const shownStatus = (c: CaseSummary) =>
  c.status === 'READY_FOR_QUOTE' && c.insuranceStage !== 'NOT_STARTED'
    ? c.insuranceStage
    : c.status;
