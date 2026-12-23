import { useEffect, useRef, useState, type Ref } from 'react';
import QRCode from 'qrcode';
import { CreditCard, QrCode, RefreshCw, ReceiptText, CircleAlert, Clock } from 'lucide-react';
import type { CaseDetail, Payment, PaymentAttempt, Quote } from '../../shared/contracts';
import { api, money, type ActionProps } from '../lib';
import { t } from '../i18n';
import {
  countdown,
  isTerminal,
  mayStillArrive,
  pollDelay,
  secondsLeft,
  shouldPoll,
} from './paymentState';
import { Money } from '../ui/Money';
import { replacementMoney } from '../../shared/replacement';

type Method = 'card' | 'lao_qr';
const methodName = (method: Payment['method']) =>
  method === 'lao_qr'
    ? 'LaoQR'
    : method === 'card'
      ? t('Card')
      : method === 'credit'
        ? t('Already paid (credit)')
        : t('Legacy demonstration');
const stamp = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Vientiane',
  });

/**
 * Phone purchase in the traveller app (ADR-027): LaoQR first, card second, then one
 * synthetic attempt at a time with a countdown. Every outcome comes from the demonstration
 * simulator; no money moves and nothing here settles a payment or issues cover.
 */
export function MobilePayment({
  detail: d,
  quote: q,
  payment,
  me,
  busy,
  act,
  onContinue,
}: ActionProps & {
  detail: CaseDetail;
  quote: Quote;
  payment: Payment | undefined;
  /** Opens the insurer step once the traveller has seen the receipt. */
  onContinue?: () => void;
}) {
  const [method, setMethod] = useState<Method>('lao_qr');
  const [attempt, setAttempt] = useState<PaymentAttempt | null>(payment?.attempts[0] ?? null);
  const [skew, setSkew] = useState(0);
  const latest = payment?.attempts[0] ?? null;
  // Adopt the attempt from a refreshed case whenever it changes.
  useEffect(() => {
    if (
      latest &&
      (latest.id !== attempt?.id ||
        latest.status !== attempt?.status ||
        latest.moneyInReview !== attempt?.moneyInReview)
    )
      adopt(latest);
  }, [latest?.id, latest?.status, latest?.moneyInReview]);
  function adopt(next: PaymentAttempt) {
    setAttempt(next);
    setSkew(Date.parse(next.serverTime) - Date.now());
  }

  // Bounded polling with backoff while the attempt is open; stops on a terminal state.
  const [polls, setPolls] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const left = attempt ? secondsLeft(attempt.expiresAt, now, skew) : 0;
  const open = !!attempt && !isTerminal(attempt.status);
  useEffect(() => setPolls(0), [attempt?.id]);
  useEffect(() => {
    if (!shouldPoll(attempt, polls)) return;
    const abort = new AbortController();
    // At expiry, ask at once so the screen does not wait out a long backoff step.
    const delay = !open
      ? pollDelay(polls)
      : left === 0
        ? 300
        : Math.min(pollDelay(polls), left * 1000 + 300);
    const timer = setTimeout(() => {
      api<PaymentAttempt>(`/payment-attempts/${attempt!.id}`, me, 'GET', undefined, abort.signal)
        .then((next) => {
          if (!abort.signal.aborted) adopt(next);
        })
        .catch(() => undefined)
        .finally(() => {
          if (!abort.signal.aborted) setPolls((n) => n + 1);
        });
    }, delay);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [attempt?.id, attempt?.status, attempt?.moneyInReview, polls, left === 0]);
  useEffect(() => {
    if (!open) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [open]);

  const [qr, setQr] = useState('');
  useEffect(() => {
    let live = true;
    setQr('');
    if (attempt?.qrPayload && attempt.status === 'PENDING')
      void QRCode.toDataURL(attempt.qrPayload, { width: 232, margin: 2 }).then((url) => {
        if (live) setQr(url);
      });
    return () => {
      live = false;
    };
  }, [attempt?.qrPayload, attempt?.status]);

  // M5 (7 Dec retest): a success seen by polling refreshes the case at once, so the case
  // status, the step states and the receipt agree without tapping "See policy status".
  const settled = payment?.status === 'SIMULATED_SUCCEEDED';
  useEffect(() => {
    if (attempt?.status === 'SUCCEEDED' && !settled) void act(async () => undefined, true);
  }, [attempt?.status, settled]);

  const heading = useRef<HTMLHeadingElement>(null);
  const shownStatus = attempt?.status;
  const inReview = attempt?.moneyInReview ?? null;
  // Paying again while the first money is being checked takes a second, explicit step.
  const [again, setAgain] = useState(false);
  useEffect(() => setAgain(false), [attempt?.id, inReview]);
  useEffect(() => {
    if (shownStatus && shownStatus !== 'PENDING') heading.current?.focus({ preventScroll: false });
  }, [shownStatus, inReview, again]);
  const refresh = async () => {
    const next = await api<PaymentAttempt>(`/payment-attempts/${attempt!.id}`, me);
    adopt(next);
    return next;
  };

  // G3 (ADR-104): after a decline or expiry the traveller may retry with the other method;
  // the same payment switches method, so still only one payment can ever succeed.
  const start = (switchTo?: Method) =>
    void act(
      async () => {
        // The money may have arrived since the page last asked: look before a new code.
        if (attempt && mayStillArrive(attempt)) {
          const now = await refresh();
          if (now.moneyInReview || now.status !== 'EXPIRED') return;
        }
        const intent =
          payment && !(switchTo && switchTo !== payment.method)
            ? payment
            : await api<Payment>(`/quotes/${q.id}/payment`, me, 'POST', {
                idempotencyKey: crypto.randomUUID(),
                method: switchTo ?? method,
              });
        adopt(
          await api<PaymentAttempt>(`/payments/${intent.id}/attempts`, me, 'POST', {
            idempotencyKey: crypto.randomUUID(),
          }),
        );
      },
      !payment || Boolean(switchTo && switchTo !== payment.method),
    );
  const simulate = (outcome: 'success' | 'failure' | 'expire') =>
    void act(async () => {
      adopt(
        await api<PaymentAttempt>(`/payment-attempts/${attempt!.id}/simulate`, me, 'POST', {
          outcome,
        }),
      );
      // A success refreshes the case in the same action (the action lock would skip the
      // effect above while this action runs).
    }, outcome === 'success');
  const continueToResult = () =>
    settled && onContinue ? onContinue() : void act(async () => undefined, true);

  // The EASYPOS sandbox answers through its own payment notice (ADR-106): no simulator here.
  const gateway = attempt?.provider === 'easypos-sandbox';
  const demoLabel = (
    <p className="demo-pay-label">
      <span className="demo-dot" aria-hidden="true" />
      {gateway
        ? t('Test payment gateway · no real money moves')
        : t('Demonstration payment · no money moves')}
    </p>
  );
  // A changed paid trip charges only the difference after credit (ADR-103).
  const amount = money(
    payment?.chargeMinor ??
      (d.credit ? replacementMoney(q.amountMinor, d.credit.heldMinor).chargeMinor : q.amountMinor),
    q.currency,
  );

  // 1. Choose a method: LaoQR first, card second.
  if (!payment || !attempt)
    return (
      <div className="mobile-pay">
        {demoLabel}
        <div className="quote-total">
          <span>{t(d.credit ? 'To pay for this change' : 'Total illustrative premium')}</span>
          <strong>{amount}</strong>
        </div>
        {!payment ? (
          <fieldset className="payment-methods">
            <legend>{t('How would you like to pay?')}</legend>
            <label>
              <input
                type="radio"
                name="paymentMethod"
                value="lao_qr"
                checked={method === 'lao_qr'}
                onChange={() => setMethod('lao_qr')}
              />
              <span>
                <strong>
                  <QrCode size={18} aria-hidden="true" /> LaoQR
                </strong>
                <small>
                  {t('Scan with your banking app. This demonstration QR cannot be paid.')}
                </small>
              </span>
            </label>
            <label>
              <input
                type="radio"
                name="paymentMethod"
                value="card"
                checked={method === 'card'}
                onChange={() => setMethod('card')}
              />
              <span>
                <strong>
                  <CreditCard size={18} aria-hidden="true" /> {t('Card')}
                </strong>
                <small>{t('No card details are collected here.')}</small>
              </span>
            </label>
          </fieldset>
        ) : (
          <p className="muted">
            {t('Method:')} {methodName(payment.method)}
          </p>
        )}
        <div className="sticky-action">
          <button type="button" className="button primary" disabled={busy} onClick={() => start()}>
            {(payment?.method ?? method) === 'lao_qr'
              ? t('Show LaoQR code')
              : t('Continue to card payment')}
          </button>
        </div>
      </div>
    );

  const isQr = attempt.method === 'lao_qr';
  const facts = (
    <dl className="pay-facts">
      <div>
        <dt>{t('Amount')}</dt>
        <dd>
          <Money minor={attempt.amountMinor} currency={attempt.currency} />
        </dd>
      </div>
      <div>
        <dt>{t('Reference')}</dt>
        <dd>
          <code>{attempt.reference}</code>
        </dd>
      </div>
    </dl>
  );

  // 4. Succeeded: a synthetic receipt, then on to the three separate statuses.
  if (attempt.status === 'SUCCEEDED')
    return (
      <div className="mobile-pay">
        <PaymentReceipt attempt={attempt} headingRef={heading} />
        <div className="sticky-action">
          <button
            type="button"
            className="button primary"
            disabled={busy}
            onClick={continueToResult}
          >
            {t('See policy status')}
          </button>
        </div>
      </div>
    );

  // 2b. The money came, but too late to use (ADR-109): never say that no money moved.
  const earlier = inReview && (
    <>
      <h3 ref={open ? undefined : heading} tabIndex={-1}>
        <CircleAlert size={20} aria-hidden="true" />
        {inReview === 'checking'
          ? t('We received a payment · it is being checked')
          : t('Your earlier payment is to be returned')}
      </h3>
      <p>
        {inReview === 'checking'
          ? t(
              'A payment for this trip arrived, but too late or at a moment when it could not be used. Your trip is not paid yet. eTravel finance is checking it, so please do not pay again now.',
            )
          : t(
              'eTravel finance could not use the payment that arrived for this trip and has recorded that the money must be returned. Your trip is not paid. You can pay again now.',
            )}
      </p>
    </>
  );

  // 2/3. Expired or failed: say plainly that no money moved, where that is known, and offer
  // the next attempt.
  if (attempt.status === 'EXPIRED' || attempt.status === 'FAILED') {
    const expired = attempt.status === 'EXPIRED';
    if (inReview === 'checking' && !again)
      return (
        <div className="mobile-pay">
          {demoLabel}
          <div className="pay-state expired" role="status">
            {earlier}
          </div>
          {facts}
          <div className="sticky-action">
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={() => void act(refresh)}
            >
              <RefreshCw size={17} aria-hidden="true" />
              {t('Check again')}
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => setAgain(true)}
            >
              {t('Pay again anyway')}
            </button>
          </div>
        </div>
      );
    // The gateway's notice may only be late: nobody here knows that no money moved.
    const unconfirmed = mayStillArrive(attempt);
    return (
      <div className="mobile-pay">
        {demoLabel}
        {inReview === 'checking' ? (
          <div className="pay-state expired" role="status">
            <h3 ref={heading} tabIndex={-1}>
              <CircleAlert size={20} aria-hidden="true" />
              {t('You may pay twice')}
            </h3>
            <p>
              {t(
                'Your earlier payment is still being checked. If you pay again, eTravel finance must return one of the two payments, and that can take time.',
              )}
            </p>
          </div>
        ) : inReview ? (
          <div className="pay-state expired" role="status">
            {earlier}
          </div>
        ) : unconfirmed ? (
          <div className="pay-state expired" role="status">
            <h3 ref={heading} tabIndex={-1}>
              <Clock size={20} aria-hidden="true" />
              {t('QR code expired · payment not confirmed yet')}
            </h3>
            <p>
              {t(
                'If you already paid, do not pay again. The confirmation can come late, and your trip then changes to paid. If you did not pay, get a new code.',
              )}
            </p>
          </div>
        ) : (
          <div className={`pay-state ${expired ? 'expired' : 'failed'}`} role="status">
            <h3 ref={heading} tabIndex={-1}>
              {expired ? (
                <Clock size={20} aria-hidden="true" />
              ) : (
                <CircleAlert size={20} aria-hidden="true" />
              )}
              {expired
                ? isQr
                  ? t('QR code expired · no money moved')
                  : t('Payment window expired · no money moved')
                : t('Payment failed · no money moved')}
            </h3>
            <p>
              {expired
                ? isQr
                  ? t('This QR code can no longer be paid. Get a new code to try again.')
                  : t('This card attempt can no longer be completed. Start a new attempt.')
                : t(
                    'The payment did not go through. You were not charged. You can try again; only one payment can ever succeed.',
                  )}
            </p>
          </div>
        )}
        {facts}
        <div className="sticky-action">
          {unconfirmed && (
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={() => void act(refresh)}
            >
              <RefreshCw size={17} aria-hidden="true" />
              {t('Check again')}
            </button>
          )}
          <button
            type="button"
            className={`button ${unconfirmed ? 'secondary' : 'primary'}`}
            disabled={busy}
            onClick={() => start()}
          >
            {!unconfirmed && <RefreshCw size={17} aria-hidden="true" />}
            {unconfirmed
              ? t('I did not pay · get a new code')
              : expired
                ? isQr
                  ? t('Get a new QR code')
                  : t('Start again')
                : t('Try again')}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => start(isQr ? 'card' : 'lao_qr')}
          >
            {isQr ? t('Pay by card instead') : t('Pay with LaoQR instead')}
          </button>
        </div>
      </div>
    );
  }

  // 1b. Pending: QR (or card hand-off) with amount, reference and a countdown.
  return (
    <div className="mobile-pay">
      {demoLabel}
      {earlier && <div className="pay-state expired">{earlier}</div>}
      <div className="pay-state pending" role="status">
        <h3 ref={heading} tabIndex={-1}>
          {t('Waiting for payment')}
        </h3>
        <p>
          {isQr
            ? t('Scan this code with your banking app. The page updates on its own.')
            : t('Approve the payment with your card issuer. The page updates on its own.')}
        </p>
      </div>
      {isQr && (
        <figure className="laoqr">
          {qr ? (
            <img
              src={qr}
              width={232}
              height={232}
              alt={
                gateway
                  ? t('Test LaoQR code. Do not pay it with real money.')
                  : t('Demonstration LaoQR code. It cannot be paid.')
              }
            />
          ) : (
            <span className="laoqr-placeholder" aria-hidden="true" />
          )}
          <figcaption>
            {gateway
              ? t('Test QR · do not pay with real money')
              : t('Demonstration QR · not payable')}
          </figcaption>
        </figure>
      )}
      {facts}
      <p className="pay-countdown">
        <Clock size={16} aria-hidden="true" />
        {left > 0 ? (
          <>
            {t('Expires in')}{' '}
            <span
              role="timer"
              aria-live="off"
              aria-label={t('{n} min').replace('{n}', String(Math.ceil(left / 60)))}
            >
              {countdown(left)}
            </span>
          </>
        ) : (
          t('Checking…')
        )}
      </p>
      <p className="fineprint">
        {t('Attempt')} {attempt.attemptNo} · {methodName(attempt.method)}
      </p>
      {gateway && !attempt.qrPayload && (
        <button type="button" className="button primary" disabled={busy} onClick={() => start()}>
          {t('Show LaoQR code')}
        </button>
      )}
      {!gateway && (
        <section className="simulation-controls" aria-labelledby="pay-sim-title">
          <h4 id="pay-sim-title">{t('Demonstration simulator')}</h4>
          <p>{t('No bank is connected. Choose what the payer’s bank does.')}</p>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => simulate('success')}
          >
            {t('Simulate: payer approves')}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => simulate('failure')}
          >
            {t('Simulate: payment fails')}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => simulate('expire')}
          >
            {isQr ? t('Simulate: QR code expires') : t('Simulate: time runs out')}
          </button>
        </section>
      )}
      <p className="fineprint">
        {d.reference} · {t('Only one payment for this version can ever succeed.')}
      </p>
    </div>
  );
}

/** Synthetic receipt for a succeeded attempt. Never a tax receipt or proof of settlement. */
export function PaymentReceipt({
  attempt,
  headingRef,
}: {
  attempt: PaymentAttempt;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <section className="pay-receipt" aria-labelledby={`receipt-${attempt.id}`}>
      <h3 id={`receipt-${attempt.id}`} ref={headingRef} tabIndex={-1}>
        <ReceiptText size={20} aria-hidden="true" />
        {t('Demonstration receipt · not a tax receipt')}
      </h3>
      <p className="muted">
        {t(
          'Demonstration payment recorded. No money moved and no cover is issued by this receipt.',
        )}
      </p>
      <dl className="pay-facts">
        <div>
          <dt>{t('Reference')}</dt>
          <dd>
            <code>{attempt.reference}</code>
          </dd>
        </div>
        <div>
          <dt>{t('Amount')}</dt>
          <dd>{money(attempt.amountMinor, attempt.currency)}</dd>
        </div>
        <div>
          <dt>{t('Method')}</dt>
          <dd>{methodName(attempt.method)}</dd>
        </div>
        <div>
          <dt>{t('Time')}</dt>
          <dd>{stamp(attempt.completedAt ?? attempt.createdAt)}</dd>
        </div>
      </dl>
    </section>
  );
}
