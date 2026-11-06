import type {
  Application,
  CaseDetail,
  CaseSummary,
  Traveller,
  FieldError,
  Role,
} from '../shared/contracts';
export type Me = {
  userId: string;
  tenantId: string;
  role: Role;
  name: string;
  csrf: string;
  mode: string;
  memberships: { id: string; name: string; role: string }[];
};
export type ReviewSummary = {
  id: string;
  reference: string;
  caseId: string;
  version: number;
  stage: string;
  purpose: 'insurance' | 'teletour';
  snapshotHash: string;
  createdAt: string;
  destination: string;
  travellerCount: number;
  decisions: Pick<CaseDetail['decisions'][number], 'stage' | 'outcome'>[];
};
export type ReviewDetail = Omit<ReviewSummary, 'destination' | 'travellerCount' | 'decisions'> & {
  decisions: CaseDetail['decisions'];
  endorsements: { stage: 'tourism' | 'security'; createdAt: string }[];
  payload: Omit<
    Application,
    'travellers' | 'companyLicence' | 'guideLicence' | 'vehicleLicence' | 'vehicles'
  > & {
    companyLicence: { expiresOn: string; provenance: string } | null;
    guideLicence: { expiresOn: string; provenance: string } | null;
    vehicleLicence: { expiresOn: string; capacity: number; provenance: string } | null;
    vehicles:
      | {
          expiresOn: string;
          capacity: number;
          assignedCount: number;
          provenance: string;
        }[]
      | null;
  };
};
export type ReviewTravellersPage = {
  items: Pick<Traveller, 'name' | 'nationality'>[];
  total: number;
  offset: number;
  nextOffset: number | null;
};
export type Actor = { id: string; name: string };
export type CasePage = {
  items: CaseSummary[];
  total: number;
  offset: number;
  nextOffset: number | null;
};
export type ReviewPage = {
  items: ReviewSummary[];
  total: number;
  status: 'all' | 'pending' | 'decided';
  purpose: 'all' | 'insurance' | 'teletour';
  age: 'all' | 'recent' | 'older';
  reference: string;
  cursor: string | null;
  nextCursor: string | null;
};
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fields: FieldError[] = [],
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
  const data = await response.json();
  if (!response.ok)
    throw new ApiError(
      response.status,
      data.error?.message ?? 'Request failed.',
      data.error?.fields ?? [],
    );
  return data as T;
}
export const label = (value: string) =>
  ({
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
    PENDING_REVIEW: 'Review pending',
    NOT_STARTED: 'Not started',
    NOT_SUBMITTED: 'Not submitted',
    PAYMENT_PENDING: 'Payment pending',
    PAYMENT_FAILED: 'Payment failed (demo)',
    ISSUANCE_PENDING: 'Insurance issuance pending',
    ISSUANCE_BLOCKED_PERMIT: 'Insurance issuance blocked by TeleTour decision',
    PRE_REVIEW_DEMO: 'Pre-review (demo)',
    SAMPLE_ONLY: 'Sample only',
    NOT_APPLICABLE: 'Not applicable',
  })[value] ?? value.replaceAll('_', ' ').toLowerCase();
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
