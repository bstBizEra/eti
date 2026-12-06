import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Clock } from 'lucide-react';
import { money } from '../lib';
import { t } from '../i18n';
import { countdown, secondsLeft } from './paymentState';

/**
 * A clearly marked sample LaoQR for the agency payment step (UX test finding 6), so a
 * usability test sees the real payment moment: the code, the amount to scan and the time
 * left. The payload says NOT-PAYABLE; no bank app can pay it and it starts no payment.
 */
export function DemoLaoQr({
  paymentId,
  amountMinor,
  currency,
  expiresAt,
}: {
  paymentId: string;
  amountMinor: number;
  currency: string;
  expiresAt: string;
}) {
  const payload = [
    'ETRAVEL-DEMO',
    'v0',
    `ref=${paymentId.slice(0, 8).toUpperCase()}`,
    `amt=${amountMinor}`,
    `ccy=${currency}`,
    `exp=${expiresAt}`,
    'NOT-PAYABLE',
  ].join('|');
  const [image, setImage] = useState('');
  useEffect(() => {
    let live = true;
    void QRCode.toDataURL(payload, { width: 200, margin: 2 }).then((url) => live && setImage(url));
    return () => {
      live = false;
    };
  }, [payload]);
  const left = useSecondsLeft(expiresAt);
  return (
    <figure className="demo-laoqr">
      {image ? (
        <img
          src={image}
          width={200}
          height={200}
          alt={t('Demonstration LaoQR code. It cannot be paid.')}
        />
      ) : (
        <span className="demo-laoqr-placeholder" aria-hidden="true" />
      )}
      <figcaption>
        <strong className="demo-laoqr-amount">{money(amountMinor, currency)}</strong>
        <ExpiresIn seconds={left} />
        <span>{t('Demonstration QR · not payable')}</span>
      </figcaption>
    </figure>
  );
}

/** Seconds until `expiresAt`, ticking once a second while time is left. */
export function useSecondsLeft(expiresAt: string) {
  const [now, setNow] = useState(() => Date.now());
  const left = secondsLeft(expiresAt, now, 0);
  useEffect(() => {
    if (left <= 0) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [left <= 0]);
  return left;
}

/** "Expires in 4:59", or "Expired" once the time is up. The timer is not announced each second. */
export function ExpiresIn({ seconds }: { seconds: number }) {
  return (
    <span className="pay-expiry">
      <Clock size={16} aria-hidden="true" />
      {seconds > 0 ? (
        <>
          {t('Expires in')}{' '}
          <span role="timer" aria-live="off">
            {countdown(seconds)}
          </span>
        </>
      ) : (
        t('Expired')
      )}
    </span>
  );
}

/** A live "Expires in m:ss" for any server expiry time (quotes, payments). */
export function Countdown({ expiresAt }: { expiresAt: string }) {
  return <ExpiresIn seconds={useSecondsLeft(expiresAt)} />;
}
