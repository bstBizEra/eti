import { useEffect, useRef, useState, type ReactNode, type TouchEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import { t } from '../i18n';

/** How far the finger must travel (after resistance) before letting go refreshes. */
export const PULL_THRESHOLD = 64;
const MAX_PULL = 96;
/** Finger distance to indicator distance: half, so the pull feels weighted. */
export const pullDistance = (dy: number) => Math.max(0, Math.min(MAX_PULL, dy * 0.5));
/** Dots lit out of `dots` for a pull, all of them once the threshold is reached. */
export const litDots = (pull: number, dots = 6) =>
  Math.min(dots, Math.ceil((pull / PULL_THRESHOLD) * dots));

/**
 * Pull-to-refresh for the traveller's lists (ADR-069), after the bencho "Pull to refresh"
 * block (MIT): a ring of dots fills as you pull and spins while refreshing. A visible
 * **Refresh** button and the last update time sit above the list, so the gesture is never
 * the only way (keyboard, screen readers, desktop). Only touches that start with the page
 * at the top count, and the browser's own pull-to-reload is held back while mounted.
 */
export function PullToRefresh({
  onRefresh,
  heading,
  children,
}: {
  onRefresh: () => void;
  /** The page heading, kept above the update line. */
  heading: ReactNode;
  children: ReactNode;
}) {
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(() => new Date());
  const start = useRef<number | null>(null);

  useEffect(() => {
    document.documentElement.classList.add('ptr-page');
    return () => document.documentElement.classList.remove('ptr-page');
  }, []);

  const refresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    onRefresh();
    // The lists reload through the app's revision; keep the spinner long enough to be seen.
    window.setTimeout(() => {
      setRefreshing(false);
      setUpdatedAt(new Date());
    }, 700);
  };
  const onTouchStart = (e: TouchEvent) => {
    start.current = window.scrollY <= 0 && !refreshing ? e.touches[0]!.clientY : null;
    setDragging(start.current !== null);
  };
  const onTouchMove = (e: TouchEvent) => {
    if (start.current === null) return;
    setPull(pullDistance(e.touches[0]!.clientY - start.current));
  };
  const onTouchEnd = () => {
    if (start.current !== null && pull >= PULL_THRESHOLD) refresh();
    start.current = null;
    setDragging(false);
    setPull(0);
  };

  const lit = refreshing ? 6 : litDots(pull);
  const time = updatedAt.toTimeString().slice(0, 5);
  return (
    <div
      className="ptr"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
    >
      <div
        className={`ptr-indicator${refreshing ? ' refreshing' : ''}${dragging ? ' dragging' : ''}`}
        style={{ height: refreshing ? 40 : pull }}
        aria-hidden="true"
      >
        <span className="ptr-dots">
          {Array.from({ length: 6 }, (_, i) => (
            <span
              key={i}
              className={i < lit ? 'on' : undefined}
              style={{ rotate: `${i * 60}deg` }}
            />
          ))}
        </span>
        <span className="ptr-hint">
          {refreshing
            ? t('Refreshing…')
            : pull >= PULL_THRESHOLD
              ? t('Release to refresh')
              : t('Pull to refresh')}
        </span>
      </div>
      {heading}
      <div className="ptr-bar">
        <span role="status">
          {refreshing ? t('Refreshing…') : t('Updated {time}').replace('{time}', time)}
        </span>
        <button
          type="button"
          className="button secondary ptr-button"
          onClick={refresh}
          disabled={refreshing}
        >
          <RefreshCw size={16} aria-hidden="true" /> {t('Refresh')}
        </button>
      </div>
      {children}
    </div>
  );
}
