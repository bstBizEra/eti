import { Compass, LogOut, MapPinned } from 'lucide-react';
import type { ApiError, Me } from './lib';
import type { Portal } from './portals';
import { Brand, ErrorBox } from './components';
import { t } from './i18n';
import { placeEn } from '../shared/placeNames';

const scopeLabel: Record<Me['jurisdictions'][number]['scope'], string> = {
  national: 'National',
  province: 'Province',
  district: 'District',
  checkpoint: 'Checkpoint',
};

/** Signed-in screen for a role whose portal ships in a later phase. Makes no case requests. */
export function PlannedPortal({
  me,
  portal,
  busy,
  error,
  clearError,
  onSignOut,
}: {
  me: Me;
  portal: Portal;
  busy: boolean;
  error: ApiError | null;
  clearError: () => void;
  onSignOut: () => void;
}) {
  return (
    <div className="welcome">
      <div className="welcome-top">
        <Brand />
        <span className="eyebrow">{t(portal.name)}</span>
      </div>
      <main className="welcome-grid single" id="main-content" tabIndex={-1}>
        <section className="sign-in-card">
          <span className="small-icon">
            <Compass />
          </span>
          <h1>{t('This workspace is not open yet')}</h1>
          <p>
            {t(
              'Your account belongs to a portal that opens in a later phase. It cannot show cases, payments or approvals yet.',
            )}
          </p>
          <p className="fineprint">
            {t(portal.name)} · {portal.phase}
          </p>
          <ErrorBox error={error} clear={clearError} />
          <h2>{t('Your assigned area')}</h2>
          {me.jurisdictions.length ? (
            <ul className="jurisdiction-list">
              {me.jurisdictions.map((j) => (
                <li key={`${j.scope}:${j.code}`}>
                  <MapPinned size={16} aria-hidden="true" /> {t(scopeLabel[j.scope])}:{' '}
                  {j.scope === 'province' || j.scope === 'district'
                    ? placeEn(j.scope, j.code, j.label)
                    : j.label}
                </li>
              ))}
            </ul>
          ) : (
            <p>{t('No area is assigned to this account.')}</p>
          )}
          <button className="button secondary" onClick={onSignOut} disabled={busy}>
            <LogOut size={18} /> {t('Sign out')}
          </button>
        </section>
      </main>
    </div>
  );
}
