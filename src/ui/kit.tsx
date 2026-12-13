/** @jsxRuntime automatic */
// Design system v2 kit (DESIGN.md, "Tokens v2 and kit"). Building blocks for the
// Phase 1 traveller PWA and the Phase 2/4 portals. Each component uses tokens only,
// meets the 44px control floor, and never conveys meaning by colour alone.
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { t } from '../i18n';
import { dateTime } from '../lib';
import { CountUp } from './progress';

/**
 * A KPI value with its change and the time its source was last refreshed. With
 * `comparison` ("vs November"), the change and its baseline move into a footer band
 * (pattern adapted from Board UI's stat card, ADR-064).
 */
export function KpiTile({
  label,
  value,
  change,
  sourceTime,
  comparison,
}: {
  label: string;
  value: string;
  /** Signed change in percent against the previous period; omit when unknown. */
  change?: number;
  /** When the figure was computed. Every dashboard tile shows its freshness. */
  sourceTime: string;
  /** What the change is measured against, shown in the footer band. */
  comparison?: string;
}) {
  const direction = change === undefined ? null : change > 0 ? 'up' : change < 0 ? 'down' : 'flat';
  const changeMark = direction && (
    <span className={`kpi-change ${direction}`}>
      {direction === 'up' ? '▲' : direction === 'down' ? '▼' : '■'}{' '}
      {direction === 'flat' ? t('No change') : `${change! > 0 ? '+' : ''}${change}%`}
    </span>
  );
  const source = (
    <span className="kpi-source">
      {t('Updated')} <time dateTime={sourceTime}>{dateTime(sourceTime)}</time>
    </span>
  );
  if (comparison)
    return (
      <section className="kpi-tile with-footer" aria-label={label}>
        <span className="kpi-label">{label}</span>
        <strong className="kpi-value">
          <CountUp value={value} />
        </strong>
        {source}
        <footer className="kpi-footer">
          <span>{comparison}</span>
          {changeMark}
        </footer>
      </section>
    );
  return (
    <section className="kpi-tile" aria-label={label}>
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">
        <CountUp value={value} />
      </strong>
      {changeMark}
      {source}
    </section>
  );
}

/** Ranked bars with the value printed on each row, so the list is also its own table. */
export function RankedBars({
  label,
  rows,
  unit = '',
}: {
  label: string;
  rows: { name: string; value: number }[];
  unit?: string;
}) {
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  const max = Math.max(1, ...sorted.map((r) => r.value));
  return (
    <figure className="ranked-bars">
      <figcaption>{label}</figcaption>
      <ol>
        {sorted.map((row) => (
          <li key={row.name}>
            <span className="ranked-name">{row.name}</span>
            <span className="ranked-track" aria-hidden="true">
              <span style={{ width: `${(row.value / max) * 100}%` }} />
            </span>
            <span className="ranked-value">
              {row.value.toLocaleString()}
              {unit}
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

/** Time left on a service-level target. States are worded, not only coloured. */
export function slaState(dueAt: Date, now: Date, warnMinutes = 30) {
  const minutes = Math.round((dueAt.getTime() - now.getTime()) / 60000);
  return {
    minutes,
    state: minutes < 0 ? 'breached' : minutes <= warnMinutes ? 'due-soon' : 'on-track',
  } as const;
}
export function SlaTimer({
  dueAt,
  now,
  warnMinutes,
}: {
  dueAt: Date;
  now: Date;
  warnMinutes?: number;
}) {
  const { minutes, state } = slaState(dueAt, now, warnMinutes);
  const span = Math.abs(minutes);
  const text = span >= 60 ? `${Math.floor(span / 60)} h ${span % 60} min` : `${span} min`;
  const word =
    state === 'breached' ? t('Overdue by') : state === 'due-soon' ? t('Due soon:') : t('Due in');
  return (
    <span className={`sla-timer ${state}`}>
      {word} {text}
    </span>
  );
}

/** Phone navigation: up to five destinations within thumb reach. */
export function BottomTabBar({
  label,
  items,
  current,
}: {
  label: string;
  items: { id: string; name: string; href: string; icon: ReactNode }[];
  current: string;
}) {
  if (items.length > 5) throw new Error('A bottom tab bar holds at most five destinations.');
  return (
    <nav className="bottom-tab-bar" aria-label={label}>
      {items.map((item) => (
        <a
          key={item.id}
          href={item.href}
          aria-current={item.id === current ? 'page' : undefined}
          className={item.id === current ? 'active' : undefined}
        >
          {item.icon}
          <span>{item.name}</span>
        </a>
      ))}
    </nav>
  );
}

/** A modal sheet from the bottom edge for filters and short choices. */
export function BottomSheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} className="bottom-sheet" aria-labelledby={titleId} onClose={onClose}>
      <header>
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label={t('Close')}>
          <X size={20} />
        </button>
      </header>
      {children}
    </dialog>
  );
}
