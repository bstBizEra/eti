import type { PaymentAttempt } from '../../shared/contracts';
import { paymentAttemptTerminal } from '../../shared/contracts';

// Client-side rules for the synthetic LaoQR payment screen (ADR-027). Pure functions, so
// they are unit tested without a browser.

/** Status polling: 2 s, then ×1.5 each time, capped at 15 s; at most `maxPolls`
 * requests, enough for a 15-minute gateway QR (ADR-106). */
export const poll = { firstMs: 2000, factor: 1.5, capMs: 15000, maxPolls: 70 } as const;
export const pollDelay = (n: number) =>
  Math.min(poll.capMs, Math.round(poll.firstMs * poll.factor ** Math.max(0, n)));
export const isTerminal = (status: PaymentAttempt['status']) =>
  paymentAttemptTerminal.includes(status);
/** Keep polling only while the attempt is open and the poll budget lasts. */
export const shouldPoll = (attempt: Pick<PaymentAttempt, 'status'> | null, polls: number) =>
  !!attempt && !isTerminal(attempt.status) && polls < poll.maxPolls;

/**
 * Seconds left before the attempt expires, by the server's clock: `skewMs` is the server
 * time minus the phone time when the attempt was read.
 */
export const secondsLeft = (expiresAt: string, nowMs: number, skewMs: number) =>
  Math.max(0, Math.ceil((Date.parse(expiresAt) - (nowMs + skewMs)) / 1000));
export const countdown = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
