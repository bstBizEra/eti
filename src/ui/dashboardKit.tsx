/** @jsxRuntime automatic */
// Dashboard kit (DESIGN.md, "Dashboard kit"; ADR-064). Patterns adapted from Board UI
// (https://github.com/BoardUI/boardui, MIT, see THIRD_PARTY_NOTICES.md) and rebuilt on
// eTravel tokens in plain CSS: no Tailwind, chart, animation or widget library. Lives
// outside kit.tsx so it ships in the lazy chunks of the screens that use it, not in the
// first download. Screens import `./dashboard` (which adds the stylesheet); tests import
// this file directly because Node cannot load CSS.
import { useId, useMemo, useState, type ReactNode, type UIEvent } from 'react';
import { ChevronDown, ChevronUp, ChevronsUpDown } from 'lucide-react';
import { t } from '../i18n';

/** Categorical colour slot, `--viz-1` … `--viz-6`. */
export type VizSlot = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * A chart in a card: title, optional description and source time, a legend that names
 * every colour, an optional period switch, and the same figures as a table one click away.
 * The chart itself (children) stays the caller's own SVG or RankedBars.
 */
export function ChartCard({
  title,
  description,
  sourceTime,
  legend,
  ranges,
  range,
  onRangeChange,
  table,
  children,
}: {
  title: string;
  description?: string;
  sourceTime?: string;
  legend?: { label: string; slot: VizSlot }[];
  ranges?: { id: string; label: string }[];
  range?: string;
  onRangeChange?: (id: string) => void;
  /** The chart's figures as a table. DESIGN.md: every chart has a table alternative. */
  table: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const rangeName = useId();
  return (
    <section className="chart-card" aria-labelledby={titleId}>
      <header className="chart-card-head">
        <div>
          <h3 id={titleId}>{title}</h3>
          {description && <p className="chart-card-description">{description}</p>}
        </div>
        {ranges && ranges.length > 1 && (
          <fieldset className="segmented">
            <legend className="visually-hidden">{t('Period')}</legend>
            {ranges.map((option) => (
              <label key={option.id}>
                <input
                  type="radio"
                  name={rangeName}
                  value={option.id}
                  checked={option.id === range}
                  onChange={() => onRangeChange?.(option.id)}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </fieldset>
        )}
      </header>
      {legend && legend.length > 0 && (
        <ul className="chart-legend">
          {legend.map((item) => (
            <li key={item.label}>
              <span
                className="chart-swatch"
                style={{ background: `var(--viz-${item.slot})` }}
                aria-hidden="true"
              />
              {item.label}
            </li>
          ))}
        </ul>
      )}
      <div className="chart-card-body">{children}</div>
      <details className="chart-card-table">
        <summary>{t('Show as table')}</summary>
        {table}
      </details>
      {sourceTime && (
        <p className="chart-card-source">
          {t('Updated')}{' '}
          <time dateTime={sourceTime}>{sourceTime.slice(0, 16).replace('T', ' ')}</time>
        </p>
      )}
    </section>
  );
}

export type SortDirection = 'ascending' | 'descending';
export type Column<Row> = {
  id: string;
  header: string;
  cell: (row: Row) => ReactNode;
  /** Present when the column can be sorted. */
  sortValue?: (row: Row) => string | number;
  align?: 'start' | 'end';
};

/** Stable sort; strings compare in the reader's language, numbers numerically. */
export function sortRows<Row>(
  rows: readonly Row[],
  value: (row: Row) => string | number,
  direction: SortDirection,
): Row[] {
  const sign = direction === 'ascending' ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index, key: value(row) }))
    .sort((a, b) => {
      const order =
        typeof a.key === 'number' && typeof b.key === 'number'
          ? a.key - b.key
          : String(a.key).localeCompare(String(b.key));
      return order === 0 ? a.index - b.index : order * sign;
    })
    .map((entry) => entry.row);
}

/** One page of rows, with the page clamped to the range that exists. */
export function pageOf<Row>(rows: readonly Row[], page: number, size: number) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Math.max(1, page), pages);
  return { pages, page: current, rows: rows.slice((current - 1) * size, current * size) };
}

/**
 * A sortable, paged table with a header that stays in view while the body scrolls, and a
 * compact density for long queues. Sort state is announced through aria-sort and the
 * button's name; the page change is announced in a status line.
 */
export function DataTable<Row>({
  caption,
  columns,
  rows,
  rowKey,
  pageSize = 10,
  initialSort,
  empty,
}: {
  caption: string;
  columns: Column<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  pageSize?: number;
  initialSort?: { column: string; direction: SortDirection };
  empty: string;
}) {
  const [sort, setSort] = useState(initialSort ?? null);
  const [page, setPage] = useState(1);
  const [compact, setCompact] = useState(false);
  const sorted = useMemo(() => {
    if (!sort) return [...rows];
    const column = columns.find((c) => c.id === sort.column);
    return column?.sortValue ? sortRows(rows, column.sortValue, sort.direction) : [...rows];
  }, [rows, columns, sort]);
  const view = pageOf(sorted, page, pageSize);

  const toggle = (id: string) => {
    setSort((prev) =>
      prev?.column === id
        ? { column: id, direction: prev.direction === 'ascending' ? 'descending' : 'ascending' }
        : { column: id, direction: 'ascending' },
    );
    setPage(1);
  };

  return (
    <div className={compact ? 'data-table compact' : 'data-table'}>
      <div className="data-table-tools">
        <button
          type="button"
          className="button secondary"
          aria-pressed={compact}
          onClick={() => setCompact((c) => !c)}
        >
          {t('Compact rows')}
        </button>
      </div>
      {/* The sticky header already covers rows that scroll under it, so no fade here. */}
      <div className="data-table-region" role="region" aria-label={caption} tabIndex={0}>
        <table>
          <caption className="visually-hidden">{caption}</caption>
          <thead>
            <tr>
              {columns.map((column) => {
                const active = sort?.column === column.id ? sort.direction : undefined;
                return (
                  <th
                    key={column.id}
                    scope="col"
                    aria-sort={column.sortValue ? (active ?? 'none') : undefined}
                    className={column.align === 'end' ? 'end' : undefined}
                  >
                    {column.sortValue ? (
                      <button type="button" onClick={() => toggle(column.id)}>
                        {column.header}
                        {active === 'ascending' ? (
                          <ChevronUp size={14} aria-hidden="true" />
                        ) : active === 'descending' ? (
                          <ChevronDown size={14} aria-hidden="true" />
                        ) : (
                          <ChevronsUpDown size={14} aria-hidden="true" />
                        )}
                      </button>
                    ) : (
                      column.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {view.rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="data-table-empty">
                  {empty}
                </td>
              </tr>
            ) : (
              view.rows.map((row) => (
                <tr key={rowKey(row)}>
                  {columns.map((column) => (
                    <td key={column.id} className={column.align === 'end' ? 'end' : undefined}>
                      {column.cell(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {view.pages > 1 && (
        <nav className="pager" aria-label={t('Pages')}>
          <button
            type="button"
            className="button secondary"
            disabled={view.page === 1}
            onClick={() => setPage(view.page - 1)}
          >
            {t('Previous page')}
          </button>
          <span role="status">
            {t('Page {n} of {total}')
              .replace('{n}', String(view.page))
              .replace('{total}', String(view.pages))}
          </span>
          <button
            type="button"
            className="button secondary"
            disabled={view.page === view.pages}
            onClick={() => setPage(view.page + 1)}
          >
            {t('Next page')}
          </button>
        </nav>
      )}
    </div>
  );
}

/**
 * Placeholder blocks while a panel loads. One status line names what is loading; the
 * blocks are decorative and only shimmer when the reader allows motion.
 */
export function Skeleton({ label, lines = 3 }: { label: string; lines?: number }) {
  return (
    <div className="skeleton" role="status">
      <span className="visually-hidden">{label}</span>
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="skeleton-line" aria-hidden="true" />
      ))}
    </div>
  );
}

/** Fade strength for a scroll offset: 0 at the top, 1 after the first 24px. */
export const fadeOpacity = (scrollTop: number) => Math.min(1, Math.max(0, scrollTop / 24));

/**
 * A keyboard-scrollable region whose top edge fades into the surface once scrolled, so
 * rows slide under the header instead of being cut. Headers stay outside the region.
 */
export function ScrollFade({
  label,
  maxHeight,
  children,
}: {
  label: string;
  maxHeight: string;
  children: ReactNode;
}) {
  const [opacity, setOpacity] = useState(0);
  const onScroll = (event: UIEvent<HTMLDivElement>) =>
    setOpacity(fadeOpacity(event.currentTarget.scrollTop));
  return (
    <div className="scroll-fade">
      <div
        className="scroll-fade-region"
        role="region"
        aria-label={label}
        tabIndex={0}
        style={{ maxHeight }}
        onScroll={onScroll}
      >
        {children}
      </div>
      <span className="scroll-fade-edge" aria-hidden="true" style={{ opacity }} />
    </div>
  );
}
