// Contracts for the help centre contact form and the public QR verify view (ADR-031).

export const supportTopics = [
  'buying',
  'payment',
  'wallet',
  'sos',
  'hospitals',
  'family_claims',
  'privacy',
  'other',
] as const;
export type SupportTopic = (typeof supportTopics)[number];

export const supportReplyChannels = ['email', 'phone', 'either'] as const;
export type SupportReplyChannel = (typeof supportReplyChannels)[number];

/** Message length and per-sender limits. Hour and day windows are rolling. */
export const supportLimits = { messageMin: 10, messageMax: 2000, perHour: 5, perDay: 20 } as const;

export type SupportRequest = {
  id: string;
  topic: SupportTopic;
  message: string;
  caseReference: string | null;
  replyChannel: SupportReplyChannel;
  /** Only RECEIVED until a staffed support desk exists (Phase 3). */
  status: 'RECEIVED';
  createdAt: string;
};

/** What a signed-out visitor who scans a traveller QR may see. Nothing identifying beyond this. */
export type PublicVerification = {
  /**
   * VALID: matches the current trip version and the trip has not ended (Asia/Vientiane date).
   * CANCELLED: an approved refund cancelled the whole trip or this traveller.
   */
  validity: 'VALID' | 'EXPIRED' | 'CANCELLED' | 'CANNOT_CONFIRM';
  traveller: { maskedName: string } | null;
  trip: { startDate: string; endDate: string } | null;
  insurance: { status: string };
  teletour: { status: string };
  /** Delegated demo issue only: publisher and risk-bearing insurer (see CoverCard.issue). */
  issue?: { by: string; onBehalfOf: string };
  checkedAt: string;
  demonstration: true;
  noCoverage: true;
  noPermit: true;
};

// ---------------------------------------------------------------------------------------
// Phase 3 step 7: disputes and support (ADR-045, migration 039). Types, constants and pure
// helpers only, so the lazy ticket, desk and insurer chunks add no runtime dependencies.

/** Support tickets, the eTravel desk and complaint routing (default off, ADR-021). */
export const supportDeskFlag = 'support.desk';
/** Roles that work the desk, in an eTravel operations organisation only. */
export const supportDeskRoles = ['admin', 'staff'] as const;
/** Roles that open tickets: travellers and agency members. */
export const supportRequesterRoles = ['customer', 'preparer', 'submitter'] as const;

export const ticketCategories = [
  'payment',
  'refund',
  'claim',
  'guarantee_of_payment',
  'policy',
  'technical',
  'complaint',
  'other',
] as const;
export type TicketCategory = (typeof ticketCategories)[number];
export const ticketStatuses = [
  'new',
  'open',
  'waiting_on_requester',
  'resolved',
  'closed',
] as const;
export type TicketStatus = (typeof ticketStatuses)[number];
export type TicketKind = 'support' | 'complaint' | 'decision_dispute' | 'refund_review';
export type TicketLinkKind = 'case' | 'refund' | 'claim' | 'gop';
export type TicketSide = 'traveller' | 'agency';
export type FormalPath = 'claim_appeal_open' | 'claim_appeal_available' | null;

/** Message length and per-requester opening limits (rolling windows). */
export const ticketLimits = { messageMin: 10, messageMax: 2000, perHour: 5, perDay: 20 } as const;
/** A resolved ticket may be reopened for this many days (`support_ticket_guard` repeats it). */
export const supportReopenDays = 14;

/**
 * SLA targets per category, in hours from opening. A LABELLED SYNTHETIC CONSTANT: no staffed
 * desk, desk hours or complaint regulation exist (ADR-045 PENDING). Kept here rather than as
 * a new ADR-039 rule kind: a kind would redefine the shared rule-kind CHECK, the reader
 * function and add a console editor while other rule work is in flight. Each ticket copies
 * the hours and this version at opening, so a later change never moves an existing target.
 */
export const supportSla = {
  source: 'synthetic_default',
  version: 'synthetic-2026.12',
  targets: {
    payment: { firstResponseHours: 8, resolutionHours: 72 },
    refund: { firstResponseHours: 24, resolutionHours: 120 },
    claim: { firstResponseHours: 24, resolutionHours: 120 },
    guarantee_of_payment: { firstResponseHours: 4, resolutionHours: 48 },
    policy: { firstResponseHours: 24, resolutionHours: 120 },
    technical: { firstResponseHours: 8, resolutionHours: 72 },
    complaint: { firstResponseHours: 24, resolutionHours: 240 },
    other: { firstResponseHours: 48, resolutionHours: 240 },
  } satisfies Record<TicketCategory, { firstResponseHours: number; resolutionHours: number }>,
} as const;

/** Allowed status moves; `support_ticket_guard` enforces the same table. Closed is final. */
export const ticketTransitions: Record<TicketStatus, readonly TicketStatus[]> = {
  new: ['open', 'waiting_on_requester', 'resolved'],
  open: ['waiting_on_requester', 'resolved'],
  waiting_on_requester: ['open', 'resolved'],
  resolved: ['open', 'closed'],
  closed: [],
};
/** Moves the requesting side may make itself (reply, reopen, accept the resolution). */
export const requesterTransitions: readonly (readonly [TicketStatus, TicketStatus])[] = [
  ['waiting_on_requester', 'open'],
  ['resolved', 'open'],
  ['resolved', 'closed'],
];
export const canMoveTicket = (from: TicketStatus, to: TicketStatus) =>
  ticketTransitions[from].includes(to);

/** True while a resolved ticket may still be reopened. */
export function canReopen(resolvedAt: string | null, now: number) {
  return !!resolvedAt && now - Date.parse(resolvedAt) <= supportReopenDays * 86_400_000;
}

export type SlaClock = {
  dueAt: string;
  /** met/breached once the event happened; due/overdue while it has not. */
  state: 'met' | 'breached' | 'due' | 'overdue';
  /** Milliseconds left (negative when overdue); 0 once met or breached. */
  remainingMs: number;
};
export type TicketSla = {
  source: 'synthetic_default';
  version: string;
  firstResponse: SlaClock;
  resolution: SlaClock;
};

function clock(createdAt: string, hours: number, doneAt: string | null, now: number): SlaClock {
  const due = Date.parse(createdAt) + hours * 3_600_000;
  if (doneAt)
    return {
      dueAt: new Date(due).toISOString(),
      state: Date.parse(doneAt) <= due ? 'met' : 'breached',
      remainingMs: 0,
    };
  return {
    dueAt: new Date(due).toISOString(),
    state: now <= due ? 'due' : 'overdue',
    remainingMs: due - now,
  };
}

/**
 * SLA state of one ticket on the server clock. First response: the first desk reply the
 * requester can see (internal notes do not count). Resolution: resolved (or closed); a
 * reopened ticket runs against its original target again. Wall-clock hours: no desk hours or
 * pause while waiting on the requester are defined yet (ADR-045 PENDING).
 */
export function ticketSla(
  t: {
    createdAt: string;
    firstResponseHours: number;
    resolutionHours: number;
    firstRespondedAt: string | null;
    resolvedAt: string | null;
    closedAt: string | null;
    slaVersion: string;
  },
  now: number,
): TicketSla {
  return {
    source: 'synthetic_default',
    version: t.slaVersion,
    firstResponse: clock(t.createdAt, t.firstResponseHours, t.firstRespondedAt, now),
    resolution: clock(t.createdAt, t.resolutionHours, t.resolvedAt ?? t.closedAt, now),
  };
}

/** A ticket as its requester sees it: no internal notes, desk identities or insurer tenant. */
export type TicketSummary = {
  id: string;
  reference: string;
  category: TicketCategory;
  kind: TicketKind;
  status: TicketStatus;
  link: { kind: TicketLinkKind; reference: string; caseReference: string | null } | null;
  routedTo: 'etravel' | 'insurer';
  formalPath: FormalPath;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  reopenableUntil: string | null;
};
export type TicketMessage = {
  id: string;
  side: 'requester' | 'desk';
  internal: boolean;
  /** Desk staff see the author's name; the requester sees "eTravel support" for the desk. */
  author: string | null;
  message: string;
  attachment: { mediaType: string; byteSize: number } | null;
  createdAt: string;
};
export type TicketEvent = {
  kind: 'opened' | 'status' | 'assigned' | 'first_response' | 'routed_insurer';
  from: TicketStatus | null;
  to: TicketStatus | null;
  createdAt: string;
};
export type TicketDetail = TicketSummary & {
  messages: TicketMessage[];
  events: TicketEvent[];
  attachmentsEnabled: boolean;
  synthetic: true;
};
export type LinkOption = {
  kind: TicketLinkKind;
  id: string;
  reference: string;
  caseReference: string | null;
  /** The insurer decided (refund, claim or GOP): a complaint about it goes to the insurer too. */
  decided: boolean;
  formalPath: FormalPath;
};

export type DeskTicket = TicketSummary & {
  requesterSide: TicketSide;
  assignee: { id: string; name: string } | null;
  assignedToMe: boolean;
  firstRespondedAt: string | null;
  sla: TicketSla;
};
export type DeskQueue = { items: DeskTicket[]; synthetic: true; staffedDesk: false };
export type DeskTicketDetail = DeskTicket & {
  messages: TicketMessage[];
  events: TicketEvent[];
  synthetic: true;
};

/** What the routed insurer sees: a read-only "complaint received" item, nothing more. */
export type InsurerComplaint = {
  id: string;
  reference: string;
  category: TicketCategory;
  kind: 'decision_dispute' | 'refund_review';
  link: { kind: 'refund' | 'claim' | 'gop'; reference: string };
  formalPath: FormalPath;
  status: 'with_etravel' | 'closed_by_etravel';
  receivedAt: string;
};
