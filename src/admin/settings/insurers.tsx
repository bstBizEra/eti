// Settings section "Insurer partners and portals". Split from SettingsScreen.tsx (audit B5); see ADR-060.
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { api, ApiError, type Me } from '../../lib';
import { ErrorBox } from '../../components';
import { type AdminPendingAccessList } from '../../../shared/admin';
import { t } from '../../i18n';
import {
  agreementStatuses,
  insurerLimit,
  insurerStatuses,
  logoMaxBytes,
  newInsurerPartner,
  type InsurerPartner,
  type InsurerPartners,
  type InsurerPortal,
  type InsurerPortalList,
  type SettingAsset,
} from '../../../shared/settings';
import { FieldsProps } from './common';

const statusLabels: Record<InsurerPartner['status'], string> = {
  onboarding: 'Onboarding',
  active: 'Active',
  suspended: 'Suspended',
};

const agreementLabels: Record<InsurerPartner['agreement']['status'], string> = {
  none: 'No agreement',
  negotiating: 'Negotiating',
  signed: 'Signed',
  expired: 'Expired',
};

const assetUrl = (sha: string) => `/api/v1/settings/assets/${sha}`;

export function InsurersView({ value }: { value: InsurerPartners }) {
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Insurer partners')}>
      <table className="admin-table">
        <thead>
          <tr>
            <th scope="col">{t('Insurer')}</th>
            <th scope="col">{t('Status')}</th>
            <th scope="col">{t('Contacts')}</th>
            <th scope="col">{t('Agreement')}</th>
          </tr>
        </thead>
        <tbody>
          {value.insurers.map((p) => (
            <tr key={p.id}>
              <th scope="row">
                <span className="settings-insurer">
                  {p.logo ? (
                    <img src={assetUrl(p.logo)} alt="" width={32} height={32} />
                  ) : (
                    <span className="settings-mark" aria-hidden="true">
                      {p.mark}
                    </span>
                  )}
                  <span>
                    {p.name.en}
                    {p.name.lo && (
                      <span className="muted" lang="lo">
                        {' '}
                        · {p.name.lo}
                      </span>
                    )}
                    <div className="muted settings-mono">{p.id}</div>
                  </span>
                </span>
              </th>
              <td>
                {t(statusLabels[p.status])}
                {p.synthetic && <div className="muted">{t('Synthetic placeholder')}</div>}
                {!p.tenantId && <div className="muted">{t('No portal yet')}</div>}
              </td>
              <td>
                {[p.hotline, p.claimsEmail, p.website].filter(Boolean).join(' · ') || (
                  <span className="muted">{t('Not set')}</span>
                )}
              </td>
              <td>
                {t(agreementLabels[p.agreement.status])}
                {p.agreement.reference && <div className="muted">{p.agreement.reference}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function InsurersFields({ body: raw, setBody, issues, me }: FieldsProps & { me: Me }) {
  const body = raw as InsurerPartners;
  const id = useId();
  const [portals, setPortals] = useState<InsurerPortal[]>([]),
    [error, setError] = useState<ApiError | null>(null),
    [newName, setNewName] = useState(''),
    [busy, setBusy] = useState('');
  useEffect(() => {
    api<InsurerPortalList>('/admin/settings/portals', me)
      .then((r) => setPortals(r.items))
      .catch((e) => setError(e instanceof ApiError ? e : new ApiError(0, String(e))));
  }, [me.userId, me.tenantId]);
  const update = (i: number, patch: Partial<InsurerPartner>) =>
    setBody({
      insurers: body.insurers.map((p, n) => (n === i ? { ...p, ...patch } : p)),
    } as InsurerPartners);
  const issue = (i: number, path: string) => issues.get(`insurers.${i}.${path}`);
  const err = (i: number, path: string) => {
    const message = issue(i, path);
    return message ? (
      <small id={`${id}-${i}-${path}`} className="field-error">
        {t(message)}
      </small>
    ) : null;
  };
  const aria = (i: number, path: string) => ({
    'aria-invalid': !!issue(i, path) || undefined,
    'aria-describedby': issue(i, path) ? `${id}-${i}-${path}` : undefined,
  });
  async function createPortal(i: number, name: string) {
    setBusy(`portal-${i}`);
    setError(null);
    try {
      const created = await api<InsurerPortal>('/admin/settings/portals', me, 'POST', { name });
      setPortals((list) => [...list, created]);
      update(i, { tenantId: created.id });
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
    } finally {
      setBusy('');
    }
  }
  async function uploadLogo(i: number, file: File | undefined) {
    if (!file) return;
    setError(null);
    if (file.size > logoMaxBytes) {
      setError(new ApiError(422, t('Use an image of at most 150 KB.')));
      return;
    }
    setBusy(`logo-${i}`);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      const asset = await api<SettingAsset>('/admin/settings/assets', me, 'POST', {
        dataBase64: btoa(binary),
      });
      update(i, { logo: asset.sha256 });
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
    } finally {
      setBusy('');
    }
  }
  const addInsurer = () => {
    const name = newName.trim();
    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'insurer';
    const base = /^[a-z]/.test(slug) ? slug : `i-${slug}`.slice(0, 40);
    let unique = base,
      n = 2;
    while (body.insurers.some((p) => p.id === unique)) unique = `${base.slice(0, 36)}-${n++}`;
    const mark =
      name
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 2)
        .toUpperCase() || 'I';
    setBody({ insurers: [...body.insurers, newInsurerPartner(unique, name, mark)] });
    setNewName('');
  };
  const text = (
    i: number,
    path: string,
    label: string,
    value: string | null,
    set: (v: string) => void,
    type = 'text',
  ) => (
    <label className="field">
      <span>{t(label)}</span>
      <input
        type={type}
        value={value ?? ''}
        {...aria(i, path)}
        onChange={(e) => set(e.target.value)}
      />
      {err(i, path)}
    </label>
  );
  const pair = (
    i: number,
    key: 'address' | 'refundTerms' | 'claimTerms',
    label: string,
    max: number,
  ) => {
    const p = body.insurers[i];
    return (
      <fieldset className="settings-pair">
        <legend>{t(label)}</legend>
        {(['en', 'lo'] as const).map((lang) => (
          <label className="field" key={lang}>
            <span>{lang === 'en' ? t('English') : t('Lao')}</span>
            <textarea
              rows={2}
              lang={lang}
              maxLength={max}
              value={p[key][lang] ?? ''}
              {...aria(i, `${key}.${lang}`)}
              onChange={(e) => update(i, { [key]: { ...p[key], [lang]: e.target.value } })}
            />
            {err(i, `${key}.${lang}`)}
          </label>
        ))}
      </fieldset>
    );
  };
  return (
    <>
      <ErrorBox error={error} clear={() => setError(null)} />
      {body.insurers.map((p, i) => {
        const portal = portals.find((x) => x.id === p.tenantId);
        return (
          <fieldset className="settings-provider" key={p.id}>
            <legend>
              {p.name.en || p.id} <span className="muted settings-mono">· {p.id}</span>
            </legend>
            {p.synthetic && (
              <p className="fineprint">
                {t('Synthetic placeholder: no real insurer, agreement or cover.')}
              </p>
            )}
            {text(i, 'name.en', 'Name (English)', p.name.en, (v) =>
              update(i, { name: { ...p.name, en: v } }),
            )}
            {text(i, 'name.lo', 'Name (Lao)', p.name.lo, (v) =>
              update(i, { name: { ...p.name, lo: v } }),
            )}
            {text(i, 'mark', 'Short mark (1 to 3 letters)', p.mark, (v) => update(i, { mark: v }))}
            <label className="field">
              <span>{t('Status')}</span>
              <select
                value={p.status}
                {...aria(i, 'status')}
                onChange={(e) => update(i, { status: e.target.value as InsurerPartner['status'] })}
              >
                {insurerStatuses.map((s) => (
                  <option key={s} value={s}>
                    {t(statusLabels[s])}
                  </option>
                ))}
              </select>
            </label>
            <div className="settings-portal">
              <label className="field">
                <span>{t('Portal (insurer workspace)')}</span>
                <select
                  value={p.tenantId ?? ''}
                  {...aria(i, 'tenantId')}
                  onChange={(e) => update(i, { tenantId: e.target.value || null })}
                >
                  <option value="">{t('No portal yet')}</option>
                  {portals.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                  {p.tenantId && !portal && <option value={p.tenantId}>{p.tenantId}</option>}
                </select>
                {err(i, 'tenantId')}
              </label>
              {portal && (
                <p className="fineprint">
                  {portal.members} {t('insurer members')}.{' '}
                  {t('Give people access under Insurer portals below.')}
                </p>
              )}
              {!p.tenantId && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={!!busy || p.name.en.trim().length < 2}
                  onClick={() => void createPortal(i, p.name.en.trim())}
                >
                  <Plus size={16} /> {t('Create portal for')} {p.name.en}
                </button>
              )}
            </div>
            <div className="settings-logo">
              {p.logo ? (
                <img src={assetUrl(p.logo)} alt={`${p.name.en} ${t('logo')}`} height={48} />
              ) : (
                <span className="settings-mark" aria-hidden="true">
                  {p.mark}
                </span>
              )}
              <label className="field">
                <span>{t('Logo (PNG, JPEG or WebP, at most 150 KB)')}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={!!busy}
                  onChange={(e) => void uploadLogo(i, e.target.files?.[0])}
                />
              </label>
              {p.logo && (
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => update(i, { logo: null })}
                >
                  {t('Remove logo')}
                </button>
              )}
            </div>
            {text(
              i,
              'hotline',
              'Insurer hotline',
              p.hotline,
              (v) => update(i, { hotline: v }),
              'tel',
            )}
            {text(
              i,
              'claimsEmail',
              'Claims email',
              p.claimsEmail,
              (v) => update(i, { claimsEmail: v }),
              'email',
            )}
            {text(i, 'website', 'Website', p.website, (v) => update(i, { website: v }), 'url')}
            {pair(i, 'address', 'Address', 300)}
            {text(
              i,
              'dataProtectionEmail',
              'Data protection email',
              p.dataProtectionEmail,
              (v) => update(i, { dataProtectionEmail: v }),
              'email',
            )}
            <fieldset className="settings-pair">
              <legend>{t('Partner contact (console only)')}</legend>
              {text(i, 'contactPerson.name', 'Contact name', p.contactPerson.name, (v) =>
                update(i, { contactPerson: { ...p.contactPerson, name: v } }),
              )}
              {text(
                i,
                'contactPerson.email',
                'Contact email',
                p.contactPerson.email,
                (v) => update(i, { contactPerson: { ...p.contactPerson, email: v } }),
                'email',
              )}
              {text(
                i,
                'contactPerson.phone',
                'Contact phone',
                p.contactPerson.phone,
                (v) => update(i, { contactPerson: { ...p.contactPerson, phone: v } }),
                'tel',
              )}
            </fieldset>
            <fieldset className="settings-pair">
              <legend>{t('Partner agreement')}</legend>
              <label className="field">
                <span>{t('Agreement status')}</span>
                <select
                  value={p.agreement.status}
                  onChange={(e) =>
                    update(i, {
                      agreement: {
                        ...p.agreement,
                        status: e.target.value as InsurerPartner['agreement']['status'],
                      },
                    })
                  }
                >
                  {agreementStatuses.map((s) => (
                    <option key={s} value={s}>
                      {t(agreementLabels[s])}
                    </option>
                  ))}
                </select>
              </label>
              {text(i, 'agreement.reference', 'Agreement reference', p.agreement.reference, (v) =>
                update(i, { agreement: { ...p.agreement, reference: v } }),
              )}
              {text(
                i,
                'agreement.signedOn',
                'Signed on',
                p.agreement.signedOn,
                (v) => update(i, { agreement: { ...p.agreement, signedOn: v } }),
                'date',
              )}
            </fieldset>
            {pair(i, 'refundTerms', 'Refund terms (summary)', 500)}
            {pair(i, 'claimTerms', 'Claim terms (summary)', 500)}
            {text(
              i,
              'termsUrl',
              'Full terms (https link)',
              p.termsUrl,
              (v) => update(i, { termsUrl: v }),
              'url',
            )}
          </fieldset>
        );
      })}
      {issues.get('insurers') && <p className="field-error">{t(issues.get('insurers')!)}</p>}
      {body.insurers.length < insurerLimit && (
        <div className="settings-add">
          <label className="field">
            <span>{t('New insurer name')}</span>
            <input value={newName} maxLength={120} onChange={(e) => setNewName(e.target.value)} />
          </label>
          <button
            type="button"
            className="button secondary"
            disabled={newName.trim().length < 2}
            onClick={addInsurer}
          >
            <Plus size={16} /> {t('Add insurer')}
          </button>
        </div>
      )}
      <p className="fineprint">
        {t(
          'An insurer already on quotes cannot be removed: set it to Suspended. Only Active insurers with a portal can be chosen by travellers and agencies.',
        )}
      </p>
    </>
  );
}

/**
 * Insurer portals (insurer organisations) and who works in them. An admin gives a person who
 * signed in through the broker and has no workspace yet the insurer role in one portal.
 */
export function PortalsPanel({ me }: { me: Me }) {
  const [portals, setPortals] = useState<InsurerPortal[] | null>(null),
    [pending, setPending] = useState<AdminPendingAccessList | null>(null),
    [error, setError] = useState<ApiError | null>(null),
    [notice, setNotice] = useState(''),
    [person, setPerson] = useState(''),
    [portal, setPortal] = useState(''),
    [revision, setRevision] = useState(0);
  const admin = me.role === 'admin';
  useEffect(() => {
    const fail = (e: unknown) => setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
    api<InsurerPortalList>('/admin/settings/portals', me)
      .then((r) => setPortals(r.items))
      .catch(fail);
    if (admin)
      api<AdminPendingAccessList>('/admin/pending-access', me).then(setPending).catch(fail);
  }, [me.userId, me.tenantId, revision, admin]);
  async function grant(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice('');
    try {
      await api(`/admin/settings/portals/${portal}/members`, me, 'POST', { userId: person });
      setNotice(t('Access given. The person sees the insurer workspace at their next sign-in.'));
      setPerson('');
      setRevision((n) => n + 1);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
    }
  }
  return (
    <section className="panel admin-table-panel" aria-labelledby="settings-portals-heading">
      <h2 id="settings-portals-heading">{t('Insurer portals')}</h2>
      <ErrorBox error={error} clear={() => setError(null)} />
      <p className="admin-notice" role="status">
        {notice}
      </p>
      {!portals && !error && <p role="status">{t('Loading…')}</p>}
      {portals && (
        <div
          className="table-scroll"
          tabIndex={0}
          role="region"
          aria-label={t('Insurer portals table')}
        >
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">{t('Portal')}</th>
                <th scope="col">{t('Insurer members')}</th>
              </tr>
            </thead>
            <tbody>
              {portals.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{p.members}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {admin && pending && portals && (
        <form className="settings-add" onSubmit={grant} aria-label={t('Give portal access')}>
          <label className="field">
            <span>{t('Person waiting for access')}</span>
            <select value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="">{t('Choose')}</option>
              {pending.items.map((u) => (
                <option key={u.userId} value={u.userId}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t('Portal')}</span>
            <select value={portal} onChange={(e) => setPortal(e.target.value)}>
              <option value="">{t('Choose')}</option>
              {portals.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <button className="button secondary" disabled={!person || !portal}>
            {t('Give insurer access')}
          </button>
          {!pending.items.length && (
            <p className="fineprint">
              {t('Nobody is waiting. People appear here after their first sign-in.')}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
