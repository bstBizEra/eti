import { lazy, Suspense, useEffect, useState } from 'react';
import type { Profile } from '../shared/contracts';
import { api, type ActionProps } from './lib';
import { Field, PageHeading, CountrySelect } from './components';

import { t } from './i18n';
import { isEnabled } from './flags';
import { PassportScan } from './PassportScan';
// Linked sign-in methods (ADR-055): travellers only, own chunk.
const SignInMethods = lazy(() => import('./SignInMethods'));
export function ProfileEditor({ me, busy, act }: ActionProps) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [values, setValues] = useState({
    displayName: '',
    legalName: '',
    contactEmail: '',
    contactPhone: '',
    nationality: '',
    registrationReference: '',
  });
  useEffect(() => {
    const abort = new AbortController();
    setLoadError(false);
    api<Profile>('/profile', me, 'GET', undefined, abort.signal)
      .then((data) => {
        setProfile(data);
        setValues((current) => ({ ...current, ...data.details }));
      })
      .catch(() => {
        if (!abort.signal.aborted) setLoadError(true);
      });
    return () => abort.abort();
  }, [me, retry]);
  const company = profile?.kind === 'company';
  const field = (name: keyof typeof values, label: string, type = 'text') => (
    <Field label={t(label)}>
      <input
        type={type}
        maxLength={
          name === 'contactEmail'
            ? 254
            : name === 'contactPhone'
              ? 40
              : name === 'registrationReference'
                ? 80
                : 160
        }
        required={name === 'displayName' || name === 'legalName'}
        value={values[name]}
        onChange={(event) => setValues({ ...values, [name]: event.target.value })}
      />
    </Field>
  );
  return (
    <>
      <PageHeading
        eyebrow={t('YOUR WORKSPACE')}
        title={t('Settings')}
        subtitle={t('Keep contact details current. Declarations are not verified documents.')}
      />
      <div className="panel profile-form">
        {!profile ? (
          loadError ? (
            <div role="alert">
              <p>{t('Profile could not load. Try again.')}</p>
              <button className="button secondary" onClick={() => setRetry((n) => n + 1)}>
                {t('Retry')}
              </button>
            </div>
          ) : (
            <p role="status">{t('Loading profile…')}</p>
          )
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void act(async () => {
                const details = company
                  ? {
                      legalName: values.legalName,
                      contactEmail: values.contactEmail,
                      contactPhone: values.contactPhone,
                      registrationReference: values.registrationReference,
                    }
                  : {
                      displayName: values.displayName,
                      contactEmail: values.contactEmail,
                      contactPhone: values.contactPhone,
                      nationality: values.nationality,
                    };
                setProfile(
                  await api<Profile>('/profile', me, 'PUT', {
                    expectedVersion: profile.version,
                    details,
                  }),
                );
              }, false);
            }}
          >
            <h2>{t('Profile details')}</h2>
            <p>
              {t('Version')} {profile.version || t('not saved')}{' '}
              {t('· Changes are saved as a new version.')}
            </p>
            {company ? (
              <>
                {field('legalName', 'Legal company name')}
                {field('registrationReference', 'Registration reference')}
              </>
            ) : (
              <>
                {isEnabled(me, 'traveller.signin') && (
                  // ADR-025: fills name and nationality only; the profile keeps no passport data.
                  <PassportScan
                    fields={['name', 'nationality']}
                    onApply={(fill) =>
                      setValues((current) => ({
                        ...current,
                        displayName: fill.name ?? current.displayName,
                        nationality: fill.nationality ?? current.nationality,
                      }))
                    }
                  />
                )}
                {field('displayName', 'Preferred name')}
                <Field label={t('Nationality')}>
                  <CountrySelect
                    value={values.nationality.toUpperCase()}
                    onChange={(code) => setValues({ ...values, nationality: code })}
                  />
                </Field>
              </>
            )}
            {field('contactEmail', 'Contact email', 'email')}
            {field('contactPhone', 'Contact phone', 'tel')}
            <button className="button primary" disabled={busy}>
              {t('Save profile')}
            </button>
          </form>
        )}
      </div>
      {me.role === 'customer' && me.signInMethods && (
        <Suspense fallback={null}>
          <SignInMethods me={me} />
        </Suspense>
      )}
    </>
  );
}
