import { useEffect, useState } from 'react';
import type { Profile } from '../shared/contracts';
import { api, type ActionProps } from './lib';
import { Field, PageHeading, CountrySelect } from './components';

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
    <Field label={label}>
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
        eyebrow="YOUR WORKSPACE"
        title="Settings"
        subtitle="Keep contact details current. Declarations are not verified documents."
      />
      <div className="panel profile-form">
        {!profile ? (
          loadError ? (
            <div role="alert">
              <p>Profile could not load. Try again.</p>
              <button className="button secondary" onClick={() => setRetry((n) => n + 1)}>
                Retry
              </button>
            </div>
          ) : (
            <p role="status">Loading profile…</p>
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
            <h2>Profile details</h2>
            <p>Version {profile.version || 'not saved'} · Changes are saved as a new version.</p>
            {company ? (
              <>
                {field('legalName', 'Legal company name')}
                {field('registrationReference', 'Registration reference')}
              </>
            ) : (
              <>
                {field('displayName', 'Preferred name')}
                <Field label="Nationality">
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
              Save profile
            </button>
          </form>
        )}
      </div>
    </>
  );
}
