import { useEffect, useId, useState, type ReactNode } from 'react';
import { WifiOff } from 'lucide-react';
import { ApiError } from '../lib';
import { t } from '../i18n';

type Action = { label: string; href?: string; onClick?: () => void };

/**
 * One designed empty, error, success or offline state (ADR-031): an icon, a title, a short
 * body and at most one next step. Meaning is carried by the words, not the colour.
 */
export function StateMessage({
  icon,
  title,
  body,
  action,
  tone = 'neutral',
  level = 2,
}: {
  icon: ReactNode;
  title: string;
  body: ReactNode;
  action?: Action;
  tone?: 'neutral' | 'success' | 'error' | 'offline';
  /** Heading level: 1 when the state is the whole page, 2 under a page heading. */
  level?: 1 | 2;
}) {
  const id = useId();
  const Heading = level === 1 ? 'h1' : 'h2';
  return (
    <section
      className={`state-message tone-${tone}`}
      role={tone === 'error' || tone === 'offline' ? 'alert' : 'status'}
      aria-labelledby={id}
    >
      <span className="state-icon" aria-hidden="true">
        {icon}
      </span>
      <Heading id={id}>{title}</Heading>
      <div className="state-body">{body}</div>
      {action &&
        (action.href ? (
          <a className="button secondary" href={action.href}>
            {action.label}
          </a>
        ) : (
          <button type="button" className="button secondary" onClick={action.onClick}>
            {action.label}
          </button>
        ))}
    </section>
  );
}

/** The phone has no connection: say what could not happen and offer a retry. */
export function OfflineMessage({
  context,
  onRetry,
  level,
}: {
  /** What could not load or be sent, e.g. "Your trips could not be loaded." */
  context: string;
  onRetry?: () => void;
  level?: 1 | 2;
}) {
  return (
    <StateMessage
      tone="offline"
      level={level}
      icon={<WifiOff size={28} />}
      title={t('You are offline')}
      body={
        <>
          <p>{context}</p>
          <p>{t('Check your connection, then try again.')}</p>
        </>
      }
      action={onRetry ? { label: t('Try again'), onClick: onRetry } : undefined}
    />
  );
}

/** True when an error came from the network (fetch rejected) rather than from the API. */
export const isNetworkError = (error: unknown) =>
  !!error &&
  (!(error instanceof ApiError) || (typeof navigator !== 'undefined' && !navigator.onLine));

/** Follows the browser's online state. */
export function useOnline() {
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  useEffect(() => {
    const on = () => setOnline(true),
      off = () => setOnline(false);
    addEventListener('online', on);
    addEventListener('offline', off);
    return () => {
      removeEventListener('online', on);
      removeEventListener('offline', off);
    };
  }, []);
  return online;
}
