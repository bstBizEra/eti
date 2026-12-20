// Settings section "Contacts and hotline". Split from SettingsScreen.tsx (audit B5); see ADR-060.
import { useId, type ReactNode } from 'react';
import { t } from '../../i18n';
import { type Contacts } from '../../../shared/settings';
import { FieldsProps, fieldLabels } from './common';

export function ContactsView({ value }: { value: Contacts }) {
  const rows: [string, ReactNode][] = [
    ['supportHotline', value.supportHotline],
    [
      'hotlineHours',
      [value.hotlineHours.en, value.hotlineHours.lo].filter(Boolean).join(' / ') || null,
    ],
    ['supportEmail', value.supportEmail],
    ['messagingNumber', value.messagingNumber],
    ['website', value.website],
    [
      'officeAddress',
      [value.officeAddress.en, value.officeAddress.lo].filter(Boolean).join(' / ') || null,
    ],
    ['complaintsEmail', value.complaintsEmail],
    ['dataProtectionOwner', value.dataProtectionOwner],
    ['dataProtectionEmail', value.dataProtectionEmail],
  ];
  return (
    <dl className="admin-facts settings-facts">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{t(fieldLabels[k])}</dt>
          <dd>{v ?? <span className="muted">{t('Not set')}</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ContactsFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as Contacts;
  const id = useId();
  const set = (key: keyof Contacts, value: string) => setBody({ ...body, [key]: value });
  const setPair = (key: 'hotlineHours' | 'officeAddress', lang: 'en' | 'lo', value: string) =>
    setBody({ ...body, [key]: { ...body[key], [lang]: value } });
  const text = (key: keyof Contacts, type = 'text', hint?: string) => (
    <label className="field">
      <span>{t(fieldLabels[key])}</span>
      <input
        type={type}
        value={(body[key] as string | null) ?? ''}
        aria-invalid={issues.has(key) || undefined}
        aria-describedby={issues.has(key) ? `${id}-${key}` : undefined}
        onChange={(e) => set(key, e.target.value)}
      />
      {hint && <small className="muted">{t(hint)}</small>}
      {issues.has(key) && (
        <small id={`${id}-${key}`} className="field-error">
          {t(issues.get(key)!)}
        </small>
      )}
    </label>
  );
  const pair = (key: 'hotlineHours' | 'officeAddress', multiline = false) => (
    <fieldset className="settings-pair">
      <legend>{t(fieldLabels[key])}</legend>
      {(['en', 'lo'] as const).map((lang) => (
        <label className="field" key={lang}>
          <span>{lang === 'en' ? t('English') : t('Lao')}</span>
          {multiline ? (
            <textarea
              rows={2}
              lang={lang}
              value={body[key][lang] ?? ''}
              onChange={(e) => setPair(key, lang, e.target.value)}
            />
          ) : (
            <input
              lang={lang}
              value={body[key][lang] ?? ''}
              onChange={(e) => setPair(key, lang, e.target.value)}
            />
          )}
        </label>
      ))}
    </fieldset>
  );
  return (
    <>
      {text('supportHotline', 'tel', 'Printed on the ePolicy, for example +856 21 000 000.')}
      {pair('hotlineHours')}
      {text('supportEmail', 'email')}
      {text('messagingNumber', 'tel')}
      {text('website', 'url', 'Start with https://')}
      {pair('officeAddress', true)}
      {text('complaintsEmail', 'email')}
      {text('dataProtectionOwner', 'text', 'A role such as Data protection officer, not a person.')}
      {text('dataProtectionEmail', 'email')}
    </>
  );
}
