import { useId, useRef, useState } from 'react';
import { Camera, ScanLine } from 'lucide-react';
import { parseMrz, type MrzErrorCode } from '../shared/mrz';
import { COUNTRY_CODES } from './countries';
import { CountrySelect, Field } from './components';
import { mrzScanner } from './mrzScanner';
import { date } from './lib';
import { t } from './i18n';

export type PassportFill = {
  name: string;
  nationality: string;
  birthDate: string;
  documentNumber: string;
};
type FillField = keyof PassportFill;

const errorText: Record<MrzErrorCode, string> = {
  LENGTH: 'Each line must have 44 characters. Include every < sign.',
  CHARACTERS: 'Use only the letters, numbers and < signs shown on the passport.',
  NOT_PASSPORT: 'These lines are not from a passport photo page.',
  NAME: 'The name in line 1 could not be read.',
  DOCUMENT_CHECK: 'The document number does not match its check digit.',
  BIRTH_DATE: 'The date of birth is not a valid date.',
  BIRTH_CHECK: 'The date of birth does not match its check digit.',
  EXPIRY_DATE: 'The expiry date is not a valid date.',
  EXPIRY_CHECK: 'The expiry date does not match its check digit.',
  OPTIONAL_CHECK: 'The personal number does not match its check digit.',
  COMPOSITE_CHECK: 'Line 2 does not match its final check digit. Check each character.',
};

/**
 * "Scan passport" helper (ADR-025). The camera opens through a plain file input; with no
 * scanning provider the photo is dropped unread and the user types the two MRZ lines. The
 * parsed details are shown for confirmation, then handed to the form. Nothing is uploaded
 * or saved here: the form's own save does that, for the fields it already has.
 */
export function PassportScan({
  fields,
  onApply,
  label = t('Scan passport'),
}: {
  /** The details this form can take; others are not shown. */
  fields: FillField[];
  onApply: (fill: Partial<PassportFill>) => void;
  label?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false),
    [line1, setLine1] = useState(''),
    [line2, setLine2] = useState(''),
    [notice, setNotice] = useState<string | null>(null),
    [errors, setErrors] = useState<MrzErrorCode[]>([]),
    [found, setFound] = useState<(PassportFill & { expired: boolean; code: string }) | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const reset = () => {
    setLine1('');
    setLine2('');
    setErrors([]);
    setFound(null);
    setNotice(null);
  };
  const close = () => {
    reset();
    setOpen(false);
  };
  async function photo(file: File | undefined) {
    if (camera.current) camera.current.value = '';
    if (!file) return;
    const result = await mrzScanner.scan(file);
    if (result.status === 'read') {
      setLine1(result.lines[0]);
      setLine2(result.lines[1]);
      setNotice(t('Check the lines below, then read them.'));
    } else
      setNotice(
        result.status === 'not-configured'
          ? t(
              'Automatic passport reading is not set up yet. Type the two lines from the bottom of the photo page instead. The photo was not kept.',
            )
          : t('The photo could not be read. Type the two lines instead.'),
      );
  }
  function read() {
    const result = parseMrz([line1, line2]);
    if (!result.ok) {
      setFound(null);
      setErrors(result.errors);
      return;
    }
    const p = result.passport;
    const nationality = p.nationality && COUNTRY_CODES.includes(p.nationality) ? p.nationality : '';
    setErrors([]);
    setFound({
      name: p.name,
      nationality,
      birthDate: p.birthDate,
      documentNumber: p.documentNumber,
      expired: p.expired,
      code: p.nationalityCode,
    });
  }
  if (!open)
    return (
      <button
        type="button"
        className="button secondary passport-scan-open"
        onClick={() => setOpen(true)}
      >
        <ScanLine size={17} aria-hidden="true" /> {label}
      </button>
    );
  return (
    <section className="passport-scan" aria-labelledby={id + '-title'}>
      <h3 id={id + '-title'}>{label}</h3>
      <p className="passport-scan-privacy">
        {t(
          'The photo and the lines stay on this device. Nothing is uploaded or saved until you save the form.',
        )}
      </p>
      <label className="button secondary passport-camera">
        <Camera size={17} aria-hidden="true" /> {t('Take a photo of the photo page')}
        <input
          ref={camera}
          className="visually-hidden"
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(e) => void photo(e.target.files?.[0])}
        />
      </label>
      {notice && (
        <p className="passport-scan-notice" role="status">
          {notice}
        </p>
      )}
      <div className="passport-mrz">
        <p>
          {t('Enter the two MRZ lines (the lines with < signs at the bottom of the photo page).')}
        </p>
        <Field label={t('MRZ line 1')}>
          <input
            className="mrz-input"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={60}
            value={line1}
            onChange={(e) => setLine1(e.target.value)}
          />
        </Field>
        <Field label={t('MRZ line 2')}>
          <input
            className="mrz-input"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={60}
            value={line2}
            onChange={(e) => setLine2(e.target.value)}
          />
        </Field>
        <button type="button" className="button secondary" onClick={read}>
          {t('Read lines')}
        </button>
      </div>
      {errors.length > 0 && (
        <ul className="error-copy passport-errors" role="alert">
          {errors.map((code) => (
            <li key={code}>{t(errorText[code])}</li>
          ))}
        </ul>
      )}
      {found && (
        <div className="passport-found" role="group" aria-label={t('Details from the passport')}>
          <p role="status">{t('Check these details before you use them.')}</p>
          {found.expired && <p className="error-copy">{t('This passport has expired.')}</p>}
          <dl>
            {fields.includes('name') && (
              <>
                <dt>{t('Full name')}</dt>
                <dd>{found.name}</dd>
              </>
            )}
            {fields.includes('birthDate') && (
              <>
                <dt>{t('Date of birth')}</dt>
                <dd>{date(found.birthDate)}</dd>
              </>
            )}
            {fields.includes('documentNumber') && (
              <>
                <dt>{t('Travel document number')}</dt>
                <dd>{found.documentNumber}</dd>
              </>
            )}
          </dl>
          {fields.includes('nationality') && (
            <Field
              label={t('Nationality')}
              hint={
                found.nationality
                  ? undefined
                  : t(
                      'The passport code {code} is not in the country list. Choose a country.',
                    ).replace('{code}', found.code)
              }
            >
              <CountrySelect
                value={found.nationality}
                onChange={(code) => setFound({ ...found, nationality: code })}
              />
            </Field>
          )}
          <div className="passport-actions">
            <button
              type="button"
              className="button primary"
              disabled={fields.includes('nationality') && !found.nationality}
              onClick={() => {
                const fill: Partial<PassportFill> = {};
                for (const field of fields) fill[field] = found[field];
                onApply(fill);
                close();
              }}
            >
              {t('Use these details')}
            </button>
            <button type="button" className="button secondary" onClick={close}>
              {t('Cancel')}
            </button>
          </div>
        </div>
      )}
      {!found && (
        <button type="button" className="text-link" onClick={close}>
          {t('Cancel')}
        </button>
      )}
    </section>
  );
}
