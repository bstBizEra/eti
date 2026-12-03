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
  /** VALID: matches the current trip version and the trip has not ended (Asia/Vientiane date). */
  validity: 'VALID' | 'EXPIRED' | 'CANNOT_CONFIRM';
  traveller: { maskedName: string } | null;
  trip: { startDate: string; endDate: string } | null;
  insurance: { status: string };
  teletour: { status: string };
  checkedAt: string;
  demonstration: true;
  noCoverage: true;
  noPermit: true;
};
