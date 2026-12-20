// Settings section "Products, rates and commission". Split from SettingsScreen.tsx (audit B5); see ADR-060.
import { useId, useState } from 'react';
import { Plus } from 'lucide-react';
import { money } from '../../lib';
import { t } from '../../i18n';
import {
  bandGaps,
  productLimit,
  productStatuses,
  type ProductSetting,
  type ProductsSetting,
} from '../../../shared/settings';
import { maxTripDays } from '../../../shared/tripDates';
import { FieldsProps, KipField } from './common';

const productStatusLabels: Record<ProductSetting['status'], string> = {
  active: 'Active',
  withdrawn: 'Withdrawn',
};

const percent = (bps: number) => `${(bps / 100).toLocaleString('en-GB')}%`;

export function ProductsView({ value }: { value: ProductsSetting }) {
  return (
    <>
      <p>
        {t('Agency commission')}: <strong>{percent(value.commissionRateBps)}</strong>
      </p>
      <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Products and rates')}>
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">{t('Package')}</th>
              <th scope="col">{t('Status')}</th>
              <th scope="col">{t('Price per person')}</th>
              <th scope="col">{t('Terms version')}</th>
            </tr>
          </thead>
          <tbody>
            {value.products.map((p) => (
              <tr key={p.id}>
                <th scope="row">
                  {p.name.en}
                  {p.name.lo && (
                    <span className="muted" lang="lo">
                      {' '}
                      · {p.name.lo}
                    </span>
                  )}
                  <div className="muted settings-mono">{p.id}</div>
                </th>
                <td>
                  {t(productStatusLabels[p.status])}
                  {p.suggested && <div>{t('Suggested by default')}</div>}
                  {p.synthetic && <div className="muted">{t('Synthetic placeholder')}</div>}
                </td>
                <td>
                  {[...p.bands]
                    .sort((a, b) => a.minDays - b.minDays)
                    .map((b) => (
                      <div key={b.minDays}>
                        {b.minDays === b.maxDays ? b.minDays : `${b.minDays}–${b.maxDays}`}{' '}
                        {t('days')}: {money(b.amountMinor, p.currency)}
                      </div>
                    ))}
                </td>
                <td className="settings-mono">{p.termsVersion}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function ProductsFields({ body: raw, setBody, issues }: FieldsProps) {
  const body = raw as ProductsSetting;
  const id = useId();
  const [newName, setNewName] = useState('');
  const update = (i: number, patch: Partial<ProductSetting>) =>
    setBody({
      ...body,
      products: body.products.map((p, n) => (n === i ? { ...p, ...patch } : p)),
    } as ProductsSetting);
  const issueAt = (path: string) => issues.get(path);
  const err = (path: string) => {
    const message = issueAt(path);
    return message ? (
      <small id={`${id}-${path}`} className="field-error">
        {t(message)}
      </small>
    ) : null;
  };
  const aria = (path: string) => ({
    'aria-invalid': !!issueAt(path) || undefined,
    'aria-describedby': issueAt(path) ? `${id}-${path}` : undefined,
  });
  const pair = (i: number, key: 'name' | 'description' | 'exclusions', label: string) => {
    const p = body.products[i];
    return (
      <fieldset className="settings-pair">
        <legend>{t(label)}</legend>
        {(['en', 'lo'] as const).map((lang) => (
          <label className="field" key={lang}>
            <span>{lang === 'en' ? t('English') : t('Lao')}</span>
            {key === 'name' ? (
              <input
                lang={lang}
                value={p[key][lang] ?? ''}
                {...aria(`products.${i}.${key}.${lang}`)}
                onChange={(e) => update(i, { [key]: { ...p[key], [lang]: e.target.value } })}
              />
            ) : (
              <textarea
                rows={2}
                lang={lang}
                value={p[key][lang] ?? ''}
                {...aria(`products.${i}.${key}.${lang}`)}
                onChange={(e) => update(i, { [key]: { ...p[key], [lang]: e.target.value } })}
              />
            )}
            {err(`products.${i}.${key}.${lang}`)}
          </label>
        ))}
      </fieldset>
    );
  };
  const addProduct = () => {
    const name = newName.trim();
    const base =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 36) || 'package';
    let unique = /^[a-z]/.test(base) ? base : `p-${base}`,
      n = 2;
    while (body.products.some((p) => p.id === unique)) unique = `${base}-${n++}`;
    setBody({
      ...body,
      products: [
        ...body.products,
        {
          id: unique,
          name: { en: name, lo: null },
          description: { en: name, lo: null },
          currency: 'LAK',
          bands: [{ minDays: 1, maxDays: 7, amountMinor: 100000 }],
          features: [],
          exclusions: { en: 'Proposed terms; insurer approval required.', lo: null },
          termsVersion: `draft-${new Date().toISOString().slice(0, 10)}`,
          status: 'withdrawn',
          synthetic: false,
          suggested: false,
        },
      ],
    });
    setNewName('');
  };
  return (
    <>
      <label className="field">
        <span>{t('Agency commission (%)')}</span>
        <input
          type="number"
          min={0}
          max={30}
          step={0.01}
          value={body.commissionRateBps / 100}
          {...aria('commissionRateBps')}
          onChange={(e) =>
            setBody({ ...body, commissionRateBps: Math.round(Number(e.target.value) * 100) })
          }
        />
        {err('commissionRateBps')}
      </label>
      {body.products.map((p, i) => (
        <fieldset className="settings-provider" key={i}>
          <legend>
            {p.name.en || p.id} <span className="muted settings-mono">· {p.id}</span>
          </legend>
          {p.synthetic && (
            <p className="fineprint">{t('Proposed workbook package: not an insurer offer.')}</p>
          )}
          {pair(i, 'name', 'Package name')}
          {pair(i, 'description', 'Description')}
          <label className="field">
            <span>{t('Status')}</span>
            <select
              value={p.status}
              onChange={(e) => update(i, { status: e.target.value as ProductSetting['status'] })}
            >
              {productStatuses.map((s) => (
                <option key={s} value={s}>
                  {t(productStatusLabels[s])}
                </option>
              ))}
            </select>
          </label>
          <label className="check-label">
            <input
              type="radio"
              name={`${id}-suggested`}
              checked={!!p.suggested}
              disabled={p.status !== 'active'}
              {...aria(`products.${i}.suggested`)}
              onChange={() =>
                setBody({
                  ...body,
                  products: body.products.map((q, k) => ({ ...q, suggested: k === i })),
                })
              }
            />
            <span>{t('Suggest and select this package by default')}</span>
            {err(`products.${i}.suggested`)}
          </label>
          <label className="field">
            <span>{t('Terms version')}</span>
            <input
              className="settings-mono"
              value={p.termsVersion}
              {...aria(`products.${i}.termsVersion`)}
              onChange={(e) => update(i, { termsVersion: e.target.value })}
            />
            {err(`products.${i}.termsVersion`)}
          </label>
          <fieldset className="settings-pair">
            <legend>{t('Price bands per traveller (LAK)')}</legend>
            {p.bands.map((b, n) => {
              const setBand = (patch: Partial<typeof b>) =>
                update(i, { bands: p.bands.map((x, k) => (k === n ? { ...x, ...patch } : x)) });
              return (
                <div className="settings-band" key={n}>
                  <label className="field">
                    <span>{t('From day')}</span>
                    <input
                      type="number"
                      min={1}
                      max={maxTripDays}
                      value={b.minDays}
                      onChange={(e) => setBand({ minDays: Number(e.target.value) })}
                    />
                  </label>
                  <label className="field">
                    <span>{t('To day')}</span>
                    <input
                      type="number"
                      min={1}
                      max={maxTripDays}
                      value={b.maxDays}
                      onChange={(e) => setBand({ maxDays: Number(e.target.value) })}
                    />
                  </label>
                  <KipField
                    label={t('Price per person')}
                    minor={b.amountMinor}
                    currency={p.currency}
                    onChange={(amountMinor) => setBand({ amountMinor })}
                  />
                  {p.bands.length > 1 && (
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => update(i, { bands: p.bands.filter((_, k) => k !== n) })}
                    >
                      {t('Remove band')}
                    </button>
                  )}
                </div>
              );
            })}
            {err(`products.${i}.bands`)}
            {bandGaps(p.bands).length > 0 && (
              <p className="notice" role="status">
                {t('No price for trips of')}{' '}
                {bandGaps(p.bands)
                  .map((g) => (g.from === g.to ? `${g.from}` : `${g.from}–${g.to}`))
                  .join(', ')}{' '}
                {t('days: travellers see this package as not offered for those lengths.')}
              </p>
            )}
            {p.bands.length < 12 && (
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  const last = p.bands.reduce((m, b) => Math.max(m, b.maxDays), 0);
                  update(i, {
                    bands: [
                      ...p.bands,
                      { minDays: last + 1, maxDays: last + 7, amountMinor: 100000 },
                    ],
                  });
                }}
              >
                <Plus size={16} /> {t('Add price band')}
              </button>
            )}
          </fieldset>
          <fieldset className="settings-pair">
            <legend>{t('Benefits (label: value)')}</legend>
            {p.features.map((f, n) => (
              <div className="settings-band" key={n}>
                {(['en', 'lo'] as const).map((lang) => (
                  <label className="field" key={lang}>
                    <span>
                      {t('Benefit')} {n + 1} · {lang === 'en' ? t('English') : t('Lao')}
                    </span>
                    <input
                      lang={lang}
                      value={f[lang] ?? ''}
                      {...aria(`products.${i}.features.${n}.${lang}`)}
                      onChange={(e) =>
                        update(i, {
                          features: p.features.map((x, k) =>
                            k === n ? { ...x, [lang]: e.target.value } : x,
                          ),
                        })
                      }
                    />
                  </label>
                ))}
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => update(i, { features: p.features.filter((_, k) => k !== n) })}
                >
                  {t('Remove benefit')}
                </button>
              </div>
            ))}
            {p.features.length < 15 && (
              <button
                type="button"
                className="button secondary"
                onClick={() => update(i, { features: [...p.features, { en: '', lo: null }] })}
              >
                <Plus size={16} /> {t('Add benefit')}
              </button>
            )}
          </fieldset>
          {pair(i, 'exclusions', 'Terms and exclusions')}
        </fieldset>
      ))}
      {issues.get('products') && <p className="field-error">{t(issues.get('products')!)}</p>}
      {body.products.length < productLimit && (
        <div className="settings-add">
          <label className="field">
            <span>{t('New package name')}</span>
            <input value={newName} maxLength={60} onChange={(e) => setNewName(e.target.value)} />
          </label>
          <button
            type="button"
            className="button secondary"
            disabled={newName.trim().length < 2}
            onClick={addProduct}
          >
            <Plus size={16} /> {t('Add package')}
          </button>
        </div>
      )}
      <p className="fineprint">
        {t(
          'A new package starts Withdrawn: set it to Active when its price and terms are agreed. A package already on quotes cannot be removed: withdraw it.',
        )}
      </p>
    </>
  );
}
