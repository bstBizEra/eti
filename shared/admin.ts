// Admin console v1 contract (ADR-033). Types only, so the lazy console chunk adds no runtime.

/** Feature flag that opens the console for eTravel staff (default off, ADR-021). */
export const adminConsoleFlag = 'admin.console';
/** Roles whose home portal is /admin (src/portals.ts). */
export const consoleRoles = ['admin', 'staff', 'finance'] as const;
export type ConsoleRole = (typeof consoleRoles)[number];
/** Roles an admin assigns directly; admin itself needs a second admin's approval. */
export const assignableRoles = ['staff', 'finance'] as const;
export type AssignableRole = (typeof assignableRoles)[number];
/** Minutes a reveal of traveller identity fields stays valid. */
export const revealMinutes = 10;
/** A case counts as stuck after this many hours in SUBMITTED without a demonstration bind. */
export const stuckAfterHours = 48;

export type AdminExceptionKind =
  'payment_failed' | 'payment_expired' | 'partner_unavailable' | 'stuck';
export type AdminException = {
  kind: AdminExceptionKind;
  caseId: string;
  reference: string;
  caseKind: 'individual' | 'group';
  tenantName: string;
  detail: string;
  since: string;
};
export type AdminExceptionQueue = {
  items: AdminException[];
  stuckAfterHours: number;
  synthetic: true;
};

/** A traveller as the console shows it: identity fields masked unless a reveal is active. */
export type AdminTraveller = {
  name: string;
  nationality: string;
  birthDate: string;
  documentNumber: string;
};
export type AdminCase = {
  id: string;
  reference: string;
  kind: 'individual' | 'group';
  status: string;
  tenantName: string;
  updatedAt: string;
  destination: string;
  startDate: string;
  endDate: string;
  paymentStatus: string | null;
  attemptStatus: string | null;
  bindStatus: string | null;
  travellers: AdminTraveller[];
  /** ISO time the actor's reveal ends, or null while fields are masked. */
  revealedUntil: string | null;
  /** True when this role may ask to reveal identity fields (admin, staff). */
  canReveal: boolean;
  synthetic: true;
};

export type AdminMember = {
  userId: string;
  name: string;
  role: ConsoleRole | string;
  active: boolean;
  /** True for an invited account that has no linked sign-in identity yet. */
  invited: boolean;
  jurisdictions: { scope: string; code: string; label: string }[];
};
export type AdminRoleRequest = {
  id: string;
  targetUserId: string;
  targetName: string;
  requestedBy: string;
  requestedByName: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: string;
  decidedByName: string | null;
  /** GRANT makes the target an admin; REMOVE takes the admin role away (ADR-091). */
  action: 'GRANT' | 'REMOVE';
  /** For REMOVE: the target's role afterwards, or 'revoked' for no access. */
  removeTo: 'staff' | 'finance' | 'revoked' | null;
};
export type AdminUsers = { members: AdminMember[]; requests: AdminRoleRequest[] };

/** A person who signed in through the sign-in broker and has no workspace yet (ADR-051). */
export type AdminPendingAccess = {
  userId: string;
  name: string;
  /** ISO times of the first and latest broker sign-in; null for older accounts. */
  firstSignInAt: string | null;
  lastSignInAt: string | null;
};
export type AdminPendingAccessList = {
  items: AdminPendingAccess[];
  /** False while no OIDC issuer is configured: nobody can be pending. */
  signInConfigured: boolean;
};
export type AdminGrantResult = {
  userId: string;
  role: AssignableRole;
  status: 'GRANTED' | 'ALREADY_GRANTED';
};
