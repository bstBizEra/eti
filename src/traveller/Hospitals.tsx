import { useEffect, useMemo, useRef, useState } from 'react';
import { Hospital, Stethoscope, Phone, LocateFixed, MapPin, Siren, CloudOff } from 'lucide-react';
import type { CaseSummary, FacilityDirectory } from '../../shared/contracts';
import { api, date, type Me } from '../lib';
import { Field, useLanguage } from '../components';
import { t } from '../i18n';
import { focusTrip, localDate } from './tripPhase';
import {
  facilityName,
  formatDistance,
  saveDirectory,
  savedDirectory,
  sortFacilities,
  telHref,
  type Position,
  openingHours,
} from './hospitalList';
import { mapProvider, type MapProvider } from './map';
import { placeRefEn } from '../../shared/placeNames';

type Locating = 'idle' | 'asking' | 'located' | 'denied' | 'unavailable';
type Loaded = { directory: FacilityDirectory; savedAt: string | null } | null;

const time = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Vientiane',
  });

/**
 * Hospital finder (ADR-029). The list is the whole experience: province filter (the trip's
 * province by default), an opt-in "near me" sort that asks for location only when tapped,
 * and a saved copy that opens offline. A listing never says a facility is covered.
 */
export function Hospitals({
  me,
  cases,
  today = localDate(new Date()),
  map = mapProvider,
}: {
  me: Me;
  cases: CaseSummary[];
  today?: string;
  map?: MapProvider;
}) {
  const lang = useLanguage();
  const trip = focusTrip(cases, today).trip;
  const tripProvince = trip?.destinationProvinceId ?? '';
  const tripProvinces = useMemo(
    () => [...new Set(cases.map((c) => c.destinationProvinceId).filter(Boolean))] as string[],
    [cases],
  );
  const [province, setProvince] = useState(tripProvince);
  const [loaded, setLoaded] = useState<Loaded>(null);
  const [failed, setFailed] = useState(false);
  // Kept across a failed load, so another province can still be chosen offline.
  const [provinces, setProvinces] = useState<FacilityDirectory['provinces']>([]);
  const [position, setPosition] = useState<Position | null>(null);
  const [locating, setLocating] = useState<Locating>('idle');
  const select = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    const query = province ? `?province=${encodeURIComponent(province)}` : '';
    api<FacilityDirectory>('/facilities' + query, me, 'GET', undefined, controller.signal)
      .then((directory) => {
        saveDirectory(province, directory);
        setLoaded({ directory, savedAt: null });
        setProvinces(directory.provinces);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        const saved = savedDirectory(province);
        if (saved) {
          setLoaded({ directory: saved.directory, savedAt: saved.savedAt });
          setProvinces(saved.directory.provinces);
        } else {
          setLoaded(null);
          setFailed(true);
        }
      });
    return () => controller.abort();
  }, [me, province]);

  // Keep the trip provinces' lists on the phone too, so they open offline later.
  useEffect(() => {
    const controller = new AbortController();
    for (const id of tripProvinces.filter((id) => id !== province).slice(0, 5))
      api<FacilityDirectory>(`/facilities?province=${id}`, me, 'GET', undefined, controller.signal)
        .then((directory) => saveDirectory(id, directory))
        .catch(() => undefined);
    return () => controller.abort();
    // Once per set of trips; the main list effect handles the chosen province.
  }, [me, tripProvinces]);

  const nearMe = () => {
    const geo = typeof navigator !== 'undefined' ? navigator.geolocation : undefined;
    const fallback = (state: Locating) => {
      setLocating(state);
      setPosition(null);
      if (!province && tripProvince) setProvince(tripProvince);
      select.current?.focus();
    };
    if (!geo) return fallback('unavailable');
    setLocating('asking');
    geo.getCurrentPosition(
      (found) => {
        setPosition({ latitude: found.coords.latitude, longitude: found.coords.longitude });
        setLocating('located');
        setProvince('');
      },
      (error) => fallback(error.code === error.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 },
    );
  };

  const directory = loaded?.directory;
  const listed = directory ? sortFacilities(directory.items, position, lang) : [];
  const provinceName = (id: string) => {
    const row = provinces.find((p) => p.id === id);
    return row ? (lang === 'lo' ? row.lo : row.en) : '';
  };
  const markers = listed.flatMap(({ facility }) =>
    facility.latitude !== null && facility.longitude !== null
      ? [
          {
            id: facility.id,
            label: facilityName(facility, lang),
            latitude: facility.latitude,
            longitude: facility.longitude,
            emergency24h: facility.emergency24h,
          },
        ]
      : [],
  );

  return (
    <div className="hospital-finder">
      <h1>{t('Hospitals and clinics')}</h1>
      <p className="hospital-emergency" role="note">
        <Siren size={18} aria-hidden="true" />
        <span>
          {t(
            'In an emergency, call local emergency services first. This list is not a monitored emergency service.',
          )}
        </span>
      </p>

      <div className="hospital-controls">
        <Field label={t('Choose a province')}>
          <select
            ref={select}
            value={province}
            onChange={(e) => {
              setProvince(e.target.value);
              setPosition(null);
              setLocating('idle');
            }}
          >
            <option value="">{t('All provinces')}</option>
            {/* Keep the trip province selectable before the list (and its names) arrive. */}
            {province && !provinces.some((p) => p.id === province) && (
              <option value={province}>{province}</option>
            )}
            {provinces.map((p) => (
              <option key={p.id} value={p.id}>
                {lang === 'lo' ? p.lo : p.en}
              </option>
            ))}
          </select>
        </Field>
        <div className="near-me">
          <button
            type="button"
            className="button secondary full"
            onClick={nearMe}
            disabled={locating === 'asking'}
            aria-describedby="near-me-help"
          >
            <LocateFixed size={18} aria-hidden="true" />{' '}
            {locating === 'asking' ? t('Finding your location…') : t('Sort by distance (near me)')}
          </button>
          <small id="near-me-help">
            {t(
              'Your phone asks before sharing your location. It is used once, on this phone only, to sort the list by distance. It is not sent to eTravel.',
            )}
          </small>
        </div>
      </div>

      <div aria-live="polite">
        {(locating === 'denied' || locating === 'unavailable') && (
          <p className="hospital-status" role="status">
            {locating === 'denied'
              ? t('Location permission was not given.')
              : t('Your location is not available on this device.')}{' '}
            {t('Choose a province to see facilities there.')}
          </p>
        )}
        {locating === 'located' && (
          <p className="hospital-status" role="status">
            {t(
              'Sorted by straight-line distance from you. Facilities without a map position are listed last.',
            )}
          </p>
        )}
        {loaded?.savedAt && (
          <p className="hospital-status offline" role="status">
            <CloudOff size={18} aria-hidden="true" />
            <span>
              {t(
                'Saved list from {date}. The list could not be refreshed, so details may have changed.',
              ).replace('{date}', time(loaded.savedAt))}
            </span>
          </p>
        )}
      </div>

      {map.render({ label: t('Map of facilities'), markers, position })}

      {failed ? (
        <div className="panel" role="status">
          {t(
            'The hospital list could not be loaded and no saved copy exists for this choice. Check your connection and try again.',
          )}
        </div>
      ) : !directory ? (
        <div className="panel loading" role="status">
          {t('Loading…')}
        </div>
      ) : listed.length === 0 ? (
        <div className="panel" role="status">
          {province
            ? t('No facilities are listed in {province} yet.').replace(
                '{province}',
                provinceName(province) || province,
              )
            : t('No facilities are listed yet.')}
        </div>
      ) : (
        <>
          <p className="hospital-count" role="status">
            {t('{count} facilities').replace('{count}', String(listed.length))}
          </p>
          <ul className="facility-list" aria-label={t('Facilities')}>
            {listed.map(({ facility, distanceKm }) => {
              const titleId = `facility-${facility.id}`;
              return (
                <li key={facility.id} className="facility-card">
                  <div className="facility-head">
                    {facility.kind === 'hospital' ? (
                      <Hospital size={22} aria-hidden="true" />
                    ) : (
                      <Stethoscope size={22} aria-hidden="true" />
                    )}
                    <div>
                      <h2 id={titleId} lang={lang}>
                        {facilityName(facility, lang)}
                      </h2>
                      <p className="facility-meta">
                        {facility.kind === 'hospital' ? t('Hospital') : t('Clinic')} ·{' '}
                        {lang === 'lo'
                          ? facility.district.lo
                          : placeRefEn('district', facility.district)}
                        ,{' '}
                        {lang === 'lo'
                          ? facility.province.lo
                          : placeRefEn('province', facility.province)}
                      </p>
                    </div>
                  </div>
                  <div className="facility-tags">
                    {facility.emergency24h ? (
                      <span className="facility-tag emergency">{t('24-hour emergency')}</span>
                    ) : (
                      <span className="facility-tag">{t('No 24-hour emergency listed')}</span>
                    )}
                    {/* Insurer workspace (ADR-034): only sent while its flag is on. */}
                    {facility.demoNetworks?.map((name) => (
                      <span key={name} className="facility-tag network">
                        {t('In network (demo)')} · {name}
                      </span>
                    ))}
                    {distanceKm !== null && (
                      <span className="facility-tag">
                        <MapPin size={14} aria-hidden="true" />{' '}
                        {t('About {distance} away').replace(
                          '{distance}',
                          formatDistance(distanceKm),
                        )}
                      </span>
                    )}
                  </div>
                  {facility.address && <p className="facility-line">{facility.address}</p>}
                  {(facility.openingHours || facility.openingHoursLo) && (
                    <p className="facility-line">
                      {t('Opening hours:')} {openingHours(facility, lang)}
                    </p>
                  )}
                  {facility.phone ? (
                    <a className="button primary full" href={telHref(facility.phone)}>
                      <Phone size={18} aria-hidden="true" /> {t('Call')} {facility.phone}
                    </a>
                  ) : (
                    <p className="facility-line">{t('No phone number listed.')}</p>
                  )}
                  <p className="facility-source">
                    {facility.verifiedOn ? (
                      t('Verified {date}').replace('{date}', date(facility.verifiedOn))
                    ) : (
                      <strong>{t('Unverified listing')}</strong>
                    )}
                    {' · '}
                    {t('Source:')} {facility.source}
                  </p>
                  <p className="facility-cover">
                    {t(
                      'Confirm cover with your insurer before treatment. Being listed here does not mean this facility is covered or in any insurer network.',
                    )}
                  </p>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
