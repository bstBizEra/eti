/** @jsxRuntime automatic */
// Progress kit (ADR-068): a timeline, a progress ring and a count-up number. The ideas follow
// Aceternity's timeline (idea only, custom licence) and Magic UI's circular progress bar and
// number ticker (MIT); the code is our own and uses tokens only (src/ui/progress.css).
// Each piece shows its final state in text, so meaning never depends on motion or colour.
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../i18n';
import { dateTime } from '../lib';

/* ------------------------------------------------------------------ Timeline */

export type TimelineEntry = {
  key: string;
  title: ReactNode;
  /** ISO time of the event; shown by `formatTime` (the app's one date-time format by default). */
  time?: string;
  /** Marker colour. The title always carries the meaning in words. */
  tone?: 'neutral' | 'info' | 'success' | 'danger';
};

/**
 * Events in order, oldest first, on one line with a marker each. The newest event is marked
 * "Latest" in words and a filled marker. With motion allowed, entries rise in once.
 */
export function Timeline({
  entries,
  formatTime = dateTime,
  empty,
}: {
  entries: TimelineEntry[];
  formatTime?: (iso: string) => string;
  empty?: ReactNode;
}) {
  if (!entries.length) return empty ? <p className="timeline-empty">{empty}</p> : null;
  const last = entries.length - 1;
  return (
    <ol className="timeline">
      {entries.map((entry, i) => (
        <li
          key={entry.key}
          className={`timeline-entry tone-${entry.tone ?? 'neutral'}${i === last ? ' latest' : ''}`}
          style={{ ['--i' as string]: String(Math.min(i, 6)) }}
        >
          <span className="timeline-marker" aria-hidden="true" />
          <span className="timeline-title">
            {entry.title}
            {i === last && last > 0 && <span className="visually-hidden"> ({t('Latest')})</span>}
          </span>
          {entry.time && (
            <time className="timeline-time" dateTime={entry.time}>
              {formatTime(entry.time)}
            </time>
          )}
        </li>
      ))}
    </ol>
  );
}

/* ------------------------------------------------------------- Progress ring */

/** Share of `max` reached by `value`, kept between 0 and 1. */
export const ringRatio = (value: number, max: number) =>
  max > 0 && Number.isFinite(value) ? Math.min(1, Math.max(0, value / max)) : 0;

/**
 * A ring that fills to `value` of `max`, with a short figure in the middle. It is a
 * `progressbar` named by `labelledBy` (a visible text such as "Day 3 of 10"), so the words
 * next to it are what a screen reader hears; the ring itself is decoration.
 */
export function ProgressRing({
  value,
  max,
  labelledBy,
  center,
  size = 48,
}: {
  value: number;
  max: number;
  labelledBy: string;
  center?: ReactNode;
  size?: number;
}) {
  const filled = ringRatio(value, max) * 100;
  return (
    <span
      className="progress-ring"
      role="progressbar"
      aria-labelledby={labelledBy}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <circle className="progress-ring-track" cx="18" cy="18" r="15.5" />
        <circle
          className="progress-ring-value"
          cx="18"
          cy="18"
          r="15.5"
          pathLength={100}
          strokeDasharray={`${filled} 100`}
        />
      </svg>
      {center !== undefined && (
        <span className="progress-ring-center" aria-hidden="true">
          {center}
        </span>
      )}
    </span>
  );
}

const DAY = 86_400_000;
const toDay = (value: string) => Date.parse(value + 'T00:00:00Z') / DAY;

/**
 * Which day of a trip `today` is (calendar dates, YYYY-MM-DD, both ends included), or null
 * when the trip has not started, has ended, or its dates are not valid.
 */
export function tripDay(startDate: string, endDate: string, today: string) {
  const start = toDay(startDate),
    end = toDay(endDate),
    now = toDay(today);
  if (![start, end, now].every(Number.isFinite) || end < start || now < start || now > end)
    return null;
  return { day: now - start + 1, total: end - start + 1 };
}

/** "Day 3 of 10" with a ring, for a trip under way; nothing otherwise. */
export function TripDayRing({
  startDate,
  endDate,
  today,
}: {
  startDate: string;
  endDate: string;
  today: string;
}) {
  const id = useId();
  const progress = tripDay(startDate, endDate, today);
  if (!progress) return null;
  return (
    <span className="trip-day">
      <ProgressRing
        value={progress.day}
        max={progress.total}
        labelledBy={id}
        center={progress.day}
        size={40}
      />
      <span id={id}>
        {t('Day {n} of {total}')
          .replace('{n}', String(progress.day))
          .replace('{total}', String(progress.total))}
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ Count-up */

const WHOLE = /^(\d{1,3}(,\d{3})+|\d+)$/;
export const COUNT_UP_MS = 600;

/** The whole number a KPI string holds ("1,284" or "42"), or null for anything else. */
export const countTarget = (value: string) =>
  WHOLE.test(value) ? Number(value.replace(/,/g, '')) : null;

/** The figure to show `elapsed` ms into a count to `target` (ease-out, ends exactly). */
export function countUpValue(target: number, elapsed: number, duration = COUNT_UP_MS) {
  if (elapsed >= duration) return target;
  const p = Math.max(0, elapsed) / duration;
  return Math.round(target * (1 - Math.pow(1 - p, 3)));
}

const allowsMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: no-preference)').matches;

/**
 * A KPI figure that counts up once from zero when it first appears (idea from Magic UI's
 * number ticker). Anything that is not a plain whole number, and every reader who asks for
 * less motion, gets the final text straight away. The count ends within 600ms.
 */
export function CountUp({ value }: { value: string }) {
  const target = countTarget(value);
  const [shown, setShown] = useState(value);
  const frame = useRef(0);
  useLayoutEffect(() => {
    if (target === null || target === 0 || !allowsMotion()) {
      setShown(value);
      return;
    }
    const grouped = value.includes(',');
    const format = (n: number) => (grouped ? n.toLocaleString('en-US') : String(n));
    const started = performance.now();
    const step = (now: number) => {
      const n = countUpValue(target, now - started);
      setShown(format(n));
      if (n !== target) frame.current = requestAnimationFrame(step);
    };
    setShown(format(0));
    frame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame.current);
  }, [value, target]);
  return <>{shown}</>;
}
