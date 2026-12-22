import { dayMonthTime, getLang, laoDayMonthYear, t } from './i18n';
import { statusWord } from './status';
import type {
  Application,
  CaseDetail,
  CaseSummary,
  Traveller,
  FieldError,
  Role,
  Jurisdiction,
  FeatureFlags,
  TravellerGender,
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
  /**
   * Simulated payment, claims, refunds and partner decisions run here (DEMO_WORKFLOWS). When
   * false, those steps answer PARTNER_CONTRACT_REQUIRED, so screens say so up front (finding 1).
   */
  demoWorkflows?: boolean;
  /** Demo account sign-in (DEV_LOGIN): the account switcher and /auth/actors exist only then. */
  devLogin?: boolean;
  /** LaoQR codes come from the EASYPOS test gateway here (ADR-106), so a payer must scan one. */
  laoQrGateway?: boolean;
  memberships: { id: string; name: string; role: string }[];
  jurisdictions: Jurisdiction[];
  flags: FeatureFlags;
  /** Unread in-app notifications in the selected tenant (ADR-022). */
  unreadNotifications: number;
  /** An insurer member who decides medical claims: opens on claims and guarantees (UI only). */
  medicalReviewer?: boolean;
  /** A traveller account that can link sign-in methods (ADR-055); UI only. */
  signInMethods?: boolean;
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
    // Declared licence numbers for both ministries (ADR-065); never verification.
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
/** A status code's shown word: one dictionary for every portal (src/status.ts). */
export const label = (value: string) => statusWord(value);
export const money = (amount: number, currency: string) =>
  new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 0 }).format(
    amount / 100,
  );
// L1 (12 Dec test): dates and times read in Lao on a Lao page; browsers ship no Lao locale
// data, so the Lao month names come from src/i18n.ts. English is unchanged.
export const date = (value: string) => {
  const d = new Date(value + 'T12:00:00');
  return getLang() === 'lo'
    ? laoDayMonthYear(d.getDate(), d.getMonth() + 1, d.getFullYear())
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};
/**
 * One date-and-time format for every portal (UX test finding 12): "6 Dec 2026, 11:31" on
 * the Asia/Vientiane clock, whatever the browser's locale or zone. Dates alone use `date`.
 */
export const dateTime = (iso: string | Date) =>
  getLang() === 'lo'
    ? dayMonthTime(new Date(iso))
    : new Date(iso).toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Vientiane',
      });
export const emptyTraveller = (): Traveller => ({
  name: '',
  nationality: 'LA',
  birthDate: '',
  documentNumber: '',
});
/** Gender labels, as on a travel document (group roster and the individual form). */
export const genderLabel: Record<TravellerGender, string> = {
  M: 'Male (M)',
  F: 'Female (F)',
  X: 'Unspecified (X)',
};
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
