// Settings section "Emergency numbers". Split from SettingsScreen.tsx (audit B5); see ADR-060.
import { useId } from 'react';
import { Plus } from 'lucide-react';
import { t } from '../../i18n';
import { emergencyIds, type EmergencyNumbersSetting } from '../../../shared/settings';
import { FieldsProps } from './common';

const emergencyNames: Record<(typeof emergencyIds)[number], string> = {
  police: 'Police',
  fire: 'Fire',
  ambulance: 'Ambulance',
  tourist_police: 'Tourist police',
};

export function EmergencyView({ value }: { value: EmergencyNumbersSetting }) {
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Emergency numbers')}>
      <table className="admin-table">
        <thead>
          <tr>
            <th scope="col">{t('Service')}</th>
            <th scope="col">{t('Number')}</th>
            <th scope="col">{t('Status')}</th>
          </tr>
        </thead>
        <tbody>
          {value.numbers.map((n) => (
            <tr key={n.id}>
              <th scope="row">
                {n.label.en}{' '}
                <span className="muted" lang="lo">
                  · {n.label.lo}
                </span>
              </th>
              <td className="settings-mono">{n.number}</td>
              <td>
                {n.status === 'confirmed' ? t('Confirmed') : t('Pending Ministry confirmation')}
                <div className="muted">{n.source}</div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EmergencyFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as EmergencyNumbersSetting;
  const id = useId();
  type Entry = EmergencyNumbersSetting['numbers'][number];
  const update = (i: number, patch: Partial<Entry>) =>
    setBody({ numbers: body.numbers.map((n, k) => (k === i ? { ...n, ...patch } : n)) });
  const missing = emergencyIds.filter((x) => !body.numbers.some((n) => n.id === x));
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
  return (
    <>
      {body.numbers.map((n, i) => (
        <fieldset className="settings-provider" key={n.id}>
          <legend>{t(emergencyNames[n.id])}</legend>
          <label className="field">
            <span>
              {t(emergencyNames[n.id])} · {t('Number to dial')}
            </span>
            <input
              inputMode="numeric"
              className="settings-mono"
              value={n.number}
              {...aria(`numbers.${i}.number`)}
              onChange={(e) => update(i, { number: e.target.value })}
            />
            {err(`numbers.${i}.number`)}
          </label>
          <label className="field">
            <span>{t('Label (English)')}</span>
            <input
              value={n.label.en}
              onChange={(e) => update(i, { label: { ...n.label, en: e.target.value } })}
            />
          </label>
          <label className="field">
            <span>{t('Label (Lao)')}</span>
            <input
              lang="lo"
              value={n.label.lo}
              onChange={(e) => update(i, { label: { ...n.label, lo: e.target.value } })}
            />
          </label>
          <label className="field">
            <span>
              {t(emergencyNames[n.id])} · {t('Confirmation')}
            </span>
            <select
              value={n.status}
              onChange={(e) => update(i, { status: e.target.value as Entry['status'] })}
            >
              <option value="unconfirmed">{t('Pending Ministry confirmation')}</option>
              <option value="confirmed">{t('Confirmed by the Ministry')}</option>
            </select>
          </label>
          <label className="field">
            <span>
              {t(emergencyNames[n.id])} · {t('Source')}
            </span>
            <input
              value={n.source}
              {...aria(`numbers.${i}.source`)}
              onChange={(e) => update(i, { source: e.target.value })}
            />
            {err(`numbers.${i}.source`)}
          </label>
          {n.id === 'tourist_police' && (
            <button
              type="button"
              className="button secondary"
              onClick={() => setBody({ numbers: body.numbers.filter((x) => x.id !== n.id) })}
            >
              {t('Remove tourist police')}
            </button>
          )}
        </fieldset>
      ))}
      {missing.includes('tourist_police') && (
        <button
          type="button"
          className="button secondary"
          onClick={() =>
            setBody({
              numbers: [
                ...body.numbers,
                {
                  id: 'tourist_police',
                  number: '',
                  label: { en: 'Tourist police', lo: 'ຕຳຫຼວດທ່ອງທ່ຽວ' },
                  status: 'unconfirmed',
                  source: 'Pending MoPS confirmation',
                },
              ],
            })
          }
        >
          <Plus size={16} /> {t('Add tourist police')}
        </button>
      )}
    </>
  );
}
