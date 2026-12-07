// Government oversight dashboard (ADR-058). A lazy chunk: only a gov_* account with the
// `gov.dashboard` flag on downloads it. Counts only, scoped by the officer's jurisdiction:
// no name, document, case reference or traveller row ever reaches this screen. Desktop
// first, but every block stacks and the wide table scrolls inside its own box on a phone.
import { useEffect, useState } from 'react';
import { Download, Globe2, LogOut, ShieldCheck } from 'lucide-react';
import { api, ApiError, type Me } from '../lib';
import { Brand, ErrorBox } from '../components';
import { t } from '../i18n';
import {
  areaMetrics,
  type AreaMetric,
  type GovArea,
  type GovCount,
  type GovDashboard as Dashboard,
  type GovMetric,
  type GovName,
} from '../../shared/govDashboard';
import './gov.css';

const metricLabels: Record<GovMetric, string> = {
  insured_travellers: 'Insured travellers',
  individual_travellers: 'Individual travellers',
  group_travellers: 'Travellers in group tours',
  traveller_nights: 'Traveller nights',
  group_tours_approved: 'Group tours approved',
  hospital_visits: 'Hospital visits by travellers',
  sos_cases: 'SOS cases',
  border_crossings: 'Border crossings',
};
const metricHints: Partial<Record<GovMetric, string>> = {
  insured_travellers: 'Cancelled policies are not counted',
  individual_travellers: 'Bought their own policy',
  group_travellers: 'Insured through a tour agency',
  sos_cases: 'All drills until the SOS desk is staffed',
  group_tours_approved: 'Demonstration approvals, not permits',
};
const levelLabels = {
  national: 'National',
  province: 'Province',
  district: 'District',
} as const;
const roleLabels: Record<Dashboard['role'], string> = {
  gov_ministry: 'Ministry',
  gov_department: 'Department',
  gov_province: 'Province office',
  gov_district: 'District office',
};

type Selection = { period?: string; province?: string; district?: string };

const queryFor = (s: Selection) => {
  const q = new URLSearchParams();
  if (s.period) q.set('period', s.period);
  if (s.district) q.set('district', s.district);
  else if (s.province) q.set('province', s.province);
  const text = q.toString();
  return text ? `?${text}` : '';
};
const selectionFor = (area: GovArea, period?: string): Selection =>
  area.level === 'district'
    ? { period, district: area.districtId ?? undefined }
    : area.level === 'province'
      ? { period, province: area.provinceId ?? undefined }
      : { period };

export function GovDashboard({
  me,
  lao,
  onToggleLanguage,
  onSignOut,
}: {
  me: Me;
  lao: boolean;
  onToggleLanguage: () => void;
  onSignOut: () => void;
}) {
  const [selection, setSelection] = useState<Selection>({});
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const lang = lao ? 'lo' : 'en';
  const name = (n: GovName) => (lao ? n.lo : n.en);
  const number = (v: number) => v.toLocaleString('en-US');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    api<Dashboard>(`/gov/dashboard${queryFor(selection)}`, me, 'GET', undefined, controller.signal)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setError(
          e instanceof ApiError
            ? e
            : new ApiError(0, t('The dashboard could not be loaded. Try again.')),
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [me, selection]);

  const month = (p: string) =>
    new Intl.DateTimeFormat(lao ? 'lo-LA' : 'en-GB', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(p + '-01T00:00:00Z'));
  const shortMonth = (p: string) =>
    new Intl.DateTimeFormat(lao ? 'lo-LA' : 'en-GB', {
      month: 'short',
      timeZone: 'UTC',
    }).format(new Date(p + '-01T00:00:00Z'));

  const withheldText = (c: GovCount) =>
    c.withheld === 'small'
      ? t('Fewer than {n}, hidden to protect privacy').replace('{n}', String(data?.minCell ?? 5))
      : t('Hidden so that a small count cannot be worked out from the total');
  const Count = ({ c }: { c: GovCount }) =>
    c.value !== null ? (
      <>{number(c.value)}</>
    ) : (
      <abbr className="gov-withheld" title={withheldText(c)}>
        <span aria-hidden="true">{c.withheld === 'small' ? `<${data?.minCell ?? 5}` : '—'}</span>
        <span className="visually-hidden">{withheldText(c)}</span>
      </abbr>
    );

  const open = (area: GovArea) => setSelection(selectionFor(area, data?.period ?? undefined));

  function exportCsv() {
    if (!data || !data.period) return;
    const cell = (c: GovCount) =>
      c.value !== null ? String(c.value) : c.withheld === 'small' ? `<${data.minCell}` : 'hidden';
    const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const lines = [
      ['area', ...areaMetrics].join(','),
      [quote(name(data.area.name)), ...areaMetrics.map((m) => cell(data.totals[m]))].join(','),
      ...data.breakdown.map((r) =>
        [quote(name(r.name)), ...areaMetrics.map((m) => cell(r.counts[m]))].join(','),
      ),
      '',
      'checkpoint,border_crossings',
      ...data.checkpoints.map((c) => `${quote(name(c.name))},${cell(c.count)}`),
      '',
      quote(
        (data.source === 'activity_rollup'
          ? 'Counts from eTravel demonstration records (ADR-070). '
          : 'Synthetic sample counts (ADR-058). ') +
          'Not official statistics. Counts under ' +
          data.minCell +
          ' are withheld.',
      ),
    ];
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `etravel-gov-${data.area.level}-${data.area.districtId ?? data.area.provinceId ?? 'la'}-${data.period}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const maxOf = (values: (number | null)[]) => Math.max(1, ...values.map((v) => v ?? 0));
  const breakdownMax = data
    ? maxOf(data.breakdown.map((r) => r.counts.insured_travellers.value))
    : 1;
  const checkpointMax = data ? maxOf(data.checkpoints.map((c) => c.count.value)) : 1;
  const trendMax = data ? maxOf(data.trend.map((p) => p.count.value)) : 1;
  const childLevel = data?.area.level === 'national' ? 'Province' : 'District';

  return (
    <div className="gov-app" data-portal="gov" lang={lang}>
      <header className="gov-top">
        <div className="gov-top-brand">
          <Brand />
          <strong>{t('Government')}</strong>
          {data && (
            <span className="gov-scope">
              {t(roleLabels[data.role])} · {name(data.homes[0]?.name ?? data.area.name)}
            </span>
          )}
        </div>
        <div className="gov-top-actions">
          <span className="gov-badge gov-badge-safe">
            <ShieldCheck size={14} aria-hidden="true" /> {t('Counts only · no traveller records')}
          </span>
          <span className="gov-badge gov-badge-demo">
            {data?.source === 'activity_rollup'
              ? t('From eTravel records · demonstration')
              : t('Synthetic sample data')}
          </span>
          <button
            type="button"
            className="language-button"
            aria-label={`Switch language: ${lao ? 'English' : 'ພາສາລາວ'}`}
            aria-pressed={lao}
            title="Lao wording is a draft pending review by a Lao speaker"
            onClick={onToggleLanguage}
          >
            <Globe2 size={16} aria-hidden="true" />
            <span lang={lao ? 'en' : 'lo'}>{lao ? 'EN' : 'ລາວ'}</span>
          </button>
          <button type="button" className="button secondary gov-signout" onClick={onSignOut}>
            <LogOut size={16} aria-hidden="true" /> {t('Sign out')}
          </button>
        </div>
      </header>

      <main className="gov-main" id="main-content" tabIndex={-1}>
        <div className="gov-heading">
          <div>
            <h1>
              {data
                ? t('Insured travel in {area}').replace('{area}', name(data.area.name))
                : t('Government oversight')}
            </h1>
            <p className="gov-sub">
              {data?.period ? month(data.period) : ''}
              {data?.period ? ' · ' : ''}
              {t('Counts under {n} are hidden').replace('{n}', String(data?.minCell ?? 5))}
              {data?.refreshedAt && (
                <>
                  {' · '}
                  {t('Updated {when}').replace(
                    '{when}',
                    new Intl.DateTimeFormat(lao ? 'lo-LA' : 'en-GB', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                      timeZone: 'Asia/Vientiane',
                    }).format(new Date(data.refreshedAt)),
                  )}
                </>
              )}
            </p>
          </div>
          {data && (
            <div className="gov-controls">
              {data.homes.length > 1 && (
                <label className="gov-field">
                  <span>{t('Assigned area')}</span>
                  <select
                    value={
                      data.homes.findIndex(
                        (h) =>
                          h.provinceId === data.trail[0]?.provinceId &&
                          h.districtId === data.trail[0]?.districtId,
                      ) + ''
                    }
                    onChange={(e) => open(data.homes[Number(e.target.value)])}
                  >
                    {data.homes.map((h, i) => (
                      <option key={`${h.level}:${h.provinceId}:${h.districtId}`} value={i}>
                        {t(levelLabels[h.level])}: {name(h.name)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {data.periods.length > 0 && (
                <label className="gov-field">
                  <span>{t('Month')}</span>
                  <select
                    value={data.period ?? ''}
                    onChange={(e) =>
                      setSelection({ ...selectionFor(data.area), period: e.target.value })
                    }
                  >
                    {data.periods.map((p) => (
                      <option key={p} value={p}>
                        {month(p)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                type="button"
                className="button secondary"
                onClick={exportCsv}
                disabled={!data.period}
              >
                <Download size={16} aria-hidden="true" /> {t('Download counts (CSV)')}
              </button>
            </div>
          )}
        </div>

        {data && (
          <nav aria-label={t('Area')} className="gov-trail">
            <ol>
              {data.trail.map((a, i) => (
                <li key={`${a.level}:${a.provinceId}:${a.districtId}`}>
                  {i < data.trail.length - 1 ? (
                    <button type="button" className="link-button" onClick={() => open(a)}>
                      {name(a.name)}
                    </button>
                  ) : (
                    <span aria-current="page">{name(a.name)}</span>
                  )}
                </li>
              ))}
            </ol>
          </nav>
        )}

        <ErrorBox error={error} clear={() => setError(null)} />
        {loading && !data && (
          <p role="status" className="gov-sub">
            {t('Loading…')}
          </p>
        )}

        {data && !data.period && (
          <p className="gov-empty">{t('No counts have been published for this area yet.')}</p>
        )}

        {data?.period && (
          <>
            <section aria-label={t('Totals')} className="gov-kpis" aria-busy={loading}>
              {([...areaMetrics, 'border_crossings'] as GovMetric[]).map((m) => (
                <div className="gov-kpi" key={m}>
                  <span className="gov-kpi-label">{t(metricLabels[m])}</span>
                  <strong className="gov-kpi-value">
                    <Count c={data.totals[m]} />
                  </strong>
                  {metricHints[m] && <span className="gov-kpi-hint">{t(metricHints[m]!)}</span>}
                </div>
              ))}
            </section>

            <div className="gov-panels">
              <section className="gov-panel" aria-labelledby="gov-trend">
                <h2 id="gov-trend">{t('Insured travellers by month')}</h2>
                <ol className="gov-trend">
                  {data.trend.map((p) => (
                    <li key={p.period}>
                      <span className="gov-trend-bar-box" aria-hidden="true">
                        <span
                          className="gov-trend-bar"
                          style={{ height: `${((p.count.value ?? 0) / trendMax) * 100}%` }}
                        />
                      </span>
                      <span className="gov-trend-value">
                        <Count c={p.count} />
                      </span>
                      <span className="gov-trend-month">
                        <span aria-hidden="true">{shortMonth(p.period)}</span>
                        <span className="visually-hidden">{month(p.period)}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </section>

              <section className="gov-panel" aria-labelledby="gov-checkpoints">
                <h2 id="gov-checkpoints">{t('Border crossings by checkpoint')}</h2>
                {data.checkpoints.length ? (
                  <ul className="gov-bars">
                    {data.checkpoints.map((c) => (
                      <li key={c.code}>
                        <span className="gov-bar-label">{name(c.name)}</span>
                        <span className="gov-bar-track" aria-hidden="true">
                          <span
                            className="gov-bar gov-bar-alt"
                            style={{ width: `${((c.count.value ?? 0) / checkpointMax) * 100}%` }}
                          />
                        </span>
                        <span className="gov-bar-value">
                          <Count c={c.count} />
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="gov-sub">{t('No checkpoint in this area.')}</p>
                )}
              </section>
            </div>

            {data.area.level !== 'district' && (
              <section className="gov-panel" aria-labelledby="gov-breakdown">
                <h2 id="gov-breakdown">
                  {t(data.area.level === 'national' ? 'By province' : 'By district')}
                </h2>
                <div
                  className="gov-table-box"
                  tabIndex={0}
                  role="region"
                  aria-labelledby="gov-breakdown"
                >
                  <table className="gov-table">
                    <thead>
                      <tr>
                        <th scope="col">{t(childLevel)}</th>
                        {areaMetrics.map((m) => (
                          <th scope="col" key={m}>
                            {t(metricLabels[m])}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.breakdown.map((r) => (
                        <tr key={r.code}>
                          <th scope="row">
                            {r.canOpen ? (
                              <button
                                type="button"
                                className="link-button"
                                onClick={() =>
                                  setSelection(
                                    data.area.level === 'national'
                                      ? { period: data.period ?? undefined, province: r.code }
                                      : { period: data.period ?? undefined, district: r.code },
                                  )
                                }
                              >
                                {name(r.name)}
                              </button>
                            ) : (
                              name(r.name)
                            )}
                            <span className="gov-row-bar" aria-hidden="true">
                              <span
                                style={{
                                  width: `${((r.counts.insured_travellers.value ?? 0) / breakdownMax) * 100}%`,
                                }}
                              />
                            </span>
                          </th>
                          {areaMetrics.map((m: AreaMetric) => (
                            <td key={m}>
                              <Count c={r.counts[m]} />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}

        <p className="gov-note">
          {t(
            'This view reads counts only, filtered by the area your account is assigned. No name, passport or case reference reaches this dashboard. Figures are synthetic samples for review and are not official statistics.',
          )}
        </p>
      </main>
    </div>
  );
}
