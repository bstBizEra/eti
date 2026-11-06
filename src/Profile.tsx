import { useEffect, useState } from 'react';
import type { Profile } from '../shared/contracts';
import { api, type ActionProps } from './lib';
import { Field, PageHeading } from './components';

export function ProfileEditor({ me, busy, act }: ActionProps) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [kyc, setKyc] = useState<{ version: number; status: string } | null>(null);
  const [values, setValues] = useState({
    displayName: '',
    legalName: '',
    contactEmail: '',
    contactPhone: '',
    nationality: '',
    registrationReference: '',
    fullNameLao: '',
    fullNameEnglish: '',
    travelAgentName: '',
    address: '',
    location: '',
    licenceNumber: '',
    licenceEndDate: '',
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
    api<{ version: number; status: string }>('/kyc', me, 'GET', undefined, abort.signal)
      .then(setKyc)
      .catch(() => {
        if (!abort.signal.aborted) setKyc(null);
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
              : name === 'registrationReference' || name === 'licenceNumber'
                ? 80
                : name === 'address'
                  ? 500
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
                      travelAgentName: values.travelAgentName,
                      address: values.address,
                      location: values.location,
                      licenceNumber: values.licenceNumber,
                      licenceEndDate: values.licenceEndDate,
                    }
                  : {
                      displayName: values.displayName,
                      contactEmail: values.contactEmail,
                      contactPhone: values.contactPhone,
                      nationality: values.nationality,
                      fullNameLao: values.fullNameLao,
                      fullNameEnglish: values.fullNameEnglish,
                      address: values.address,
                      location: values.location,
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
            {kyc && (
              <div className="notice">
                <strong>
                  KYC exercise · {kyc.status === 'DEMO_COMPLETE' ? 'complete' : 'pending'}
                </strong>
                <span>Synthetic status only. No identity documents are checked.</span>
                {kyc.status !== 'DEMO_COMPLETE' && (
                  <button
                    type="button"
                    className="button secondary"
                    disabled={busy}
                    onClick={() =>
                      void act(
                        async () =>
                          setKyc(await api('/kyc', me, 'POST', { expectedVersion: kyc.version })),
                        false,
                      )
                    }
                  >
                    Complete synthetic KYC
                  </button>
                )}
              </div>
            )}
            {company ? (
              <>
                {field('legalName', 'Legal company name')}
                {field('registrationReference', 'Registration reference')}
                {field('travelAgentName', 'Travel agent name')}
                {field('licenceNumber', 'Licence number')}
                {field('licenceEndDate', 'Licence end date', 'date')}
              </>
            ) : (
              <>
                {field('displayName', 'Preferred name')}
                {field('nationality', 'Nationality (two letters)')}
                {field('fullNameLao', 'Full name in Lao')}
                {field('fullNameEnglish', 'Full name in English')}
              </>
            )}
            {field('address', 'Address')}
            {field('location', 'Location')}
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
