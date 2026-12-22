import { useEffect, useState, type Ref } from 'react';
import type { BorderReference, DestinationPlace, PlaceReference } from '../shared/contracts';
import { Field, useLanguage } from './components';

import { t } from './i18n';
import { placeEn, villageEn, type LaoVillageNames } from '../shared/placeNames';
import { checkpointLabel } from '../shared/checkpointNames';
type PlaceRow = { pid: number; name_lo: string; name_en: string; iso: string };
type DistrictRow = { did: number; pid: number; name_lo: string; name_en: string };
type VillageRow = { vid: number; did: number; name_lo: string; name_en: string };
type BorderRow = {
  id: number;
  name_lo: string;
  name_en: string;
  crossing_type: string;
  province_en: string;
};
type Catalog = {
  places: {
    version: string;
    provinces: PlaceRow[];
    districts: DistrictRow[];
    villages: VillageRow[];
  };
  borders: { version: string; checkpoints: BorderRow[] };
};

let catalogRequest: Promise<Catalog> | undefined;
export function useLaoReferences() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    catalogRequest ??= Promise.all(
      ['lao-places.json', 'border-access.json'].map(async (file) => {
        const response = await fetch(`${import.meta.env.BASE_URL}reference/${file}`);
        if (!response.ok) throw new Error('Reference data unavailable');
        return response.json();
      }),
    ).then(([places, borders]) => ({ places, borders }));
    catalogRequest.then(setCatalog).catch(() => {
      catalogRequest = undefined;
      setError(true);
    });
  }, []);
  return { catalog, error };
}

let villageRequest: Promise<LaoVillageNames> | undefined;
/**
 * Official romanised village names (ADR-076), fetched once beside the catalog. Null while
 * loading or if the file is unavailable: callers then show the catalog spelling.
 */
export function useVillageNames() {
  const [names, setNames] = useState<LaoVillageNames | null>(null);
  useEffect(() => {
    villageRequest ??= fetch(`${import.meta.env.BASE_URL}reference/lao-village-names.json`).then(
      (response) => {
        if (!response.ok) throw new Error('Village names unavailable');
        return response.json() as Promise<LaoVillageNames>;
      },
    );
    villageRequest.then(setNames).catch(() => {
      villageRequest = undefined;
    });
  }, []);
  return names;
}

// One language at a time: the toggle picks Lao or English names, never both together.
const selected = (row: { name_lo: string; name_en: string }, id: number) => ({
  id: String(id),
  lo: row.name_lo,
  en: row.name_en,
});

type PlacePickerBase = {
  title: string;
  catalog: Catalog | null;
  error?: boolean;
  required?: boolean;
};
// "district" level is the trip destination (province and district only); the default
// "village" level is used for itinerary accommodation.
export function PlacePicker(
  props: PlacePickerBase & {
    level: 'district';
    value?: DestinationPlace;
    onChange: (place: DestinationPlace | undefined) => void;
  },
): React.JSX.Element;
export function PlacePicker(
  props: PlacePickerBase & {
    level?: 'village';
    value?: PlaceReference;
    onChange: (place: PlaceReference | undefined) => void;
  },
): React.JSX.Element;
export function PlacePicker({
  title,
  catalog,
  error = false,
  required = false,
  level = 'village',
  value,
  onChange: emit,
}: PlacePickerBase & {
  level?: 'district' | 'village';
  value?: DestinationPlace;
  onChange:
    ((place: DestinationPlace | undefined) => void) | ((place: PlaceReference | undefined) => void);
}) {
  const onChange = emit as (place: DestinationPlace | undefined) => void;
  const lang = useLanguage();
  const lo = lang === 'lo';
  const villageNames = useVillageNames();
  const villageName = (row: VillageRow) =>
    lo ? row.name_lo : villageEn(villageNames, row.vid, row.name_en);
  // Official romanisation with the common English name beside it (ADR-074); Lao unchanged.
  const provinceName = (row: PlaceRow) =>
    lo ? row.name_lo : placeEn('province', row.pid, row.name_en);
  const districtName = (row: DistrictRow) =>
    lo ? row.name_lo : placeEn('district', row.did, row.name_en);
  const districtLevel = level === 'district';
  const [provinceId, setProvinceId] = useState(value?.province.id ?? '');
  const [districtId, setDistrictId] = useState(value?.district.id ?? '');
  if (!catalog)
    return (
      <p className="muted">
        {title}: {error ? t('place list unavailable') : t('place list loading')}
        {districtLevel ? '.' : t('; manual text remains available.')}
      </p>
    );
  const provinces = catalog.places.provinces;
  const districts = catalog.places.districts.filter((row) => String(row.pid) === provinceId);
  const villages = catalog.places.villages.filter((row) => String(row.did) === districtId);
  return (
    <fieldset className="place-picker">
      <legend>{districtLevel ? title : `${title} · ${t('Lao administrative location')}`}</legend>
      <div className="form-grid">
        <Field label={lo ? 'ແຂວງ' : 'Province'}>
          <select
            lang={lang}
            value={provinceId}
            required={required}
            onChange={(e) => {
              setProvinceId(e.target.value);
              setDistrictId('');
              onChange(undefined);
            }}
          >
            <option value="">
              {districtLevel ? (lo ? 'ເລືອກແຂວງ' : 'Select province') : t('Manual / unknown')}
            </option>
            {provinces.map((row) => (
              <option key={row.pid} value={row.pid}>
                {provinceName(row)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={lo ? 'ເມືອງ' : 'District'}>
          <select
            lang={lang}
            value={districtId}
            disabled={!provinceId}
            required={!!provinceId}
            onChange={(e) => {
              setDistrictId(e.target.value);
              const province = provinces.find((row) => String(row.pid) === provinceId);
              const district = districts.find((row) => String(row.did) === e.target.value);
              onChange(
                districtLevel && province && district
                  ? {
                      catalogVersion: catalog.places.version,
                      province: selected(province, province.pid),
                      district: selected(district, district.did),
                    }
                  : undefined,
              );
            }}
          >
            <option value="">{lo ? 'ເລືອກເມືອງ' : 'Select district'}</option>
            {districts.map((row) => (
              <option key={row.did} value={row.did}>
                {districtName(row)}
              </option>
            ))}
          </select>
        </Field>
        {!districtLevel && (
          <Field label={lo ? 'ບ້ານ' : 'Village'}>
            <select
              lang={lang}
              value={value?.village?.id ?? ''}
              disabled={!districtId}
              required={!!districtId}
              onChange={(e) => {
                const province = provinces.find((row) => String(row.pid) === provinceId);
                const district = districts.find((row) => String(row.did) === districtId);
                const village = villages.find((row) => String(row.vid) === e.target.value);
                onChange(
                  province && district && village
                    ? {
                        catalogVersion: catalog.places.version,
                        province: selected(province, province.pid),
                        district: selected(district, district.did),
                        village: selected(village, village.vid),
                      }
                    : undefined,
                );
              }}
            >
              <option value="">{lo ? 'ເລືອກບ້ານ' : 'Select village'}</option>
              {villages.map((row) => (
                <option key={row.vid} value={row.vid}>
                  {villageName(row)}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      <p className="fineprint">
        {t('Reference only. This selection does not confirm an official address or permit.')}
      </p>
    </fieldset>
  );
}

export function BorderPicker({
  title,
  catalog,
  value,
  text,
  onChange,
  inputRef,
  required = true,
}: {
  title: string;
  catalog: Catalog | null;
  value?: BorderReference;
  text: string;
  onChange: (text: string, border?: BorderReference) => void;
  inputRef?: Ref<HTMLInputElement>;
  required?: boolean;
}) {
  const lang = useLanguage();
  return (
    <div>
      {catalog && (
        <Field label={`${title} ${t('· Border of Access')}`}>
          <select
            lang={lang}
            value={value?.id ?? ''}
            onChange={(e) => {
              const row = catalog.borders.checkpoints.find(
                (item) => String(item.id) === e.target.value,
              );
              onChange(
                row ? checkpointLabel(row.id, row.name_en) : '',
                row
                  ? {
                      catalogVersion: catalog.borders.version,
                      id: String(row.id),
                      lo: row.name_lo,
                      en: row.name_en,
                      crossingType: row.crossing_type,
                      province: row.province_en,
                    }
                  : undefined,
              );
            }}
          >
            <option value="">{t('Manual / unknown checkpoint')}</option>
            {catalog.borders.checkpoints.map((row) => (
              <option key={row.id} value={row.id}>
                {lang === 'lo'
                  ? row.name_lo
                  : `${checkpointLabel(row.id, row.name_en)} · ${row.province_en}`}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field
        label={`${title} ${t('checkpoint detail')}`}
        hint={t('Planned access point only; not an actual border crossing or visa decision.')}
      >
        <input
          ref={inputRef}
          required={required}
          minLength={2}
          maxLength={160}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          readOnly={!!value}
        />
      </Field>
    </div>
  );
}
