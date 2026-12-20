// Settings section "Social sign-in providers" (secrets are write-only). Split from SettingsScreen.tsx (audit B5); see ADR-060.
import { useEffect, useId, useState } from 'react';
import { api } from '../../lib';
import { t } from '../../i18n';
import {
  secretValueSchema,
  signinProviderConsoles,
  signinProviderIds,
  signinProviderNames,
  type SettingVersion,
  type SigninProviderId,
  type SigninProviders,
} from '../../../shared/settings';
import { defaultDialCode, dialCodes } from '../../../shared/phone';
import { FieldsProps, when } from './common';

const secretOf = (version: SettingVersion, p: SigninProviderId) =>
  version.secrets.find((s) => s.name === `${p}.client_secret`);

/**
 * Whether new travellers can register right now (the `traveller.signin` default the sign-in
 * page reads), so the state shows even before any providers version is approved (retest R2).
 */
export function SignupNow() {
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    api<{ otp: boolean }>('/auth/methods', null, 'GET', undefined, abort.signal)
      .then((methods) => setOpen(methods.otp === true))
      .catch(() => {});
    return () => abort.abort();
  }, []);
  if (open === null) return null;
  return (
    <p>
      {t('Traveller sign-up now')}: <strong>{open ? t('Open') : t('Closed')}</strong>
    </p>
  );
}

export function ProvidersView({ version }: { version: SettingVersion }) {
  const body = version.body as SigninProviders;
  return (
    <>
      <p>
        {t('Traveller sign-up')}:{' '}
        <strong>{body.travellerSignup === true ? t('Open') : t('Closed')}</strong>
      </p>
      <p>
        {t('Code sent first by')}:{' '}
        <strong>{body.otpDefaultChannel === 'sms' ? t('Phone (SMS)') : t('Email')}</strong> ·{' '}
        {t('Phone country code')}: <strong>{body.phoneCountryCode ?? defaultDialCode}</strong>
      </p>
      <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Sign-in providers')}>
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">{t('Provider')}</th>
              <th scope="col">{t('Client ID')}</th>
              <th scope="col">{t('Client secret')}</th>
            </tr>
          </thead>
          <tbody>
            {signinProviderIds.map((p) => {
              const secret = secretOf(version, p);
              return (
                <tr key={p}>
                  <th scope="row">{signinProviderNames[p]}</th>
                  <td className="settings-mono">
                    {body.providers[p].clientId ?? <span className="muted">{t('Not set')}</span>}
                    {p === 'microsoft' && (
                      <div className="muted">
                        {t('Audience')}: {body.providers.microsoft.audience}
                      </div>
                    )}
                  </td>
                  <td>
                    {secret ? (
                      <span className="badge success">
                        <span />
                        {t('Set')} {when(secret.setAt)} · {secret.setByName}
                      </span>
                    ) : (
                      <span className="muted">{t('Not set')}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function ProvidersFields({
  version,
  body: raw,
  setBody,
  issues,
  secrets,
  setSecrets,
}: FieldsProps) {
  const body = raw as SigninProviders;
  const id = useId();
  const setProvider = (p: SigninProviderId, patch: Record<string, string>) =>
    setBody({
      ...body,
      providers: { ...body.providers, [p]: { ...body.providers[p], ...patch } },
    } as SigninProviders);
  return (
    <>
      <fieldset className="settings-provider">
        <legend>{t('Traveller sign-up')}</legend>
        <label className="check-label">
          <input
            type="checkbox"
            checked={body.travellerSignup === true}
            onChange={(e) =>
              setBody({ ...body, travellerSignup: e.target.checked } as SigninProviders)
            }
          />
          {t('New travellers can create an account with an email code')}
        </label>
        <p className="fineprint">
          {t(
            'Takes effect when a second administrator approves this version. Codes are sent by the email service configured for this environment.',
          )}
        </p>
      </fieldset>
      <fieldset className="settings-provider">
        <legend>{t('One-time-code sign-in')}</legend>
        <label className="field">
          <span>{t('Code sent first by')}</span>
          <select
            value={body.otpDefaultChannel ?? 'email'}
            onChange={(e) =>
              setBody({
                ...body,
                otpDefaultChannel: e.target.value as 'email' | 'sms',
              } as SigninProviders)
            }
          >
            <option value="email">{t('Email')}</option>
            <option value="sms">{t('Phone (SMS)')}</option>
          </select>
        </label>
        <label className="field">
          <span>{t('Phone country code')}</span>
          <select
            value={body.phoneCountryCode ?? defaultDialCode}
            aria-invalid={issues.has('phoneCountryCode') || undefined}
            onChange={(e) =>
              setBody({ ...body, phoneCountryCode: e.target.value } as SigninProviders)
            }
          >
            {dialCodes.map((d) => (
              <option key={d.code} value={d.code}>
                {d.code} {t(d.country)}
              </option>
            ))}
          </select>
          {issues.get('phoneCountryCode') && (
            <small className="field-error">{t(issues.get('phoneCountryCode')!)}</small>
          )}
        </label>
        <p className="fineprint">
          {t(
            'The sign-in screen selects this channel first and puts this code before a phone number, so a number typed as 020 5555 1234 is sent to +856 20 5555 1234. Travellers can still change both.',
          )}
        </p>
      </fieldset>
      {signinProviderIds.map((p) => {
        const name = `${p}.client_secret`;
        const stored = secretOf(version, p);
        const typed = secrets[name];
        const issue = issues.get(`providers.${p}.clientId`);
        const secretIssue =
          typeof typed === 'string' && !secretValueSchema.safeParse(typed).success
            ? 'A secret has 8 to 512 characters and no spaces.'
            : null;
        return (
          <fieldset className="settings-provider" key={p}>
            <legend>{signinProviderNames[p]}</legend>
            <p className="fineprint">{t(signinProviderConsoles[p])}</p>
            <label className="field">
              <span>
                {signinProviderNames[p]} · {t('Client ID')}
              </span>
              <input
                className="settings-mono"
                autoComplete="off"
                spellCheck={false}
                value={body.providers[p].clientId ?? ''}
                aria-invalid={!!issue || undefined}
                aria-describedby={issue ? `${id}-${p}-id` : undefined}
                onChange={(e) => setProvider(p, { clientId: e.target.value })}
              />
              {issue && (
                <small id={`${id}-${p}-id`} className="field-error">
                  {t(issue)}
                </small>
              )}
            </label>
            {p === 'microsoft' && (
              <label className="field">
                <span>{t('Who can sign in with Microsoft')}</span>
                <select
                  value={body.providers.microsoft.audience}
                  onChange={(e) => setProvider('microsoft', { audience: e.target.value })}
                >
                  <option value="consumers">{t('Personal accounts (Hotmail, Outlook.com)')}</option>
                  <option value="common">{t('Personal and work or school accounts')}</option>
                  <option value="organizations">{t('Work or school accounts only')}</option>
                </select>
              </label>
            )}
            <label className="field">
              <span>
                {signinProviderNames[p]} · {t('Client secret')}
              </span>
              <input
                type="password"
                className="settings-mono"
                autoComplete="new-password"
                spellCheck={false}
                value={typeof typed === 'string' ? typed : ''}
                placeholder={
                  typed === null
                    ? t('Will be removed when you save')
                    : stored
                      ? t('Set · leave empty to keep it')
                      : t('Not set')
                }
                aria-invalid={!!secretIssue || undefined}
                aria-describedby={secretIssue ? `${id}-${p}-secret` : undefined}
                onChange={(e) => {
                  const next = { ...secrets };
                  if (e.target.value === '') delete next[name];
                  else next[name] = e.target.value;
                  setSecrets(next);
                }}
              />
              {secretIssue && (
                <small id={`${id}-${p}-secret`} className="field-error">
                  {t(secretIssue)}
                </small>
              )}
            </label>
            {stored && typed === undefined && (
              <button
                type="button"
                className="button secondary"
                onClick={() => setSecrets({ ...secrets, [name]: null })}
              >
                {t('Remove the stored secret')}
              </button>
            )}
          </fieldset>
        );
      })}
    </>
  );
}
