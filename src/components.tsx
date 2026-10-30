import { useId, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { PlaneTakeoff, AlertCircle } from 'lucide-react';
import { label, ApiError } from './lib';
export function Badge({ value }: { value: string }) {
  return (
    <span
      className={`badge ${value === 'DRAFT' ? 'neutral' : value.includes('REJECT') || value.includes('DECLINED') || value.includes('FAILED') ? 'danger' : value.includes('COMPLETE') || value.includes('APPROVED') ? 'success' : 'pending'}`}
    >
      <span />
      {label(value)}
    </span>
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
    <a href="#overview" className="brand" aria-label="eTravel home">
      <span className="brand-icon">
        <PlaneTakeoff size={23} />
      </span>
      <span>
        eTravel<span className="brand-sub">INSURANCE</span>
      </span>
    </a>
  );
}
export function ErrorBox({ error, clear }: { error: Error | null; clear: () => void }) {
  const fields = error instanceof ApiError ? error.fields : [];
  return error ? (
    <div className="error-banner" role="alert">
      <AlertCircle size={20} />
      <div>
        <strong>
          {error instanceof ApiError
            ? error.message
            : 'Connection interrupted. Reload to try again.'}
        </strong>
        {fields.length > 0 && (
          <ul>
            {fields.slice(0, 8).map((e, i) => (
              <li key={i}>
                {e.path}: {e.message}
              </li>
            ))}
          </ul>
        )}
      </div>
      <button className="icon-button" onClick={clear} aria-label="Dismiss error">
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
  subtitle: string;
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
        <p>{subtitle}</p>
      </div>
      {action}
    </div>
  );
}
