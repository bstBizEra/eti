// Settings section "Service times and schedules". Split from SettingsScreen.tsx (audit B5); see ADR-060.
import { useId } from 'react';
import { t } from '../../i18n';
import { ticketCategories } from '../../../shared/support';
import { categoryLabel } from '../../support/labels';
import {
  type ServiceTimesSetting,
  serviceTimeLimits,
  defaultServiceTimes,
} from '../../../shared/settings';
import { FieldsProps } from './common';

type ServiceTimeKey = Exclude<keyof ServiceTimesSetting, 'supportTargets'>;

const serviceTimeFields: { key: ServiceTimeKey; label: string; unit: string }[] = [
  { key: 'quoteValidMinutes', label: 'Quote and payment can be paid for', unit: 'minutes' },
  { key: 'insurerReviewMinutes', label: 'Insurer response target', unit: 'minutes' },
  { key: 'claimLinkHours', label: 'Hospital claim link valid for', unit: 'hours' },
  { key: 'stuckAfterHours', label: 'Case is flagged as stuck after', unit: 'hours' },
  { key: 'supportReopenDays', label: 'Resolved ticket can be reopened for', unit: 'days' },
  {
    key: 'govRollupHour',
    label: 'Nightly government count starts at (Vientiane hour)',
    unit: 'hour',
  },
  // M7 (ADR-101): one default for individual and group trips, on the web and in the app.
  {
    key: 'defaultTripDays',
    label: 'A new trip covers, until the end date is changed',
    unit: 'days',
  },
];

export function ServiceTimesView({ value }: { value: ServiceTimesSetting }) {
  return (
    <>
      <dl className="admin-facts settings-facts">
        {serviceTimeFields.map((f) => (
          <div key={f.key}>
            <dt>{t(f.label)}</dt>
            <dd>
              {f.key === 'govRollupHour'
                ? `${String(value.govRollupHour).padStart(2, '0')}:00`
                : `${value[f.key] ?? defaultServiceTimes[f.key]} ${t(f.unit)}`}
            </dd>
          </div>
        ))}
      </dl>
      <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Support targets')}>
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">{t('Support topic')}</th>
              <th scope="col">{t('First response (hours)')}</th>
              <th scope="col">{t('Resolution (hours)')}</th>
            </tr>
          </thead>
          <tbody>
            {ticketCategories.map((c) => (
              <tr key={c}>
                <th scope="row">{categoryLabel(c)}</th>
                <td>{value.supportTargets[c].firstResponseHours}</td>
                <td>{value.supportTargets[c].resolutionHours}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function ServiceTimesFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as ServiceTimesSetting;
  const id = useId();
  const number = (
    path: string,
    label: string,
    value: number,
    [min, max]: readonly [number, number],
    onChange: (n: number) => void,
  ) => {
    const key = `${id}-${path.replace(/\./g, '-')}`;
    return (
      <label className="field" key={path}>
        <span>{label}</span>
        <input
          type="number"
          min={min}
          max={max}
          step={1}
          value={value}
          aria-invalid={issues.has(path) || undefined}
          aria-describedby={issues.has(path) ? key : `${key}-hint`}
          onChange={(e) => onChange(Math.round(Number(e.target.value)))}
        />
        <small id={`${key}-hint`} className="muted">
          {t('From {min} to {max}').replace('{min}', String(min)).replace('{max}', String(max))}
        </small>
        {issues.get(path) && (
          <small id={key} className="field-error">
            {t(issues.get(path)!)}
          </small>
        )}
      </label>
    );
  };
  return (
    <>
      {serviceTimeFields.map((f) =>
        number(
          f.key,
          `${t(f.label)} (${t(f.unit)})`,
          body[f.key] ?? defaultServiceTimes[f.key],
          serviceTimeLimits[f.key],
          (n) => setBody({ ...body, [f.key]: n }),
        ),
      )}
      <h3>{t('Support targets')}</h3>
      {ticketCategories.map((c) => (
        <fieldset className="settings-pair" key={c}>
          <legend>{categoryLabel(c)}</legend>
          {number(
            `supportTargets.${c}.firstResponseHours`,
            t('First response (hours)'),
            body.supportTargets[c].firstResponseHours,
            serviceTimeLimits.firstResponseHours,
            (n) =>
              setBody({
                ...body,
                supportTargets: {
                  ...body.supportTargets,
                  [c]: { ...body.supportTargets[c], firstResponseHours: n },
                },
              }),
          )}
          {number(
            `supportTargets.${c}.resolutionHours`,
            t('Resolution (hours)'),
            body.supportTargets[c].resolutionHours,
            serviceTimeLimits.resolutionHours,
            (n) =>
              setBody({
                ...body,
                supportTargets: {
                  ...body.supportTargets,
                  [c]: { ...body.supportTargets[c], resolutionHours: n },
                },
              }),
          )}
        </fieldset>
      ))}
    </>
  );
}
