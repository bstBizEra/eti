// Settings section "Banks, countries and claim reasons". Split from SettingsScreen.tsx (audit B5); see ADR-060.
import { useId, useState } from 'react';
import { Plus } from 'lucide-react';
import { t } from '../../i18n';
import { type ReferenceListItem, type ReferenceListsSetting } from '../../../shared/settings';
import { countryName } from '../../countries';
import { FieldsProps } from './common';

const referenceListNames = {
  payoutBanks: 'Payout banks',
  declineReasons: 'Reasons to decline a claim',
  partialReasons: 'Reasons to approve a claim in part',
} as const;

type ReferenceListKey = keyof typeof referenceListNames;

export function ReferenceListsView({ value }: { value: ReferenceListsSetting }) {
  return (
    <>
      <h3>{t('Nationalities listed first')}</h3>
      <p>{value.topNationalities.map((c) => `${countryName(c)} (${c})`).join(', ')}</p>
      {(Object.keys(referenceListNames) as ReferenceListKey[]).map((key) => (
        <div key={key}>
          <h3>{t(referenceListNames[key])}</h3>
          {value[key].length ? (
            <ul className="settings-list">
              {value[key].map((item) => (
                <li key={item.id}>
                  {item.name.en}{' '}
                  {item.name.lo && (
                    <span className="muted" lang="lo">
                      · {item.name.lo}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{t('None: the insurer writes the reason.')}</p>
          )}
        </div>
      ))}
    </>
  );
}

export function ReferenceListsFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as ReferenceListsSetting;
  const id = useId();
  const [codes, setCodes] = useState(body.topNationalities.join(', '));
  const err = (path: string) =>
    issues.get(path) ? (
      <small id={`${id}-${path}`} className="field-error">
        {t(issues.get(path)!)}
      </small>
    ) : null;
  const aria = (path: string) => ({
    'aria-invalid': issues.has(path) || undefined,
    'aria-describedby': issues.has(path) ? `${id}-${path}` : undefined,
  });
  const setList = (key: ReferenceListKey, items: ReferenceListItem[]) =>
    setBody({ ...body, [key]: items });
  return (
    <>
      <label className="field">
        <span>{t('Nationalities listed first (two-letter codes, in order)')}</span>
        <input
          className="settings-mono"
          value={codes}
          {...aria('topNationalities')}
          onChange={(e) => {
            setCodes(e.target.value);
            setBody({
              ...body,
              topNationalities: e.target.value
                .toUpperCase()
                .split(/[\s,]+/)
                .filter(Boolean),
            });
          }}
        />
        <small className="muted">
          {body.topNationalities.map((c) => countryName(c)).join(', ')}
        </small>
        {err('topNationalities')}
        {err(
          body.topNationalities
            .map((_, i) => `topNationalities.${i}`)
            .find((path) => issues.has(path)) ?? 'topNationalities.none',
        )}
      </label>
      {(Object.keys(referenceListNames) as ReferenceListKey[]).map((key) => (
        <fieldset className="settings-provider" key={key}>
          <legend>{t(referenceListNames[key])}</legend>
          {err(key)}
          {body[key].map((item, i) => {
            const update = (patch: Partial<ReferenceListItem>) =>
              setList(
                key,
                body[key].map((x, k) => (k === i ? { ...x, ...patch } : x)),
              );
            const label = `${t(referenceListNames[key])} ${i + 1}`;
            return (
              <div className="settings-list-row" key={i}>
                <label className="field">
                  <span>
                    {label} · {t('Code')}
                  </span>
                  <input
                    className="settings-mono"
                    value={item.id}
                    {...aria(`${key}.${i}.id`)}
                    onChange={(e) => update({ id: e.target.value })}
                  />
                  {err(`${key}.${i}.id`)}
                </label>
                <label className="field">
                  <span>
                    {label} · {t('English')}
                  </span>
                  <input
                    value={item.name.en}
                    {...aria(`${key}.${i}.name.en`)}
                    onChange={(e) => update({ name: { ...item.name, en: e.target.value } })}
                  />
                  {err(`${key}.${i}.name.en`)}
                </label>
                <label className="field">
                  <span>
                    {label} · {t('Lao')}
                  </span>
                  <input
                    lang="lo"
                    value={item.name.lo ?? ''}
                    onChange={(e) => update({ name: { ...item.name, lo: e.target.value } })}
                  />
                </label>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() =>
                    setList(
                      key,
                      body[key].filter((_, k) => k !== i),
                    )
                  }
                >
                  {t('Remove')} <span className="visually-hidden">{label}</span>
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="button secondary"
            onClick={() =>
              setList(key, [
                ...body[key],
                { id: `item-${body[key].length + 1}`, name: { en: '', lo: '' } },
              ])
            }
          >
            <Plus size={16} /> {t('Add')}
          </button>
        </fieldset>
      ))}
    </>
  );
}
