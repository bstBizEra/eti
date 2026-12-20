// Settings section "Government dashboard privacy". Split from SettingsScreen.tsx (audit B5); see ADR-060.
import { useId } from 'react';
import { t } from '../../i18n';
import { type GovDashboardPolicySetting } from '../../../shared/settings';
import { FieldsProps } from './common';

const govSourceLabels: Record<GovDashboardPolicySetting['dataSource'], string> = {
  synthetic_seed: 'Synthetic sample data',
  activity_rollup: 'From eTravel records (rollup job)',
};

export function GovPolicyView({ value }: { value: GovDashboardPolicySetting }) {
  return (
    <dl className="admin-facts settings-facts">
      <div>
        <dt>{t('Smallest count shown')}</dt>
        <dd>
          {value.minCell} · {t('Counts under {n} are hidden').replace('{n}', String(value.minCell))}
        </dd>
      </div>
      <div>
        <dt>{t('Months in the trend')}</dt>
        <dd>{value.monthsShown}</dd>
      </div>
      <div>
        <dt>{t('Counts shown')}</dt>
        <dd>{t(govSourceLabels[value.dataSource ?? 'synthetic_seed'])}</dd>
      </div>
    </dl>
  );
}

export function GovPolicyFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as GovDashboardPolicySetting;
  const id = useId();
  const field = (key: 'minCell' | 'monthsShown', label: string, min: number, max: number) => (
    <label className="field">
      <span>{t(label)}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={1}
        value={body[key]}
        aria-invalid={issues.has(key) || undefined}
        aria-describedby={issues.has(key) ? `${id}-${key}` : `${id}-${key}-hint`}
        onChange={(e) => setBody({ ...body, [key]: Math.round(Number(e.target.value)) })}
      />
      <small id={`${id}-${key}-hint`} className="muted">
        {t('From {min} to {max}').replace('{min}', String(min)).replace('{max}', String(max))}
      </small>
      {issues.get(key) && (
        <small id={`${id}-${key}`} className="field-error">
          {t(issues.get(key)!)}
        </small>
      )}
    </label>
  );
  return (
    <>
      {field('minCell', 'Smallest count shown', 3, 50)}
      {field('monthsShown', 'Months in the trend', 3, 24)}
      <label className="field">
        <span>{t('Counts shown')}</span>
        <select
          value={body.dataSource ?? 'synthetic_seed'}
          aria-describedby={`${id}-source-hint`}
          onChange={(e) =>
            setBody({
              ...body,
              dataSource: e.target.value as GovDashboardPolicySetting['dataSource'],
            })
          }
        >
          {(Object.keys(govSourceLabels) as GovDashboardPolicySetting['dataSource'][]).map((k) => (
            <option key={k} value={k}>
              {t(govSourceLabels[k])}
            </option>
          ))}
        </select>
        <small id={`${id}-source-hint`} className="muted">
          {t('eTravel records are counted by the rollup job (npm run gov:rollup).')}
        </small>
      </label>
    </>
  );
}
