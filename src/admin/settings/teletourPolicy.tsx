// Settings section "TeleTour review policy". Split from SettingsScreen.tsx (audit B5); see ADR-060.
import { useId } from 'react';
import { t } from '../../i18n';
import {
  insuranceGateNames,
  insuranceGates,
  stageOrderNames,
  stageOrders,
} from '../../../shared/teletour';
import { type TeletourReviewPolicySetting } from '../../../shared/settings';
import { FieldsProps } from './common';

export function TeletourPolicyView({ value }: { value: TeletourReviewPolicySetting }) {
  return (
    <dl className="admin-facts settings-facts">
      <div>
        <dt>{t('Review order')}</dt>
        <dd>{t(stageOrderNames[value.stageOrder])}</dd>
      </div>
      <div>
        <dt>{t('Tourism response target (hours)')}</dt>
        <dd>{value.tourismSlaHours}</dd>
      </div>
      <div>
        <dt>{t('Public Security response target (hours)')}</dt>
        <dd>{value.securitySlaHours}</dd>
      </div>
      <div>
        <dt>{t('Passport valid after the trip ends (days)')}</dt>
        <dd>{value.passportMarginDays}</dd>
      </div>
      <div>
        <dt>{t('Group insurance')}</dt>
        <dd>{t(insuranceGateNames[value.insuranceGate])}</dd>
      </div>
      <div>
        <dt>{t('Daily plan: meals required')}</dt>
        <dd>{value.requireMeals ? t('Yes') : t('No')}</dd>
      </div>
      <div>
        <dt>{t('Daily plan: shopping required')}</dt>
        <dd>{value.requireShopping ? t('Yes') : t('No')}</dd>
      </div>
    </dl>
  );
}

export function TeletourPolicyFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as TeletourReviewPolicySetting;
  const id = useId();
  const number = (
    key: 'tourismSlaHours' | 'securitySlaHours' | 'passportMarginDays',
    label: string,
    min: number,
    max: number,
  ) => (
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
      <label className="field">
        <span>{t('Review order')}</span>
        <select
          value={body.stageOrder}
          onChange={(e) =>
            setBody({
              ...body,
              stageOrder: e.target.value as TeletourReviewPolicySetting['stageOrder'],
            })
          }
        >
          {stageOrders.map((o) => (
            <option key={o} value={o}>
              {t(stageOrderNames[o])}
            </option>
          ))}
        </select>
      </label>
      {number('tourismSlaHours', 'Tourism response target (hours)', 1, 2160)}
      {number('securitySlaHours', 'Public Security response target (hours)', 1, 2160)}
      {number('passportMarginDays', 'Passport valid after the trip ends (days)', 0, 366)}
      <label className="field">
        <span>{t('Group insurance')}</span>
        <select
          value={body.insuranceGate}
          aria-describedby={`${id}-gate-hint`}
          onChange={(e) =>
            setBody({
              ...body,
              insuranceGate: e.target.value as TeletourReviewPolicySetting['insuranceGate'],
            })
          }
        >
          {insuranceGates.map((g) => (
            <option key={g} value={g}>
              {t(insuranceGateNames[g])}
            </option>
          ))}
        </select>
        <small id={`${id}-gate-hint`} className="muted">
          {t('A submission already sent keeps the rule it was sent under.')}
        </small>
      </label>
      <fieldset className="field">
        <legend>{t('Daily travel plan')}</legend>
        <small className="muted">
          {t('Route and accommodation are always required. Choose what else every day needs.')}
        </small>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={body.requireMeals}
            onChange={(e) => setBody({ ...body, requireMeals: e.target.checked })}
          />
          {t('Meals required every day')}
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={body.requireShopping}
            onChange={(e) => setBody({ ...body, requireShopping: e.target.checked })}
          />
          {t('Shopping required every day')}
        </label>
      </fieldset>
    </>
  );
}
