// Settings "System" tab: read-only runtime facts. Split from SettingsScreen.tsx (audit B5); see ADR-060.
import { useEffect, useState } from 'react';
import { api, ApiError, type Me } from '../../lib';
import { ErrorBox } from '../../components';
import { t } from '../../i18n';
import { type SettingsSystem } from '../../../shared/settings';

export function SystemSection({ me }: { me: Me }) {
  const [data, setData] = useState<SettingsSystem | null>(null),
    [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    api<SettingsSystem>('/admin/settings/system', me, 'GET', undefined, abort.signal)
      .then(setData)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
      });
    return () => abort.abort();
  }, [me.userId, me.tenantId]);
  return (
    <>
      <ErrorBox error={error} clear={() => setError(null)} />
      {!data && !error && <p role="status">{t('Loading…')}</p>}
      {data && (
        <>
          <section className="panel" aria-labelledby="settings-limits-heading">
            <h2 id="settings-limits-heading">{t('Fixed safety limits')}</h2>
            <p className="fineprint">{t(data.changedBy)}</p>
            <dl className="admin-facts settings-facts">
              {data.limits.map((l) => (
                <div key={l.id}>
                  <dt>{t(l.label)}</dt>
                  <dd>
                    {l.value} <span className="muted">· {l.source}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="panel admin-table-panel" aria-labelledby="settings-flags-heading">
            <h2 id="settings-flags-heading">{t('Feature flags')}</h2>
            <div
              className="table-scroll"
              tabIndex={0}
              role="region"
              aria-label={t('Feature flags table')}
            >
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">{t('Flag')}</th>
                    <th scope="col">{t('Default')}</th>
                    <th scope="col">{t('On for you')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.flags.map((f) => (
                    <tr key={f.key}>
                      <td>
                        <code>{f.key}</code>
                        <div className="muted">{f.description}</div>
                      </td>
                      <td>{f.defaultEnabled ? t('On') : t('Off')}</td>
                      <td>{f.enabledForYou ? t('On') : t('Off')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}
