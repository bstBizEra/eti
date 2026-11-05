import { useEffect, useState, type Ref } from 'react';
import type { BorderReference, PlaceReference } from '../shared/contracts';
import { Field } from './components';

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

const label = (row: { name_lo: string; name_en: string }) => `${row.name_lo} · ${row.name_en}`;
const selected = (row: { name_lo: string; name_en: string }, id: number) => ({
  id: String(id),
  lo: row.name_lo,
  en: row.name_en,
});

export function PlacePicker({
  title,
  catalog,
  error = false,
  value,
  onChange,
}: {
  title: string;
  catalog: Catalog | null;
  error?: boolean;
  value?: PlaceReference;
  onChange: (place: PlaceReference | undefined) => void;
}) {
  const [provinceId, setProvinceId] = useState(value?.province.id ?? '');
  const [districtId, setDistrictId] = useState(value?.district.id ?? '');
  if (!catalog)
    return (
      <p className="muted">
        {title}: {error ? 'place list unavailable' : 'place list loading'}; manual text remains
        available.
      </p>
    );
  const provinces = catalog.places.provinces;
  const districts = catalog.places.districts.filter((row) => String(row.pid) === provinceId);
  const villages = catalog.places.villages.filter((row) => String(row.did) === districtId);
  return (
    <fieldset className="place-picker">
      <legend>{title} · Lao administrative location</legend>
      <div className="form-grid">
        <Field label="Province / ແຂວງ">
          <select
            value={provinceId}
            onChange={(e) => {
              setProvinceId(e.target.value);
              setDistrictId('');
              onChange(undefined);
            }}
          >
            <option value="">Manual / unknown</option>
            {provinces.map((row) => (
              <option key={row.pid} value={row.pid}>
                {label(row)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="District / ເມືອງ">
          <select
            value={districtId}
            disabled={!provinceId}
            required={!!provinceId}
            onChange={(e) => {
              setDistrictId(e.target.value);
              onChange(undefined);
            }}
          >
            <option value="">Select district</option>
            {districts.map((row) => (
              <option key={row.did} value={row.did}>
                {label(row)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Village / ບ້ານ">
          <select
            value={value?.village.id ?? ''}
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
            <option value="">Select village</option>
            {villages.map((row) => (
              <option key={row.vid} value={row.vid}>
                {label(row)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <p className="fineprint">
        Reference only. This selection does not confirm an official address or permit.
      </p>
    </fieldset>
  );
}

export function TravelPlacesPicker({
  catalog,
  error,
  value,
  onChange,
}: {
  catalog: Catalog | null;
  error?: boolean;
  value: PlaceReference[];
  onChange: (places: PlaceReference[]) => void;
}) {
  const [choice, setChoice] = useState<PlaceReference>();
  return (
    <div className="travel-places">
      <PlacePicker
        key={value.length}
        title="Planned travel place"
        catalog={catalog}
        error={error}
        value={choice}
        onChange={setChoice}
      />
      <button
        type="button"
        className="button secondary"
        disabled={
          !choice ||
          value.length >= 30 ||
          value.some((place) => place.village.id === choice?.village.id)
        }
        onClick={() => {
          if (!choice) return;
          onChange([...value, choice]);
          setChoice(undefined);
        }}
      >
        Add planned place
      </button>
      {value.length > 0 && (
        <ul aria-label="Planned travel places">
          {value.map((place) => (
            <li key={place.village.id}>
              {place.village.en}, {place.province.en}
              <button
                type="button"
                className="text-link"
                aria-label={`Remove ${place.village.en}`}
                onClick={() =>
                  onChange(value.filter((item) => item.village.id !== place.village.id))
                }
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="fineprint">
        Optional travel planning information. These places do not affect cover eligibility.
      </p>
    </div>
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
  return (
    <div>
      {catalog && (
        <Field label={`${title} · Border of Access`}>
          <select
            value={value?.id ?? ''}
            onChange={(e) => {
              const row = catalog.borders.checkpoints.find(
                (item) => String(item.id) === e.target.value,
              );
              onChange(
                row ? row.name_en : '',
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
            <option value="">Manual / unknown checkpoint</option>
            {catalog.borders.checkpoints.map((row) => (
              <option key={row.id} value={row.id}>
                {label(row)} · {row.province_en}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field
        label={`${title} checkpoint detail`}
        hint="Planned access point only; not an actual border crossing or visa decision."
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
