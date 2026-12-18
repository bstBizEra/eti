// Audit trail contract shared by the API and the web viewer. No runtime dependencies,
// so the web bundle can import the filter groups without pulling in zod.

/** One immutable audit event as a case viewer sees it: the actor by display name only. */
export type AuditEvent = {
  id: string;
  action: string;
  createdAt: string;
  actor: string;
  /**
   * Set when eTravel itself acted, not a person (12 Dec 2026 UX test N3): the delegated demo
   * issue (ADR-034 amendment 2) records what triggered it, a successful payment or the last
   * TeleTour approval. `actor` then reads "eTravel · delegated issue".
   */
  systemTrigger?: SystemTrigger;
  /** Admin console events only: who or what the action was about (ADR-033). */
  subject?: string;
};
/** What made eTravel act on its own: a successful payment or the last TeleTour approval. */
export type SystemTrigger = 'payment' | 'teletour_approval';
/** The one audit action eTravel writes as itself, not as the signed-in person. */
export const delegatedIssueAction = 'bind.delegated_demo.simulated_confirmed';
/** How the API names eTravel as the actor of a delegated issue. */
export const systemActorName = 'eTravel · delegated issue';
/**
 * A refund's insurer decision and money steps on the case trail (ADR-104) name the role, not
 * the insurer's or finance officer's name: the traveller or agency never sees staff names.
 */
export const refundActorNames = { insurer: 'Insurer', finance: 'eTravel finance' } as const;
/**
 * SQL for the actor columns of one `audit_events a` row joined to `users u` and, for the
 * trigger, `cases c` (LEFT JOIN: null when the viewer cannot read the case). Fixed text,
 * never built from input.
 */
export const auditActorSql = `CASE WHEN a.action='${delegatedIssueAction}' THEN '${systemActorName}' WHEN a.action LIKE 'refund.insurer\\_%' THEN '${refundActorNames.insurer}' WHEN a.action LIKE 'refund.money\\_%' THEN '${refundActorNames.finance}' ELSE u.name END AS actor, CASE WHEN a.action='${delegatedIssueAction}' THEN CASE c.kind WHEN 'group' THEN 'teletour_approval' WHEN 'individual' THEN 'payment' END END AS "systemTrigger"`;

/** A newest-first page; `nextCursor` is opaque and null on the last page. */
export type AuditPage = { items: AuditEvent[]; nextCursor: string | null };

/**
 * Filter groups by the first segment of an action ("quote.offered.demo" -> "quote").
 * The API accepts only these ids, so a filter never becomes free-form SQL text.
 */
export const auditGroups = {
  application: ['application', 'draft', 'manifest', 'revision'],
  submission: ['snapshot', 'teletour', 'contract', 'verification'],
  review: ['review'],
  insurance: ['quote', 'payment', 'bind', 'insurer', 'demonstration', 'refund', 'policy'],
} as const satisfies Record<string, readonly string[]>;
export type AuditGroup = keyof typeof auditGroups;
export const auditGroupIds = Object.keys(auditGroups) as AuditGroup[];

export const auditPageSize = { default: 25, max: 100 } as const;
