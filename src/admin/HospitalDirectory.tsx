// Hospital directory screen (Wave 1 of the 13 December plan). The directory (ADR-029) had a
// write API for admin and staff but no screen, so opening hours in Lao (ADR-086) and every
// other hospital detail could only be changed with a script. Reference data only: a listing
// never says a hospital is covered or in a network.
import { useEffect, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { api, ApiError, type Me } from '../lib';
import { ErrorBox, Field, PageHeading, useLanguage } from '../components';
import { PlacePicker, useLaoReferences } from '../references';
import { t } from '../i18n';
import {
  facilityKinds,
  type DestinationPlace,
  type Facility,
  type FacilityDirectory,
  type FacilityKind,
} from '../../shared/contracts';

type Draft = {
  nameEn: string;
  nameLo: string;
  kind: FacilityKind;
  place?: DestinationPlace;
  address: string;
  phone: string;
  openingHours: string;
  openingHoursLo: string;
  emergency24h: boolean;
  latitude: string;
  longitude: string;
  insurerNetworks: string[];
  source: string;
  verifiedOn: string;
  active: boolean;
};

const empty: Draft = {
  nameEn: '',
  nameLo: '',
  kind: 'hospital',
  address: '',
  phone: '',
  openingHours: '',
  openingHoursLo: '',
  emergency24h: false,
  latitude: '',
  longitude: '',
  insurerNetworks: [],
  source: '',
  verifiedOn: '',
  active: true,
};

function draftOf(f: Facility, catalogVersion: string): Draft {
  return {
    nameEn: f.nameEn,
    nameLo: f.nameLo,
    kind: f.kind,
    place: { catalogVersion, province: f.province, district: f.district },
    address: f.address,
    phone: f.phone ?? '',
    openingHours: f.openingHours,
    openingHoursLo: f.openingHoursLo,
    emergency24h: f.emergency24h,
    latitude: f.latitude === null ? '' : String(f.latitude),
    longitude: f.longitude === null ? '' : String(f.longitude),
    insurerNetworks: f.insurerNetworks,
    source: f.source,
    verifiedOn: f.verifiedOn ?? '',
    active: f.active,
  };
}

const coordinate = (value: string) => (value.trim() === '' ? null : Number(value));

const kindLabel = (kind: FacilityKind) => t(kind === 'hospital' ? 'Hospital' : 'Clinic');

export function HospitalDirectory({ me }: { me: Me }) {
  const lang = useLanguage();
  const lo = lang === 'lo';
  const { catalog, error: catalogError } = useLaoReferences();
  const [directory, setDirectory] = useState<FacilityDirectory | null>(null);
  const [province, setProvince] = useState('');
  const [showRetired, setShowRetired] = useState(false);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    const query = new URLSearchParams({ includeInactive: String(showRetired) });
    if (province) query.set('province', province);
    api<FacilityDirectory>(`/facilities?${query}`, me, 'GET', undefined, abort.signal)
      .then(setDirectory)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e as ApiError);
      });
    return () => abort.abort();
  }, [me.tenantId, province, showRetired, reload]);

  const name = (f: Facility) => (lo ? f.nameLo : f.nameEn);
  const place = (p: { en: string; lo: string }) => (lo ? p.lo : p.en);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const d = editing.draft;
    if (!d.place) {
      setError(new ApiError(400, t('Choose the province and district.')));
      return;
    }
    const body = {
      nameEn: d.nameEn,
      nameLo: d.nameLo,
      kind: d.kind,
      provinceId: d.place.province.id,
      districtId: d.place.district.id,
      address: d.address,
      phone: d.phone.trim() === '' ? null : d.phone,
      openingHours: d.openingHours,
      openingHoursLo: d.openingHoursLo,
      emergency24h: d.emergency24h,
      latitude: coordinate(d.latitude),
      longitude: coordinate(d.longitude),
      insurerNetworks: d.insurerNetworks,
      source: d.source,
      verifiedOn: d.verifiedOn === '' ? null : d.verifiedOn,
      active: d.active,
    };
    setBusy(true);
    setError(null);
    try {
      const result = await api<Facility>(
        editing.id ? `/facilities/${editing.id}` : '/facilities',
        me,
        editing.id ? 'PUT' : 'POST',
        body,
      );
      setSaved(`${t('Saved:')} ${name(result)}`);
      setEditing(null);
      setReload((n) => n + 1);
    } catch (caught) {
      setError(caught as ApiError);
    } finally {
      setBusy(false);
    }
  }

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setEditing((current) => current && { ...current, draft: { ...current.draft, [key]: value } });

  return (
    <>
      <PageHeading
        eyebrow={t('ETRAVEL OPERATIONS')}
        title={t('Hospital directory')}
        subtitle={t(
          'Hospitals and clinics travellers see in the finder. Reference data only: a listing does not mean a hospital is covered or in a network.',
        )}
        action={
          !editing && (
            <button
              type="button"
              className="button primary"
              onClick={() => {
                setSaved('');
                setError(null);
                setEditing({ id: null, draft: empty });
              }}
            >
              <Plus size={17} /> {t('Add a hospital or clinic')}
            </button>
          )
        }
      />
      <ErrorBox error={error} clear={() => setError(null)} />
      {saved && (
        <p className="panel" role="status">
          {saved}
        </p>
      )}
      {editing && (
        <section className="panel" aria-labelledby="facility-form-heading">
          <h2 id="facility-form-heading">
            {editing.id ? t('Edit hospital or clinic') : t('Add a hospital or clinic')}
          </h2>
          <form className="facility-form" onSubmit={save}>
            <div className="form-grid">
              <Field label={t('Name in English')}>
                <input
                  required
                  maxLength={160}
                  value={editing.draft.nameEn}
                  onChange={(e) => set('nameEn', e.target.value)}
                />
              </Field>
              <Field label={t('Name in Lao')}>
                <input
                  required
                  lang="lo"
                  maxLength={160}
                  value={editing.draft.nameLo}
                  onChange={(e) => set('nameLo', e.target.value)}
                />
              </Field>
              <Field label={t('Type')}>
                <select
                  value={editing.draft.kind}
                  onChange={(e) => set('kind', e.target.value as FacilityKind)}
                >
                  {facilityKinds.map((kind) => (
                    <option key={kind} value={kind}>
                      {kindLabel(kind)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('Phone')}>
                <input
                  type="tel"
                  maxLength={24}
                  value={editing.draft.phone}
                  onChange={(e) => set('phone', e.target.value)}
                />
              </Field>
            </div>
            <PlacePicker
              key={editing.id ?? 'new'}
              title={t('Location')}
              level="district"
              required
              catalog={catalog}
              error={catalogError}
              value={editing.draft.place}
              onChange={(value) => set('place', value)}
            />
            <div className="form-grid">
              <Field label={t('Address')}>
                <input
                  maxLength={300}
                  value={editing.draft.address}
                  onChange={(e) => set('address', e.target.value)}
                />
              </Field>
              <Field label={t('Opening hours in English')}>
                <input
                  maxLength={200}
                  value={editing.draft.openingHours}
                  onChange={(e) => set('openingHours', e.target.value)}
                />
              </Field>
              <Field
                label={t('Opening hours in Lao')}
                hint={t('Leave empty to show the English line.')}
              >
                <input
                  lang="lo"
                  maxLength={200}
                  value={editing.draft.openingHoursLo}
                  onChange={(e) => set('openingHoursLo', e.target.value)}
                />
              </Field>
              <Field label={t('Latitude')} hint={t('Give both coordinates, or neither.')}>
                <input
                  inputMode="decimal"
                  value={editing.draft.latitude}
                  onChange={(e) => set('latitude', e.target.value)}
                />
              </Field>
              <Field label={t('Longitude')}>
                <input
                  inputMode="decimal"
                  value={editing.draft.longitude}
                  onChange={(e) => set('longitude', e.target.value)}
                />
              </Field>
              <Field label={t('Source')} hint={t('Where these details come from.')}>
                <input
                  required
                  maxLength={200}
                  value={editing.draft.source}
                  onChange={(e) => set('source', e.target.value)}
                />
              </Field>
              <Field label={t('Verified on')} hint={t('Leave empty while unverified.')}>
                <input
                  type="date"
                  value={editing.draft.verifiedOn}
                  onChange={(e) => set('verifiedOn', e.target.value)}
                />
              </Field>
            </div>
            <label className="check-label">
              <input
                type="checkbox"
                checked={editing.draft.emergency24h}
                onChange={(e) => set('emergency24h', e.target.checked)}
              />
              {t('24-hour emergency')}
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                checked={editing.draft.active}
                onChange={(e) => set('active', e.target.checked)}
              />
              {t('Shown to travellers')}
            </label>
            <div className="form-actions">
              <button type="button" className="button secondary" onClick={() => setEditing(null)}>
                {t('Cancel')}
              </button>
              <button className="button primary" disabled={busy}>
                {busy ? t('Saving…') : t('Save')}
              </button>
            </div>
          </form>
        </section>
      )}
      <section className="panel admin-table-panel" aria-labelledby="facilities-heading">
        <h2 id="facilities-heading">{t('Hospitals and clinics')}</h2>
        <div className="form-grid">
          <Field label={t('Province')}>
            <select value={province} onChange={(e) => setProvince(e.target.value)}>
              <option value="">{t('All provinces')}</option>
              {directory?.provinces.map((p) => (
                <option key={p.id} value={p.id}>
                  {place(p)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <label className="check-label">
          <input
            type="checkbox"
            checked={showRetired}
            onChange={(e) => setShowRetired(e.target.checked)}
          />
          {t('Show hidden entries')}
        </label>
        {!directory ? (
          <p role="status">{t('Loading…')}</p>
        ) : directory.items.length === 0 ? (
          <p className="muted">{t('No hospitals or clinics here yet.')}</p>
        ) : (
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label={t('Hospital directory table')}
          >
            <table className="admin-table directory-table">
              <thead>
                <tr>
                  <th scope="col">{t('Name')}</th>
                  <th scope="col">{t('Type')}</th>
                  <th scope="col">{t('Location')}</th>
                  <th scope="col">{t('Opening hours')}</th>
                  <th scope="col">{t('Verified on')}</th>
                  <th scope="col">{t('Status')}</th>
                  <th scope="col">
                    <span className="visually-hidden">{t('Actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {directory.items.map((f) => (
                  <tr key={f.id}>
                    <td>
                      <span lang={lo ? 'lo' : 'en'}>{name(f)}</span>
                      {f.emergency24h && <span className="muted"> · {t('24-hour emergency')}</span>}
                    </td>
                    <td>{kindLabel(f.kind)}</td>
                    <td>
                      {place(f.district)}, {place(f.province)}
                    </td>
                    <td>
                      {/* In Lao the Lao line leads; the English one stays for review (R3). */}
                      {lo && f.openingHoursLo ? (
                        <>
                          <span lang="lo">{f.openingHoursLo}</span>
                          <span lang="en" className="muted">
                            {' '}
                            · {f.openingHours || '—'}
                          </span>
                        </>
                      ) : (
                        f.openingHours || '—'
                      )}
                      {lo && f.openingHoursLo ? null : f.openingHoursLo ? (
                        <span lang="lo" className="muted">
                          {' '}
                          · {f.openingHoursLo}
                        </span>
                      ) : (
                        <span className="muted"> · {t('no Lao line')}</span>
                      )}
                    </td>
                    <td>{f.verifiedOn ?? t('Unverified')}</td>
                    <td>{f.active ? t('Shown') : t('Hidden')}</td>
                    <td>
                      <button
                        type="button"
                        className="button secondary"
                        aria-label={`${t('Edit')} ${name(f)}`}
                        onClick={() => {
                          setSaved('');
                          setError(null);
                          setEditing({
                            id: f.id,
                            draft: draftOf(f, directory.catalogVersion),
                          });
                        }}
                      >
                        {t('Edit')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
