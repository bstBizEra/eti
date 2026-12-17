import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ClipboardPaste, Plus, Trash2 } from 'lucide-react';
import type { Traveller } from '../../shared/contracts';
import {
  blankRosterRow,
  parseRosterText,
  rosterFieldLabel,
  rowIssue,
  type RosterField,
  type RosterIssue,
} from '../../shared/roster';
import { vientianeToday } from '../../shared/tripDates';
import { CountrySelect, Field, GenderSelect, documentNumberInput } from '../components';
import { emptyTraveller } from '../lib';
import { t } from '../i18n';
import './roster.css';

// The one roster editor (data-input review M1, 13 Dec 2026). The draft roster, group
// checkout and agency roster changes all type travellers here: the same five columns, the
// same paste parser and the same per-row check. Each incomplete row says what is wrong
// under it, and "Next incomplete traveller" jumps to it (M2).

export type ServerRosterIssue = { index: number; field: RosterField; message: string };

const PAGE = 20;

export function RosterEditor({
  rows,
  onChange,
  caption,
  disabled = false,
  requireGender = false,
  minRows = 0,
  maxRows = 1000,
  idPrefix = 'traveller',
  serverIssue = null,
  rowAction,
  actions,
}: {
  rows: Traveller[];
  onChange: (rows: Traveller[]) => void;
  /** Read by screen readers as the table's name. */
  caption: string;
  disabled?: boolean;
  /** Group payment prints gender on the ePolicy, so checkout requires it (H5). */
  requireGender?: boolean;
  /** Rows that cannot be removed below this count (checkout keeps one). */
  minRows?: number;
  maxRows?: number;
  /** Prefix of every input id: `<prefix>-<row>-<field>`. */
  idPrefix?: string;
  /** A field the server refused on save; the editor pages to it, shows it and focuses it. */
  serverIssue?: ServerRosterIssue | null;
  /** An extra control for one row, such as a passport scan. */
  rowAction?: (index: number) => ReactNode;
  /** Extra buttons beside "Add traveller", such as saved people or the CSV template. */
  actions?: ReactNode;
}) {
  const [page, setPage] = useState(0);
  const [paste, setPaste] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteErrors, setPasteErrors] = useState<
    { line: number; message: string; field?: RosterField }[]
  >([]);
  // Blank rows say nothing until the person asks where the gaps are (or saving failed).
  const [showBlank, setShowBlank] = useState(false);
  const [focus, setFocus] = useState<{ index: number; field: RosterField } | null>(null);

  const issues = useMemo(
    () =>
      rows.map((row): (RosterIssue & { blank: boolean }) | null => {
        const issue = rowIssue(row, { requireGender });
        return issue && { ...issue, blank: blankRosterRow(row) };
      }),
    [rows, requireGender],
  );
  const incomplete = issues.filter(Boolean).length;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const current = Math.min(page, pages - 1);
  const first = current * PAGE;
  const today = vientianeToday();
  const fieldId = (index: number, field: RosterField) => `${idPrefix}-${index}-${field}`;

  useEffect(() => {
    if (!serverIssue) return;
    setShowBlank(true);
    setPage(Math.floor(serverIssue.index / PAGE));
    setFocus({ index: serverIssue.index, field: serverIssue.field });
  }, [serverIssue]);
  useEffect(() => {
    if (!focus || Math.floor(focus.index / PAGE) !== current) return;
    const input = document.getElementById(fieldId(focus.index, focus.field));
    input?.focus();
    input?.scrollIntoView({ block: 'center' });
    setFocus(null);
  }, [focus, current]);

  const set = (index: number, patch: Partial<Traveller>) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const goTo = (index: number, field: RosterField) => {
    setPage(Math.floor(index / PAGE));
    setFocus({ index, field });
  };
  const nextIncomplete = () => {
    setShowBlank(true);
    // The first incomplete row after the one in focus, wrapping round to the top.
    const active = /^.+-(\d+)-[a-zA-Z]+$/.exec(document.activeElement?.id ?? '');
    const from = active ? Number(active[1]) + 1 : 0;
    const order = [...rows.keys()].map((n) => (from + n) % rows.length);
    const index = order.find((i) => issues[i]);
    if (index !== undefined) goTo(index, issues[index]!.field);
  };

  return (
    <div className="roster-editor">
      {serverIssue && (
        <p id={`${idPrefix}-error`} className="error" role="alert">
          {t('Traveller')} {serverIssue.index + 1} · {t(rosterFieldLabel[serverIssue.field])}:{' '}
          {serverIssue.message}
        </p>
      )}
      <p className="muted roster-status" role="status">
        <span>
          {rows.length} {t(rows.length === 1 ? 'traveller' : 'travellers')}
          {incomplete > 0 && ` · ${incomplete} ${t('to complete')}`}
        </span>
        {incomplete > 0 && (
          <button type="button" className="text-link" onClick={nextIncomplete}>
            {t('Next incomplete traveller')}
          </button>
        )}
      </p>
      <div className="table-scroll">
        <table className="roster-table">
          <caption className="visually-hidden">{caption}</caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">{t('Full name')}</th>
              <th scope="col">{t('Nationality')}</th>
              <th scope="col">{t('Gender')}</th>
              <th scope="col">{t('Date of birth')}</th>
              <th scope="col">{t('Travel document number')}</th>
              <th scope="col">
                <span className="visually-hidden">{t('Actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(first, first + PAGE).map((row, offset) => {
              const i = first + offset;
              const issue = issues[i];
              const shown =
                serverIssue?.index === i
                  ? { field: serverIssue.field, message: serverIssue.message, server: true }
                  : issue && (!issue.blank || showBlank)
                    ? { field: issue.field, message: issue.message, server: false }
                    : null;
              const reasonId = `${idPrefix}-${i}-reason`;
              const attrs = (field: RosterField) => ({
                id: fieldId(i, field),
                'aria-label': `${t(rosterFieldLabel[field])} ${i + 1}`,
                ...(shown?.field === field
                  ? {
                      'aria-invalid': true as const,
                      'aria-describedby': shown.server ? `${idPrefix}-error` : reasonId,
                    }
                  : {}),
              });
              return [
                <tr
                  key={i}
                  data-invalid={issue ? true : undefined}
                  className={shown && !shown.server ? 'has-reason' : undefined}
                >
                  <td>
                    <span className="roster-row-num">{t('Traveller')} </span>
                    {i + 1}
                  </td>
                  <td data-label={t('Full name')}>
                    <input
                      {...attrs('name')}
                      value={row.name}
                      disabled={disabled}
                      maxLength={160}
                      autoComplete="off"
                      onChange={(e) => set(i, { name: e.target.value })}
                    />
                  </td>
                  <td data-label={t('Nationality')}>
                    <CountrySelect
                      {...attrs('nationality')}
                      value={row.nationality.toUpperCase()}
                      disabled={disabled}
                      onChange={(code) => set(i, { nationality: code })}
                    />
                  </td>
                  <td data-label={t('Gender')}>
                    <GenderSelect
                      {...attrs('gender')}
                      value={row.gender}
                      disabled={disabled}
                      onChange={(gender) => set(i, { gender })}
                    />
                  </td>
                  <td data-label={t('Date of birth')}>
                    <input
                      {...attrs('birthDate')}
                      type="date"
                      value={row.birthDate}
                      min="1900-01-01"
                      max={today}
                      disabled={disabled}
                      onChange={(e) => set(i, { birthDate: e.target.value })}
                    />
                  </td>
                  <td data-label={t('Travel document number')}>
                    <input
                      {...attrs('documentNumber')}
                      value={row.documentNumber}
                      disabled={disabled}
                      maxLength={40}
                      autoComplete="off"
                      autoCapitalize="characters"
                      onChange={(e) =>
                        set(i, { documentNumber: documentNumberInput(e.target.value) })
                      }
                    />
                  </td>
                  <td className="roster-row-actions-cell">
                    <div className="roster-row-actions">
                      {rowAction?.(i)}
                      <button
                        type="button"
                        className="icon-button"
                        disabled={disabled || rows.length <= minRows}
                        aria-label={`${t('Remove traveller')} ${i + 1}`}
                        onClick={() => onChange(rows.filter((_, j) => j !== i))}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </td>
                </tr>,
                shown && !shown.server ? (
                  <tr key={`${i}-reason`} className="roster-reason-row">
                    <td colSpan={7} id={reasonId} className="roster-reason">
                      {t(rosterFieldLabel[shown.field])}: {t(shown.message)}
                    </td>
                  </tr>
                ) : null,
              ];
            })}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <nav className="page-controls traveller-pages" aria-label={t('Traveller pages')}>
          <span className="list-count">
            {t('Travellers')} {first + 1}–{Math.min(first + PAGE, rows.length)} {t('of')}{' '}
            {rows.length}
          </span>
          <select
            aria-label={t('Traveller page')}
            value={current}
            onChange={(e) => setPage(Number(e.target.value))}
          >
            {Array.from({ length: pages }, (_, n) => (
              <option value={n} key={n}>
                {t('Page')} {n + 1} {t('of')} {pages}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="button secondary"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            {t('Previous travellers')}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={current >= pages - 1}
            onClick={() => setPage(current + 1)}
          >
            {t('Next travellers')}
          </button>
        </nav>
      )}
      <div className="roster-actions">
        <button
          type="button"
          className="button secondary"
          disabled={disabled || rows.length >= maxRows}
          onClick={() => {
            onChange([...rows, emptyTraveller()]);
            goTo(rows.length, 'name');
          }}
        >
          <Plus size={16} /> {t('Add traveller')}
        </button>
        <button
          type="button"
          className="button secondary"
          aria-expanded={pasteOpen}
          disabled={disabled}
          onClick={() => setPasteOpen(!pasteOpen)}
        >
          <ClipboardPaste size={16} /> {t('Paste from a spreadsheet')}
        </button>
        {actions}
      </div>
      {pasteOpen && (
        <div className="roster-paste">
          <Field
            label={t('Rows to add')}
            hint={t(
              'One traveller per line: full name, nationality (LA), date of birth (YYYY-MM-DD), document number, gender (M, F or X). Tabs or commas.',
            )}
          >
            <textarea rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} />
          </Field>
          <button
            type="button"
            className="button secondary"
            disabled={!paste.trim()}
            onClick={() => {
              const parsed = parseRosterText(paste, maxRows - rows.length);
              // Untouched blank rows give way to the pasted ones.
              const kept = rows.filter((row) => !blankRosterRow(row));
              const next = [...kept, ...parsed.travellers];
              onChange(next.length ? next : rows);
              setPasteErrors(parsed.errors);
              if (!parsed.errors.length) {
                setPaste('');
                setPasteOpen(false);
              }
            }}
          >
            {t('Add pasted rows')}
          </button>
          {pasteErrors.length > 0 && (
            <ul className="validation-list" role="alert">
              {pasteErrors.slice(0, 10).map((e) => (
                <li key={e.line}>
                  {t('Line')} {e.line}:{' '}
                  {e.field ? `${t(rosterFieldLabel[e.field])}: ${t(e.message)}` : t(e.message)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
