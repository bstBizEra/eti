import { CreditCard, Building2, FileCheck2 } from 'lucide-react';
import type { ReactNode } from 'react';
import type { CaseDetail } from '../../shared/contracts';
import { Badge } from '../components';
import { t } from '../i18n';
import { ePolicyStatus, insurerStatusCode } from '../../shared/insurerStatus';

type Row = {
  key: string;
  icon: ReactNode;
  name: string;
  status: string;
  text: string;
  next: string;
};

/**
 * The traveller's result screen (ADR-027, Separate Status Rule): payment, insurer and
 * ePolicy are three independent statuses, each with plain wording and the next step.
 * A demonstration payment or insurer result never reads as settled money or issued cover.
 */
export function resultRows(d: CaseDetail): Row[] {
  const payment = d.payments[0];
  const paid = payment?.status === 'SIMULATED_SUCCEEDED';
  const bind = d.bind?.status;
  // Issued under delegated insurer authority (D1, 12 Dec 2026): the insurer reviews after.
  const review = d.bind?.authority === 'delegated_demo' ? (d.bind.review ?? 'PENDING') : null;
  const insurerCode = insurerStatusCode(bind, d.bind?.authority, review);
  const policyCode = ePolicyStatus(bind, d.bind?.authority, review);
  const paymentRow: Row = {
    key: 'payment',
    icon: <CreditCard size={20} aria-hidden="true" />,
    name: t('Payment'),
    status: payment?.status ?? 'NOT_STARTED',
    ...(paid
      ? {
          text: t('Demonstration payment recorded. No money moved.'),
          next: t('Nothing to do. Your demonstration receipt is in step 3.'),
        }
      : payment?.status === 'SIMULATED_FAILED'
        ? {
            text: t('Payment failed. No money moved.'),
            next: t('Create a revision in step 2 to try again.'),
          }
        : {
            text: t('Not paid yet.'),
            next: t('Pay in step 3.'),
          }),
  };
  const insurerRow: Row = {
    key: 'insurer',
    icon: <Building2 size={20} aria-hidden="true" />,
    name: t('Insurer'),
    status: insurerCode ?? (paid ? 'AWAITING_INSURER' : 'NOT_STARTED'),
    ...(review === 'PENDING'
      ? {
          text: t(
            'The demo ePolicy was issued under delegated insurer authority. The insurer has not reviewed it yet.',
          ),
          next: t('Nothing to do. We show the insurer review here.'),
        }
      : review === 'DECLINED'
        ? {
            text: t('The insurer declined after issue (demo). The demo ePolicy is cancelled.'),
            next: t('A refund is under review. We show the outcome here.'),
          }
        : review === 'ACCEPTED'
          ? {
              text: t('The insurer reviewed and confirmed (demo). This is not real cover.'),
              next: t('Nothing to do. Demonstration only: no coverage.'),
            }
          : bind === 'SIMULATED_CONFIRMED'
            ? {
                text: t('The insurer simulator confirmed. This is not a real insurer decision.'),
                next: t('Nothing to do. A real policy needs the selected insurer to confirm.'),
              }
            : bind === 'SIMULATED_DECLINED'
              ? {
                  text: t('The insurer simulator declined.'),
                  next: t('No ePolicy can follow. A refund needs a separate decision.'),
                }
              : bind === 'SIMULATED_UNKNOWN'
                ? {
                    text: t('The insurer has not answered.'),
                    next: t('Wait for an answer. Do not rely on this trip being covered.'),
                  }
                : paid
                  ? {
                      text: t('Waiting for the selected insurer to answer.'),
                      next: t('Nothing to do now. We show the answer here.'),
                    }
                  : {
                      text: t('Starts after payment.'),
                      next: t('Pay first.'),
                    }),
  };
  const ePolicyRow: Row = {
    key: 'epolicy',
    icon: <FileCheck2 size={20} aria-hidden="true" />,
    name: t('ePolicy'),
    status:
      d.status === 'CANCELLED'
        ? 'CANCELLED'
        : policyCode !== 'NOT_ISSUED'
          ? policyCode
          : d.status === 'DEMO_COMPLETE'
            ? 'DEMO_RECORD_ONLY'
            : 'EPOLICY_NOT_ISSUED',
    ...(d.status === 'CANCELLED'
      ? {
          text: t('The demonstration ePolicy was cancelled: the insurer approved your refund.'),
          next: t('Nothing to do. The refund page shows the money status.'),
        }
      : policyCode === 'EPOLICY_ISSUED_DEMO'
        ? {
            text: t('A demonstration ePolicy was issued. It is not an insurance policy: no cover.'),
            next: t('Show the traveller QR in your wallet when asked.'),
          }
        : policyCode === 'EPOLICY_CANCELLED_DEMO'
          ? {
              text: t('The demonstration ePolicy was cancelled after the insurer declined.'),
              next: t('A refund is under review. We show the outcome here.'),
            }
          : d.status === 'DEMO_COMPLETE'
            ? {
                text: t(
                  'A demonstration record exists. No ePolicy is issued and there is no cover.',
                ),
                next: t(
                  'Real issuance needs a confirmed insurer bind and approved eTravel issuing authority.',
                ),
              }
            : {
                text: t('No ePolicy is issued. There is no cover yet.'),
                next:
                  bind === 'SIMULATED_DECLINED'
                    ? t('No ePolicy will be issued for this version.')
                    : t('Comes only after payment and an insurer confirmation.'),
              }),
  };
  return [paymentRow, insurerRow, ePolicyRow];
}

export function ResultStatus({ detail }: { detail: CaseDetail }) {
  return (
    <section className="result-status" aria-labelledby="result-status-title">
      <h3 id="result-status-title">{t('Your purchase, part by part')}</h3>
      <p className="muted">
        {t('Payment, insurer and ePolicy each have their own status. One does not imply another.')}
      </p>
      <ul>
        {resultRows(detail).map((row) => (
          <li key={row.key} className="result-row" data-part={row.key}>
            <span className="result-icon">{row.icon}</span>
            <div>
              <h4>{row.name}</h4>
              <Badge value={row.status} />
              <p>{row.text}</p>
              <p className="result-next">
                <strong>{t('Next:')}</strong> {row.next}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
