// Gateway payment notices that did not settle a payment (ADR-107). Finance reads why, looks the
// payment up with the gateway and records a result. Nothing here marks a trip paid.
import { useEffect, useRef, useState } from 'react';
import {
  noticeResolutions,
  type NoticeResolution,
  type PaymentNotice,
  type PaymentNoticeList,
} from '../../shared/finance';
import { ErrorBox } from '../components';
import { api, ApiError, money, type Me } from '../lib';
import { t } from '../i18n';
import { when } from './common';
import { useApi } from './useApi';

/** Why a notice needs a person, and what to look at. Codes come from migrations 091 and 092. */
const reasons: Record<string, [string, string]> = {
  unknown_reference: [
    'Unknown reference',
    'No eTravel payment has this reference. Ask the gateway who sent it.',
  ],
  partner_mismatch: [
    'Wrong partner',
    'The notice names another partner. Do not act on it before the gateway confirms it.',
  ],
  currency_mismatch: ['Wrong currency', 'The currency is not the one eTravel asked for.'],
  amount_mismatch: ['Wrong amount', 'The amount is not the one eTravel asked for.'],
  bill_mismatch: ['Wrong bill', 'The bill number does not belong to this QR code.'],
  status_unknown: [
    'Unclear status',
    'The gateway sent a status eTravel does not know. Ask what it means.',
  ],
  already_paid: [
    'Already paid',
    'This payment was already settled. The traveller may have paid twice.',
  ],
  late_payment: [
    'Paid too late',
    'The money came after the QR code ended. The trip was not marked paid.',
  ],
  payer_inactive: ['Payer account closed', 'The person who started the payment has no access now.'],
  create_unfinished: [
    'QR code never finished',
    'eTravel never received this QR code, so nobody should have paid it.',
  ],
};
const otherReason: [string, string] = [
  'Trip changed',
  'The trip or its payment changed before this notice was used.',
];
const stuckReason: [string, string] = [
  'Not settled yet',
  'Settling was interrupted. Check it again.',
];
const resultName: Record<NoticeResolution, string> = {
  refund_pending_provider: 'Return the money (outside eTravel)',
  no_money_received: 'No money was received',
  nothing_owed: 'Money is right, nothing to do',
};

export function PaymentNotices({ me }: { me: Me }) {
  const list = useApi<PaymentNoticeList>(me, '/admin/finance/payment-notices');
  const [busy, setBusy] = useState(false),
    [done, setDone] = useState('');
  const status = useRef<HTMLParagraphElement>(null);
  // The row's controls disappear once it is closed, so focus moves to the message.
  useEffect(() => {
    if (done) status.current?.focus();
  }, [done]);
  async function act(x: PaymentNotice, resolution?: NoticeResolution) {
    setBusy(true);
    setDone('');
    list.setError(null);
    try {
      const path = `/admin/finance/payment-notices/${x.id}`;
      if (resolution) await api(path + '/resolve', me, 'POST', { resolution });
      else await api(path + '/recheck', me, 'POST', {});
      setDone(
        (resolution ? t('Notice {ref} closed.') : t('Notice {ref} checked again.')).replace(
          '{ref}',
          x.reference,
        ),
      );
      list.reload();
    } catch (e) {
      list.setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  }
  const items = list.data?.items ?? [];
  const open = items.filter((x) => !x.resolution),
    closed = items.filter((x) => x.resolution);
  return (
    <>
      <section className="panel" aria-labelledby="finance-notices-title">
        <h2 id="finance-notices-title">{t('Notices to review')}</h2>
        <p className="muted">
          {t(
            'The gateway said a payment was made, but it does not match an eTravel payment. Look it up with the gateway, then record the result. Closing a notice never marks a trip paid and moves no money.',
          )}
        </p>
        <ErrorBox error={list.error} clear={() => list.setError(null)} />
        <p role="status" tabIndex={-1} ref={status}>
          {done}
        </p>
        {!list.data ? (
          !list.error && <p>{t('Loading…')}</p>
        ) : open.length ? (
          <NoticeTable
            label={t('Notices to review')}
            items={open}
            action={(x) =>
              me.role !== 'finance' ? (
                <span className="muted">{t('Open')}</span>
              ) : x.stuck ? (
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() => void act(x)}
                >
                  {t('Check again')}
                </button>
              ) : (
                <CloseForm notice={x} busy={busy} close={(r) => void act(x, r)} />
              )
            }
          />
        ) : (
          <p>{t('No payment notices need review.')}</p>
        )}
        {list.data && list.data.open > open.length && (
          <p className="muted">
            {t('Showing {shown} of {total}.')
              .replace('{shown}', String(open.length))
              .replace('{total}', String(list.data.open))}
          </p>
        )}
      </section>
      {closed.length > 0 && (
        <section className="panel" aria-labelledby="finance-notices-closed">
          <h2 id="finance-notices-closed">{t('Closed notices')}</h2>
          <NoticeTable
            label={t('Closed notices')}
            items={closed}
            action={(x) => (
              <>
                {t(resultName[x.resolution!])}
                <small className="muted">
                  {x.resolvedByName} · {when(x.resolvedAt)}
                </small>
              </>
            )}
          />
        </section>
      )}
    </>
  );
}

function CloseForm({
  notice,
  busy,
  close,
}: {
  notice: PaymentNotice;
  busy: boolean;
  close: (resolution: NoticeResolution) => void;
}) {
  const [value, setValue] = useState<NoticeResolution | ''>('');
  return (
    <form
      className="finance-actions"
      onSubmit={(e) => {
        e.preventDefault();
        if (value) close(value);
      }}
    >
      <select
        aria-label={t('Result for {ref}').replace('{ref}', notice.reference)}
        value={value}
        onChange={(e) => setValue(e.target.value as NoticeResolution | '')}
      >
        <option value="">{t('Choose a result')}</option>
        {noticeResolutions.map((r) => (
          <option key={r} value={r}>
            {t(resultName[r])}
          </option>
        ))}
      </select>
      <button className="button secondary" disabled={busy || !value}>
        {t('Close notice')}
      </button>
    </form>
  );
}

function NoticeTable({
  items,
  label,
  action,
}: {
  items: PaymentNotice[];
  label: string;
  action: (x: PaymentNotice) => React.ReactNode;
}) {
  return (
    <div className="table-scroll" role="region" aria-label={label} tabIndex={0}>
      <table role="table" className="finance-table finance-notices">
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">
              {t('Notice received')}
            </th>
            <th role="columnheader" scope="col">
              {t('Reference')}
            </th>
            <th role="columnheader" scope="col">
              {t('Why')}
            </th>
            <th role="columnheader" scope="col" className="finance-amount">
              {t('Amount')}
            </th>
            <th role="columnheader" scope="col">
              {t('Result')}
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {items.map((x) => {
            const [name, hint] = x.stuck ? stuckReason : (reasons[x.reason ?? ''] ?? otherReason);
            return (
              <tr role="row" key={x.id}>
                <td role="cell">
                  {when(x.receivedAt)}
                  {x.deliveries > 1 && (
                    <small className="muted">
                      {t('Sent {n} times').replace('{n}', String(x.deliveries))}
                    </small>
                  )}
                </td>
                <td role="cell">
                  <strong>{x.reference}</strong>
                  <small className="muted">
                    {t('Bill')} {x.billId}
                    {x.payingBank && ` · ${x.payingBank}`}
                  </small>
                  {x.caseReference && (
                    <small>
                      {x.caseReference} · {x.tripPaid ? t('Trip is paid') : t('Trip is not paid')}
                    </small>
                  )}
                </td>
                <td role="cell">
                  <strong>{t(name)}</strong>
                  <small>{t(hint)}</small>
                  {x.reason === 'status_unknown' && <small>{x.paidStatus}</small>}
                </td>
                <td role="cell" className="finance-amount">
                  {money(x.amountMinor, x.currency)}
                  {x.expectedMinor !== null &&
                    (x.expectedMinor !== x.amountMinor || x.expectedCurrency !== x.currency) && (
                      <small className="muted">
                        {t('Asked for')} {money(x.expectedMinor, x.expectedCurrency!)}
                      </small>
                    )}
                </td>
                <td role="cell">{action(x)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
