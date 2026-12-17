// Claim form pickers (data-input review L4 and L6, ADR-102). The payout bank comes from the
// Settings list with "Other bank" for anything else; the incident place is a Lao province
// from the reference catalog with "Outside Laos or not listed" for anything else. Both still
// store plain text on the claim (the bank's English name, the province's official
// romanisation), so claims saved before this change read the same, and claims can be counted
// by province.
import { useState } from 'react';
import { Field, useLanguage } from '../components';
import { useReferenceLists } from '../referenceLists';
import { useLaoReferences } from '../references';
import { laoPlaceNames } from '../../shared/laoPlaceNames';
import { placeEn } from '../../shared/placeNames';
import { t } from '../i18n';

const OTHER = '__other';

/** The text a claim stores for a province: the official romanisation (ADR-074). */
export const provinceText = (pid: number, catalogEn: string) =>
  laoPlaceNames.provinces[String(pid)]?.official ?? catalogEn;

function OtherText({
  label,
  hint,
  value,
  maxLength,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  maxLength: number;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label} hint={hint}>
      <input
        required
        maxLength={maxLength}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

export function BankPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const lo = useLanguage() === 'lo';
  const banks = useReferenceLists().payoutBanks;
  const listed = banks.find((b) => b.name.en === value);
  const [other, setOther] = useState(!!value && !listed);
  const choice = listed ? listed.id : other ? OTHER : '';
  return (
    <>
      <Field label={t('Bank name')}>
        <select
          required
          value={choice}
          onChange={(e) => {
            const bank = banks.find((b) => b.id === e.target.value);
            setOther(e.target.value === OTHER);
            onChange(bank ? bank.name.en : '');
          }}
        >
          <option value="">{t('Choose a bank')}</option>
          {banks.map((b) => (
            <option key={b.id} value={b.id}>
              {lo && b.name.lo ? b.name.lo : b.name.en}
            </option>
          ))}
          <option value={OTHER}>{t('Other bank')}</option>
        </select>
      </Field>
      {choice === OTHER && (
        <OtherText label={t('Other bank name')} value={value} maxLength={80} onChange={onChange} />
      )}
    </>
  );
}

export function IncidentPlacePicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const lo = useLanguage() === 'lo';
  const { catalog } = useLaoReferences();
  const provinces = catalog?.places.provinces ?? [];
  const listed = provinces.find((p) => provinceText(p.pid, p.name_en) === value);
  const [other, setOther] = useState(!!value && !listed);
  const hint = t('A town or province only, not a street address.');
  // Without the catalog the person can still type the place, as before.
  if (!catalog)
    return (
      <OtherText
        label={t('Town or province')}
        hint={hint}
        value={value}
        maxLength={60}
        onChange={onChange}
      />
    );
  const choice = listed ? String(listed.pid) : other || (value && !listed) ? OTHER : '';
  return (
    <>
      <Field label={t('Province where it happened')}>
        <select
          required
          value={choice}
          onChange={(e) => {
            const province = provinces.find((p) => String(p.pid) === e.target.value);
            setOther(e.target.value === OTHER);
            onChange(province ? provinceText(province.pid, province.name_en) : '');
          }}
        >
          <option value="">{t('Choose a province')}</option>
          {provinces.map((p) => (
            <option key={p.pid} value={p.pid}>
              {lo ? p.name_lo : placeEn('province', p.pid, p.name_en)}
            </option>
          ))}
          <option value={OTHER}>{t('Outside Laos or not listed')}</option>
        </select>
      </Field>
      {choice === OTHER && (
        <OtherText
          label={t('Town or place')}
          hint={hint}
          value={value}
          maxLength={60}
          onChange={onChange}
        />
      )}
    </>
  );
}
