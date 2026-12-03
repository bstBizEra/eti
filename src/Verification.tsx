import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { api, ApiError, type Me } from './lib';
import { Badge, PageHeading } from './components';

import { t } from './i18n';
type Result = {
  insurance: { status: string; source: string; lastCheckedAt: string };
  teletour: { status: string; source: string; lastCheckedAt: string };
  noCoverage: boolean;
  noPermit: boolean;
};

export function Verification({ token, me }: { token: string; me: Me }) {
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    setResult(null);
    setError('');
    api<Result>('/verification/check', me, 'POST', { token }, abort.signal)
      .then(setResult)
      .catch((cause) => {
        if (!abort.signal.aborted)
          setError(cause instanceof ApiError ? cause.message : 'Verification could not be loaded.');
      });
    return () => abort.abort();
  }, [token, me]);
  return (
    <>
      <a className="back-link" href="#applications">
        {t('Back to applications')}
      </a>
      <PageHeading
        eyebrow={t('LOCAL DEMONSTRATION')}
        title={t('Traveller verification')}
        subtitle={t('Two independent statuses for one traveller QR')}
      />
      {error && (
        <div className="panel" role="alert">
          {error}
        </div>
      )}
      {!result && !error && (
        <div className="panel" role="status">
          {t('Checking this reference…')}
        </div>
      )}
      {result && (
        <>
          <div className="notice" role="status">
            <ShieldCheck size={20} />
            <strong>{t('No real coverage or permit')}</strong>
            <span>
              {t('This local demonstration cannot verify an insurer policy or government permit.')}
            </span>
          </div>
          <div className="verification-grid">
            {(['insurance', 'teletour'] as const).map((key) => (
              <section className="panel" key={key}>
                <span className="eyebrow">
                  {key === 'insurance' ? t('INSURANCE') : t('TELETOUR CONTRACT')}
                </span>
                <h2>{key === 'insurance' ? t('Insurance status') : t('TeleTour status')}</h2>
                <Badge value={result[key].status} />
                <p>{result[key].source}</p>
                <p className="muted">
                  {t('Checked')} {new Date(result[key].lastCheckedAt).toLocaleString()}
                </p>
              </section>
            ))}
          </div>
        </>
      )}
    </>
  );
}
