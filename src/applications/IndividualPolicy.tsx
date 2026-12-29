import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { FileDown } from 'lucide-react';
import type { CaseDetail } from '../../shared/contracts';
import { individualReceipt, type GroupCertificate } from '../../shared/groupCheckout';
import { QrReference } from '../components';
import { t } from '../i18n';

/**
 * Verification QR and ePolicy PDF of a finished individual trip, one card per traveller. The
 * QR is the same handle the wallet shows; the PDF is the watermarked demonstration schedule.
 */
export function IndividualPolicy({ detail }: { detail: CaseDetail }) {
  const receipt = individualReceipt(detail);
  if (!receipt?.certificates.length) return null;
  return (
    <div className="verification-grid">
      {receipt.certificates.map((cert) => (
        <PolicyCard key={cert.token} cert={cert} caseId={detail.id} />
      ))}
    </div>
  );
}

function PolicyCard({ cert, caseId }: { cert: GroupCertificate; caseId: string }) {
  const [image, setImage] = useState('');
  const href = `${location.origin}/#verify/${cert.token}`;
  useEffect(() => {
    let active = true;
    void QRCode.toDataURL(href, { width: 208, margin: 2 }).then((url) => active && setImage(url));
    return () => {
      active = false;
    };
  }, [href]);
  return (
    <div className="verification-card">
      <strong>{cert.name}</strong>
      {image && (
        <img
          src={image}
          width={208}
          height={208}
          alt={`${t('Verification QR for')} ${cert.name}`}
        />
      )}
      <QrReference token={cert.token} />
      <span className="fineprint">{t('Demonstration QR · not proof of insurance')}</span>
      <a href={`#verify/${cert.token}`}>{t('Open verification')}</a>
      <a className="button primary" href={`#epolicy/${caseId}/${cert.index}`}>
        <FileDown size={17} aria-hidden="true" /> {t('ePolicy PDF')}
      </a>
    </div>
  );
}
