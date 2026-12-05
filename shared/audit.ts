// Audit trail contract shared by the API and the web viewer. No runtime dependencies,
// so the web bundle can import the filter groups without pulling in zod.

/** One immutable audit event as a case viewer sees it: the actor by display name only. */
export type AuditEvent = {
  id: string;
  action: string;
  createdAt: string;
  actor: string;
  /** Admin console events only: who or what the action was about (ADR-033). */
  subject?: string;
};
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
  insurance: ['quote', 'payment', 'bind', 'insurer', 'demonstration'],
} as const satisfies Record<string, readonly string[]>;
export type AuditGroup = keyof typeof auditGroups;
export const auditGroupIds = Object.keys(auditGroups) as AuditGroup[];

export const auditPageSize = { default: 25, max: 100 } as const;
