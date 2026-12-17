import {
  createContext,
  useContext,
  useEffect,
  useState,
  useId,
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { PlaneTakeoff, AlertCircle } from 'lucide-react';
import { label, ApiError, genderLabel } from './lib';
import type { TravellerGender } from '../shared/contracts';
import { formatShortRef, shortRefFromToken } from '../shared/qrRef';
import { countries, countryName } from './countries';
import { useReferenceLists } from './catalog';
import { t } from './i18n';
import { statusTone } from './status';
/**
 * The 8-character reference printed under a traveller QR (finding 7), for a checkpoint
 * officer to type when the camera cannot read the code. Never proof of cover.
 */
export function QrReference({ token }: { token: string }) {
  const [ref, setRef] = useState('');
  useEffect(() => {
    let active = true;
    void shortRefFromToken(token)
      .then((value) => active && setRef(value))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [token]);
  if (!ref) return null;
  return (
    <span className="qr-reference">
      {t('Reference')} <span translate="no">{formatShortRef(ref)}</span>
    </span>
  );
}
export function Badge({ value }: { value: string }) {
  return (
    <span className={`badge ${statusTone(value)}`}>
      <span />
      {label(value)}
    </span>
  );
}
/** The language chosen with the header toggle. Text shows in this one language, not both. */
export const LanguageContext = createContext<'en' | 'lo'>('en');
export const useLanguage = () => useContext(LanguageContext);
/** Nationality as a country list (ISO two-letter codes). Neighbouring countries are listed first. */
/** Gender as on the travel document (M, F or X), in every roster and saved person (H5). */
export function GenderSelect({
  value,
  onChange,
  ...rest
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'> & {
  value: TravellerGender | undefined;
  onChange: (gender: TravellerGender | undefined) => void;
}) {
  return (
    <select
      {...rest}
      value={value ?? ''}
      onChange={(e) => onChange((e.target.value || undefined) as TravellerGender | undefined)}
    >
      <option value="">{t('Choose')}</option>
      {(Object.keys(genderLabel) as TravellerGender[]).map((g) => (
        <option key={g} value={g}>
          {t(genderLabel[g])}
        </option>
      ))}
    </select>
  );
}
/** A travel document number as typed: capitals, no spaces (L3). */
export const documentNumberInput = (value: string) => value.toUpperCase().replace(/\s+/g, '');
export function CountrySelect({
  value,
  onChange,
  ...rest
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'> & {
  value: string;
  onChange: (code: string) => void;
}) {
  const all = countries();
  const known = all.some((c) => c.code === value);
  // Listed first: Settings › Banks, countries and claim reasons (ADR-102; L7).
  const top = useReferenceLists().topNationalities;
  return (
    <select {...rest} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('Select a country')}</option>
      {value && !known && <option value={value}>{value}</option>}
      <optgroup label={t('Common nationalities')}>
        {top.map((code) => (
          <option key={code} value={code}>
            {countryName(code)} ({code})
          </option>
        ))}
      </optgroup>
      <optgroup label={t('All countries')}>
        {all.map((c) => (
          <option key={c.code} value={c.code}>
            {c.name} ({c.code})
          </option>
        ))}
      </optgroup>
    </select>
  );
}
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  const id = useId();
  const child = isValidElement(children)
    ? (children as ReactElement<{ id?: string; 'aria-describedby'?: string }>)
    : null;
  const inputId = child?.props.id ?? id;
  return (
    <div className="field">
      <label htmlFor={inputId}>{label}</label>
      {child
        ? cloneElement(child, {
            id: inputId,
            'aria-describedby':
              [child.props['aria-describedby'], hint ? inputId + '-hint' : undefined]
                .filter(Boolean)
                .join(' ') || undefined,
          })
        : children}
      {hint && <small id={inputId + '-hint'}>{hint}</small>}
    </div>
  );
}
export function Brand() {
  return (
    <a href="#overview" className="brand" aria-label={t('eTravel Insurance home')}>
      <span className="brand-icon">
        <PlaneTakeoff size={23} />
      </span>
      <span>
        eTravel <span className="brand-sub">{t('INSURANCE')}</span>
      </span>
    </a>
  );
}
const fieldName = (path: string) =>
  path
    .replace(/^(tour\.)?payload\./, '')
    .replace(/(^|\.)([a-zA-Z]+)\.(\d+)(?=\.|$)/g, (_, dot: string, list: string, index: string) => {
      const singular = list.replace(/ies$/, 'y').replace(/s$/, '');
      return `${dot}${singular} ${Number(index) + 1}`;
    })
    .split('.')
    .map((part) => part.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase())
    .map((part, i) => (i === 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(' · ');
export function ErrorBox({ error, clear }: { error: ApiError | null; clear: () => void }) {
  return error ? (
    <div className="error-banner" role="alert">
      <AlertCircle size={20} />
      <div>
        <strong>{error.message}</strong>
        {/* A network failure (offline) arrives as a plain Error without fields. */}
        {error.fields?.length > 0 && (
          <ul>
            {error.fields.slice(0, 8).map((e, i) => (
              <li key={i}>
                {e.path ? `${fieldName(e.path)}: ` : ''}
                {e.message}
              </li>
            ))}
          </ul>
        )}
      </div>
      <button className="icon-button" onClick={clear} aria-label={t('Dismiss error')}>
        ×
      </button>
    </div>
  ) : null;
}

export function PageHeading({
  eyebrow,
  title,
  subtitle,
  action,
  headingLanguage,
}: {
  eyebrow: string;
  title: string;
  subtitle?: string;
  action?: ReactNode;
  headingLanguage?: string;
}) {
  return (
    <div className="page-heading">
      <div>
        <span className="eyebrow" lang={headingLanguage}>
          {eyebrow}
        </span>
        <h1 lang={headingLanguage}>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
