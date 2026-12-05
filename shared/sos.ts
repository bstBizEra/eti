// SOS desk console contract (ADR-043, migration 037). Types and constants only, so the lazy
// desk chunk and the traveller SOS screen add no runtime dependencies.

/** Opens the desk console for eTravel operations admin and staff (default off, ADR-021). */
export const sosDeskFlag = 'sos.desk';
/**
 * The traveller's live alert to the desk (default off). It stays off until a staffed 24/7
 * desk and its operating procedure exist (ADR-043 PENDING); while off the traveller app shows
 * only the emergency numbers and the "not a monitored emergency service" wording.
 */
export const sosLiveAlertFlag = 'sos.live_alert';
/** Roles that work the desk, in an eTravel operations organisation only. */
export const sosDeskRoles = ['admin', 'staff'] as const;

export const sosStatuses = [
  'open',
  'acknowledged',
  'responder_assigned',
  'escalated',
  'resolved',
] as const;
export type SosStatus = (typeof sosStatuses)[number];
export const sosPriorities = ['critical', 'high', 'normal'] as const;
export type SosPriority = (typeof sosPriorities)[number];
export const sosCategories = ['medical', 'accident', 'security', 'lost', 'other'] as const;
export type SosCategory = (typeof sosCategories)[number];
export const responderKinds = [
  'hospital',
  'police',
  'tourist_police',
  'insurer_assistance',
] as const;
export type ResponderKind = (typeof responderKinds)[number];

/** Drill areas with a coarse, synthetic last-known point (two decimals, about 1 km). */
export const sosAreas = {
  vientiane: { label: 'Vientiane Capital', latitude: 17.97, longitude: 102.61 },
  luang_prabang: { label: 'Luang Prabang', latitude: 19.89, longitude: 102.14 },
  vang_vieng: { label: 'Vang Vieng', latitude: 18.92, longitude: 102.45 },
  pakse: { label: 'Pakse', latitude: 15.12, longitude: 105.8 },
} as const;
export type SosArea = keyof typeof sosAreas;
export const sosAreaIds = Object.keys(sosAreas) as SosArea[];

/**
 * Allowed status moves; the database trigger `sos_case_guard` enforces the same table.
 * A resolved case is closed. Re-assigning a responder keeps `responder_assigned`.
 */
export const sosTransitions: Record<SosStatus, readonly SosStatus[]> = {
  open: ['acknowledged'],
  acknowledged: ['responder_assigned', 'escalated', 'resolved'],
  responder_assigned: ['responder_assigned', 'escalated', 'resolved'],
  escalated: ['responder_assigned', 'resolved'],
  resolved: [],
};
export const canMove = (from: SosStatus, to: SosStatus) => sosTransitions[from].includes(to);

export const sosNoteMax = 1000;

export type SosQueueItem = {
  id: string;
  reference: string;
  drill: boolean;
  status: SosStatus;
  priority: SosPriority;
  category: SosCategory;
  area: SosArea | null;
  caseReference: string | null;
  openedAt: string;
  updatedAt: string;
};
export type SosQueue = { items: SosQueueItem[]; liveAlerts: false; synthetic: true };

export type SosResponder = { id: string; name: string; kind: ResponderKind; area: SosArea };
export type SosLogEntry = {
  id: string;
  kind: 'opened' | 'acknowledged' | 'note' | 'responder_assigned' | 'escalated' | 'resolved';
  actor: string;
  note: string | null;
  responder: string | null;
  createdAt: string;
};
export type SosCaseDetail = SosQueueItem & {
  /** True when the drill is linked to a traveller account (via an eTravel case). */
  travellerLinked: boolean;
  location: { latitude: number; longitude: number; coarse: true; synthetic: true } | null;
  acknowledgedAt: string | null;
  escalatedAt: string | null;
  resolvedAt: string | null;
  responder: SosResponder | null;
  log: SosLogEntry[];
  responders: SosResponder[];
  synthetic: true;
};

/** What a traveller sees of their own SOS cases: status only. */
export type SosMyCase = {
  reference: string;
  drill: boolean;
  status: SosStatus;
  openedAt: string;
  updatedAt: string;
};
