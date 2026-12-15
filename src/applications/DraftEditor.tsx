import { useEffect, useRef, useState, type FormEvent, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import { bandFor, defaultProductId } from '../../shared/products';
import { useCatalog } from '../catalog';
import { Plus, Check, Download, Trash2, Upload, LockKeyhole } from 'lucide-react';
import {
  type Application,
  type CaseDetail,
  type Traveller,
  type FieldError,
  type TravellerGender,
} from '../../shared/contracts';
import { api, ApiError, date, destinationLabel, emptyTraveller, type ActionProps } from '../lib';
import { Field, CountrySelect, GenderSelect, documentNumberInput } from '../components';
import { BorderPicker, PlacePicker, useLaoReferences } from '../references';
import { t } from '../i18n';
import { vientianeToday } from '../../shared/tripDates';
import { isEnabled } from '../flags';
import { PassportScan } from '../PassportScan';
import { destinationText, RateCard, sharedDraftPayload } from './shared';
import { CoverChoice } from './CoverChoice';
import { PeoplePicker } from '../traveller/PeoplePicker';
/** An individual trip opens with one blank person form instead of an empty roster (M6). */
const editorPayload = (detail: CaseDetail): Application => {
  const p = sharedDraftPayload(detail);
  return p.kind === 'individual' && p.travellers.length === 0
    ? { ...p, travellers: [emptyTraveller()] }
    : p;
};
/** A blank, untouched person row is not saved (the step 1 trip form saves the same payload). */
const blankRow = (row: Traveller) =>
  !row.name.trim() && !row.documentNumber.trim() && !row.birthDate && !row.gender;
export function DraftEditor({
  detail,
  me,
  busy,
  act,
  workflow = 'insurance',
  insurerId,
  onInsurerChange,
  productId,
  onProductChange,
  traveller = false,
  tripSlot,
  saveRef,
  onDirtyChange,
}: ActionProps & {
  detail: CaseDetail;
  workflow?: 'insurance' | 'tour';
  insurerId: string;
  onInsurerChange: (id: string) => void;
  productId: string;
  onProductChange: (id: string) => void;
  /** Inside the phone traveller app: suggest a package with its reason (ADR-027). */
  traveller?: boolean;
  /** When set, trip fields render in this element (step 1) with their own save button. */
  tripSlot?: HTMLElement | null;
  /**
   * Test finding 5: Submit saves typed, unsaved changes first. The editor puts its save here
   * (resolves to the saved case, or null when nothing changed) and reports when it has changes.
   */
  saveRef?: MutableRefObject<(() => Promise<CaseDetail | null>) | null>;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { catalog, error: referenceError } = useLaoReferences();
  const products = useCatalog();
  const [p, setP] = useState<Application>(() => editorPayload(detail)),
    [csv, setCsv] = useState(''),
    [sourceKind, setSourceKind] = useState<'csv' | 'xlsx'>('csv'),
    [importBatchId, setImportBatchId] = useState<string | null>(null),
    [importSelection, setImportSelection] = useState<
      { index: number; sourceRow: number; proof: string }[] | null
    >(null),
    [chosenRows, setChosenRows] = useState<number[]>([]),
    [validPage, setValidPage] = useState(0),
    [travellerPage, setTravellerPage] = useState(0),
    [invalidTraveller, setInvalidTraveller] = useState<{
      index: number;
      field: 'name' | 'nationality' | 'birthDate' | 'documentNumber';
      message: string;
    } | null>(null),
    [preview, setPreview] = useState<{
      rows: Traveller[];
      errors: FieldError[];
      batchId?: string;
      rowProofs?: string[];
      sourceRows?: number[];
    } | null>(null);
  const importGeneration = useRef(0);
  const travellerPageSize = 20;
  const [errorPage, setErrorPage] = useState(0);
  const errorPageSize = 20;
  async function chooseManifest(file: File) {
    const generation = ++importGeneration.current;
    setPreview(null);
    setErrorPage(0);
    setValidPage(0);
    setChosenRows([]);
    setImportBatchId(null);
    setImportSelection(null);
    setCsv('');
    setSourceKind(/\.xlsx$/i.test(file.name) ? 'xlsx' : 'csv');
    if (file.size > 512000 || !/\.(csv|xlsx)$/i.test(file.name)) {
      setPreview({
        rows: [],
        errors: [{ path: 'file', message: 'Choose CSV or XLSX smaller than 500 KB.' }],
      });
      return;
    }
    try {
      if (/\.csv$/i.test(file.name)) {
        const text = await file.text();
        if (generation === importGeneration.current) setCsv(text);
        return;
      }
      const worker = new Worker(new URL('../manifest-worker.ts', import.meta.url), {
        type: 'module',
      });
      try {
        const buffer = await file.arrayBuffer();
        const csv = await new Promise<string>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('XLSX processing timed out.')), 10000);
          worker.onmessage = (event: MessageEvent<{ csv?: string; error?: string }>) => {
            clearTimeout(timeout);
            if (event.data.error) reject(new Error(event.data.error));
            else if (event.data.csv) resolve(event.data.csv);
            else reject(new Error('XLSX could not be read.'));
          };
          worker.onerror = () => {
            clearTimeout(timeout);
            reject(new Error('XLSX could not be read.'));
          };
          worker.postMessage(buffer, [buffer]);
        });
        if (new Blob([csv]).size > 512000) throw new Error('Converted manifest exceeds 500 KB.');
        if (generation === importGeneration.current) setCsv(csv);
      } finally {
        worker.terminate();
      }
    } catch (error) {
      if (generation !== importGeneration.current) return;
      setPreview({
        rows: [],
        errors: [
          {
            path: 'file',
            message: error instanceof Error ? error.message : 'XLSX could not be read.',
          },
        ],
      });
    }
  }
  useEffect(
    () => () => {
      importGeneration.current++;
    },
    [],
  );
  useEffect(() => {
    setP(editorPayload(detail));
    setTravellerPage(0);
    setInvalidTraveller(null);
    setImportBatchId(null);
    setImportSelection(null);
    setPreview(null);
    setErrorPage(0);
    setValidPage(0);
    setChosenRows([]);
  }, [detail]);
  useEffect(() => {
    if (
      invalidTraveller &&
      Math.floor(invalidTraveller.index / travellerPageSize) === travellerPage
    ) {
      const input = document.getElementById(
        `traveller-${invalidTraveller.index}-${invalidTraveller.field}`,
      );
      input?.focus();
      input?.scrollIntoView({ block: 'center' });
    }
  }, [invalidTraveller, travellerPage]);
  useEffect(() => {
    // The package Settings suggests (ADR-085) replaces a choice these dates do not allow.
    const fallback = defaultProductId(products);
    if (
      !bandFor(productId, p.startDate, p.endDate, products) &&
      bandFor(fallback, p.startDate, p.endDate, products)
    )
      onProductChange(fallback);
  }, [p.startDate, p.endDate, productId, onProductChange]);
  const updateTraveller = (index: number, key: keyof Traveller, value: string) => {
    setInvalidTraveller(null);
    setImportBatchId(null);
    setImportSelection(null);
    setP({
      ...p,
      travellers: p.travellers.map((person, i) =>
        i === index ? { ...person, [key]: value } : person,
      ),
    });
  };
  const setGender = (index: number, gender: TravellerGender | undefined) => {
    setImportBatchId(null);
    setImportSelection(null);
    setP({
      ...p,
      travellers: p.travellers.map((person, i) => (i === index ? { ...person, gender } : person)),
    });
  };
  // One person on an individual trip: a short form, no manifest tools (M6).
  const individual = p.kind === 'individual',
    single = individual && p.travellers.length <= 1;
  const firstTraveller = travellerPage * travellerPageSize,
    travellerPages = Math.ceil(p.travellers.length / travellerPageSize);
  function downloadCsv(filename: string, content: string) {
    const url = URL.createObjectURL(
      new Blob(['\uFEFF', content], { type: 'text/csv;charset=utf-8' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function template() {
    downloadCsv(
      'etravel-manifest.csv',
      'name,nationality,birthDate,documentNumber,gender\nSynthetic Traveller,LA,1990-01-01,TEST-001,F\n',
    );
  }
  const tripInputs = (
    <>
      {workflow === 'insurance' && (
        <BorderPicker
          title={t('Planned entry')}
          catalog={catalog}
          value={p.entryBorder}
          text={p.entryPoint ?? ''}
          required={false}
          onChange={(text, border) =>
            setP({ ...p, entryPoint: text || undefined, entryBorder: border })
          }
        />
      )}
      {referenceError ? (
        <Field
          label={t('Destination')}
          hint={t('The place list is unavailable; enter the destination.')}
        >
          <input
            required
            minLength={2}
            maxLength={160}
            value={p.destination}
            onChange={(e) =>
              setP({ ...p, destination: e.target.value, destinationPlace: undefined })
            }
          />
        </Field>
      ) : (
        <PlacePicker
          key={detail.version}
          level="district"
          title={t('Destination')}
          catalog={catalog}
          error={referenceError}
          value={p.destinationPlace}
          onChange={(place) =>
            setP({
              ...p,
              destinationPlace: place,
              destination: place ? destinationText(place) : p.destination,
            })
          }
        />
      )}
      {referenceError && (
        <p className="muted" role="status">
          Place{workflow === 'insurance' ? ' and border' : ''}{' '}
          {t('references are unavailable. Enter details manually.')}
        </p>
      )}
      <div className="form-grid">
        <Field label={t('Planned entry date / requested cover start')}>
          <input
            type="date"
            required
            min={detail.status === 'DRAFT' ? vientianeToday() : undefined}
            value={p.startDate}
            onChange={(e) =>
              setP({
                ...p,
                startDate: e.target.value,
                endDate: e.target.value && p.endDate < e.target.value ? e.target.value : p.endDate,
              })
            }
          />
        </Field>
        <Field label={t('Planned exit date / requested cover end')}>
          <input
            type="date"
            required
            min={p.startDate}
            value={p.endDate}
            onChange={(e) => setP({ ...p, endDate: e.target.value })}
          />
        </Field>
      </div>
      {workflow === 'insurance' && (
        <p className="fineprint">
          {t(
            'Requested dates are not confirmed cover dates. The insurer determines the actual policy period.',
          )}
        </p>
      )}
    </>
  );
  const payload = () =>
    individual ? { ...p, travellers: p.travellers.filter((row) => !blankRow(row)) } : p;
  const dirty =
    importBatchId !== null ||
    JSON.stringify(payload()) !==
      JSON.stringify(
        individual
          ? {
              ...editorPayload(detail),
              travellers: editorPayload(detail).travellers.filter((row) => !blankRow(row)),
            }
          : editorPayload(detail),
      );
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);
  const persist = async () => {
    try {
      return await api<CaseDetail>(`/cases/${detail.id}`, me, 'PUT', {
        expectedVersion: detail.version,
        payload: payload(),
        ...(importBatchId ? { importBatchId } : {}),
        ...(importSelection ? { importSelection } : {}),
      });
    } catch (error) {
      if (error instanceof ApiError) {
        for (const field of error.fields) {
          const match =
            /^payload\.travellers\.(\d+)\.(name|nationality|birthDate|documentNumber)$/.exec(
              field.path,
            );
          if (!match) continue;
          const index = Number(match[1]);
          setInvalidTraveller({
            index,
            field: match[2] as 'name' | 'nationality' | 'birthDate' | 'documentNumber',
            message: field.message,
          });
          setTravellerPage(Math.floor(index / travellerPageSize));
          break;
        }
      }
      throw error;
    }
  };
  if (saveRef) saveRef.current = () => (dirty ? persist() : Promise.resolve(null));
  const save = (e: FormEvent) => {
    e.preventDefault();
    void act(persist);
  };
  const tripInStepOne = workflow === 'insurance' && tripSlot !== undefined;
  return (
    <>
      {tripInStepOne &&
        tripSlot &&
        createPortal(
          <form className="trip-step-form" onSubmit={save}>
            <div className="trip-layout">
              <div className="trip-fields">{tripInputs}</div>
              <RateCard startDate={p.startDate} endDate={p.endDate} />
            </div>
            <div className="form-actions">
              <button className="button primary" disabled={busy}>
                {busy ? t('Saving…') : t('Save trip details')} <Check size={17} />
              </button>
            </div>
          </form>,
          tripSlot,
        )}
      <form className="draft-editor" onSubmit={save}>
        <div className="panel">
          <h3 id="trip-and-cover">{tripInStepOne ? t('Cover') : t('Trip and cover')}</h3>
          {workflow === 'insurance' ? (
            <CoverChoice
              startDate={p.startDate}
              endDate={p.endDate}
              travellerCount={p.travellers.length}
              insurerId={insurerId}
              onInsurerChange={onInsurerChange}
              productId={productId}
              onProductChange={onProductChange}
              suggest={traveller}
            >
              {tripInStepOne ? (
                <p className="muted">
                  {t('Trip:')} {destinationLabel(p.destination)} · {date(p.startDate)} –{' '}
                  {date(p.endDate)}
                  {t('. Change it in step 1.')}
                </p>
              ) : (
                tripInputs
              )}
            </CoverChoice>
          ) : (
            tripInputs
          )}
        </div>
        <div className="panel">
          <div className="section-title">
            <div>
              <h3>{single ? t('Your details') : t('Traveller details')}</h3>
              <p className="muted">{t('Enter names as they appear on the travel document.')}</p>
            </div>
            <span className="count-pill">{p.travellers.length}</span>
          </div>
          {invalidTraveller && (
            <p id="traveller-error" className="error" role="alert">
              {t('Traveller')} {invalidTraveller.index + 1} ·{' '}
              {
                {
                  name: 'Full name',
                  nationality: 'Nationality',
                  birthDate: 'Date of birth',
                  documentNumber: 'Travel document number',
                }[invalidTraveller.field]
              }
              : {invalidTraveller.message}
            </p>
          )}
          {p.travellers.length === 0 && !individual && (
            <div className="roster-example">
              <p>
                <strong>{t('Example only · not saved')}</strong>
              </p>
              <div
                className="table-scroll"
                role="region"
                aria-label={t('Example traveller table')}
                tabIndex={0}
              >
                <table>
                  <thead>
                    <tr>
                      <th>{t('Full name')}</th>
                      <th>{t('Nationality')}</th>
                      <th>{t('Date of birth')}</th>
                      <th>{t('Travel document number')}</th>
                      <th>{t('Gender')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Sample Traveller</td>
                      <td>LA</td>
                      <td>1990-01-01</td>
                      <td>TEST-001</td>
                      <td>F</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {p.travellers
            .slice(firstTraveller, firstTraveller + travellerPageSize)
            .map((person, offset) => {
              const i = firstTraveller + offset;
              return (
                <fieldset className="traveller-form" key={i}>
                  <legend>
                    {t('Traveller')} {i + 1}
                  </legend>
                  <div className="traveller-heading">
                    <span className="eyebrow">
                      {t('PERSON')} {String(i + 1).padStart(2, '0')}
                    </span>
                    {!single && (
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`Remove traveller ${i + 1}`}
                        onClick={() => {
                          setInvalidTraveller(null);
                          setImportBatchId(null);
                          setImportSelection(null);
                          setP({ ...p, travellers: p.travellers.filter((_, n) => n !== i) });
                          setTravellerPage(
                            Math.min(
                              travellerPage,
                              Math.max(
                                0,
                                Math.ceil((p.travellers.length - 1) / travellerPageSize) - 1,
                              ),
                            ),
                          );
                        }}
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>
                  {isEnabled(me, 'traveller.signin') && (
                    <PassportScan
                      label={t('Scan passport')}
                      fields={['name', 'nationality', 'birthDate', 'documentNumber']}
                      onApply={(fill) => {
                        setInvalidTraveller(null);
                        setImportBatchId(null);
                        setImportSelection(null);
                        setP((current) => ({
                          ...current,
                          travellers: current.travellers.map((row, n) =>
                            n === i ? { ...row, ...fill } : row,
                          ),
                        }));
                      }}
                    />
                  )}
                  <div className="form-grid">
                    <Field label={t('Full name')}>
                      <input
                        id={`traveller-${i}-name`}
                        aria-describedby={
                          invalidTraveller?.index === i && invalidTraveller.field === 'name'
                            ? 'traveller-error'
                            : undefined
                        }
                        required
                        minLength={2}
                        maxLength={160}
                        value={person.name}
                        onChange={(e) => updateTraveller(i, 'name', e.target.value)}
                      />
                    </Field>
                    <Field label={t('Nationality')}>
                      <CountrySelect
                        id={`traveller-${i}-nationality`}
                        aria-describedby={
                          invalidTraveller?.index === i && invalidTraveller.field === 'nationality'
                            ? 'traveller-error'
                            : undefined
                        }
                        required
                        value={person.nationality.toUpperCase()}
                        onChange={(code) => updateTraveller(i, 'nationality', code)}
                      />
                    </Field>
                    <Field label={t('Date of birth')}>
                      <input
                        id={`traveller-${i}-birthDate`}
                        aria-describedby={
                          invalidTraveller?.index === i && invalidTraveller.field === 'birthDate'
                            ? 'traveller-error'
                            : undefined
                        }
                        required
                        type="date"
                        min="1900-01-01"
                        max={new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10)}
                        value={person.birthDate}
                        onChange={(e) => updateTraveller(i, 'birthDate', e.target.value)}
                      />
                    </Field>
                    <Field
                      label={t('Travel document number')}
                      hint={
                        me.mode === 'demonstration'
                          ? t('Use a synthetic value such as TEST-001.')
                          : undefined
                      }
                    >
                      <input
                        id={`traveller-${i}-documentNumber`}
                        aria-describedby={
                          invalidTraveller?.index === i &&
                          invalidTraveller.field === 'documentNumber'
                            ? 'traveller-error'
                            : undefined
                        }
                        required
                        minLength={3}
                        maxLength={40}
                        autoComplete="off"
                        value={person.documentNumber}
                        onChange={(e) =>
                          updateTraveller(i, 'documentNumber', documentNumberInput(e.target.value))
                        }
                      />
                    </Field>
                    {/* Every roster asks gender once: group payment needs it for the ePolicy (H5). */}
                    <Field label={t('Gender')} hint={t('As on the travel document.')}>
                      <GenderSelect
                        id={`traveller-${i}-gender`}
                        value={person.gender}
                        onChange={(gender) => setGender(i, gender)}
                      />
                    </Field>
                  </div>
                </fieldset>
              );
            })}
          {travellerPages > 1 && (
            <nav className="page-controls traveller-pages" aria-label={t('Traveller pages')}>
              <span className="list-count">
                {t('Travellers')} {firstTraveller + 1}–
                {Math.min(firstTraveller + travellerPageSize, p.travellers.length)} {t('of')}{' '}
                {p.travellers.length}
              </span>
              <select
                aria-label={t('Traveller page')}
                value={travellerPage}
                onChange={(e) => setTravellerPage(Number(e.target.value))}
              >
                {Array.from({ length: travellerPages }, (_, page) => (
                  <option value={page} key={page}>
                    {t('Page')} {page + 1} {t('of')} {travellerPages}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="button secondary"
                disabled={travellerPage === 0}
                onClick={() => setTravellerPage(travellerPage - 1)}
              >
                {t('Previous travellers')}
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={travellerPage >= travellerPages - 1}
                onClick={() => setTravellerPage(travellerPage + 1)}
              >
                {t('Next travellers')}
              </button>
            </nav>
          )}
          <div className="roster-actions">
            <button
              type="button"
              className="button secondary"
              disabled={p.travellers.length >= 1000}
              onClick={() => {
                setInvalidTraveller(null);
                setImportBatchId(null);
                setImportSelection(null);
                setP({ ...p, travellers: [...p.travellers, emptyTraveller()] });
                setTravellerPage(Math.floor(p.travellers.length / travellerPageSize));
              }}
            >
              <Plus size={17} />
              {t('Add traveller')}
            </button>
            {workflow === 'insurance' &&
              me.role === 'customer' &&
              isEnabled(me, 'traveller.app') && (
                <PeoplePicker
                  me={me}
                  busy={busy}
                  act={act}
                  disabled={p.travellers.length >= 1000}
                  onAdd={(people) => {
                    setInvalidTraveller(null);
                    setImportBatchId(null);
                    setImportSelection(null);
                    // Copies only: blank rows give way, and a document already listed is skipped.
                    const kept = p.travellers.filter(
                      (row) => row.name.trim() || row.documentNumber.trim(),
                    );
                    const listed = new Set(kept.map((row) => row.documentNumber.trim()));
                    const travellers = [
                      ...kept,
                      ...people.filter((row) => !listed.has(row.documentNumber)),
                    ].slice(0, 1000);
                    setP({ ...p, travellers });
                    setTravellerPage(
                      Math.floor(Math.max(0, travellers.length - 1) / travellerPageSize),
                    );
                  }}
                />
              )}
            {!single && (
              <button type="button" className="text-link" onClick={template}>
                {t('Download CSV template')} <Download size={14} />
              </button>
            )}
          </div>
          {!single && (
            <>
              {preview?.errors.length ? (
                <p className="error-copy" role="alert">
                  {t('Manifest preview:')} {preview.errors[0].message}
                </p>
              ) : null}
              <details className="import-panel">
                <summary>
                  <Upload size={16} />
                  {t('Import a CSV or XLSX manifest')}
                </summary>
                <p>
                  {t(
                    'Preview up to 1,000 rows before replacing your draft manifest. Nothing is saved until you choose Save draft.',
                  )}
                </p>
                <Field label={t('CSV or XLSX file')}>
                  <input
                    type="file"
                    accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void chooseManifest(file);
                    }}
                  />
                </Field>
                <Field label={t('Or paste CSV')}>
                  <textarea
                    rows={4}
                    value={csv}
                    onChange={(e) => {
                      importGeneration.current++;
                      setCsv(e.target.value);
                      setPreview(null);
                      setErrorPage(0);
                      setValidPage(0);
                      setChosenRows([]);
                      setImportBatchId(null);
                      setImportSelection(null);
                      setSourceKind('csv');
                    }}
                    placeholder="name,nationality,birthDate,documentNumber"
                  />
                </Field>
                <button
                  type="button"
                  className="button secondary"
                  disabled={!csv || busy}
                  onClick={() => {
                    const generation = importGeneration.current;
                    void act(async () => {
                      const result = await api<{
                        rows: Traveller[];
                        errors: FieldError[];
                        batchId: string;
                        rowProofs: string[];
                        sourceRows: number[];
                      }>('/imports/preview', me, 'POST', { csv, caseId: detail.id, sourceKind });
                      if (generation === importGeneration.current) {
                        setPreview(result);
                        setErrorPage(0);
                        setValidPage(0);
                        setChosenRows([]);
                      }
                    }, false);
                  }}
                >
                  {t('Preview manifest')}
                </button>
                {preview && (
                  <div role="status">
                    <p>
                      {preview.rows.length} {t('valid rows ·')} {preview.errors.length}{' '}
                      {t('errors')}
                    </p>
                    {preview.errors
                      .slice(errorPage * errorPageSize, (errorPage + 1) * errorPageSize)
                      .map((e, i) => (
                        <p className="error-copy" key={errorPage * errorPageSize + i}>
                          {e.path}: {e.message}
                        </p>
                      ))}
                    {preview.errors.length > errorPageSize && (
                      <nav className="page-controls" aria-label={t('Manifest error pages')}>
                        <span className="list-count">
                          {t('Errors')} {errorPage * errorPageSize + 1}–
                          {Math.min((errorPage + 1) * errorPageSize, preview.errors.length)}{' '}
                          {t('of')} {preview.errors.length}
                        </span>
                        <button
                          type="button"
                          className="button secondary"
                          disabled={errorPage === 0}
                          onClick={() => setErrorPage(errorPage - 1)}
                        >
                          {t('Previous errors')}
                        </button>
                        <button
                          type="button"
                          className="button secondary"
                          disabled={(errorPage + 1) * errorPageSize >= preview.errors.length}
                          onClick={() => setErrorPage(errorPage + 1)}
                        >
                          {t('Next errors')}
                        </button>
                      </nav>
                    )}
                    {preview.errors.length > 0 && (
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() =>
                          downloadCsv(
                            'etravel-manifest-errors.csv',
                            [
                              'location,reason',
                              ...preview.errors.map(({ path, message }) =>
                                [path, message]
                                  .map((value) => `"${value.replaceAll('"', '""')}"`)
                                  .join(','),
                              ),
                            ].join('\r\n'),
                          )
                        }
                      >
                        {t('Download error report')}
                      </button>
                    )}
                    {preview.rows.length > 0 && preview.errors.length === 0 && (
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => {
                          setInvalidTraveller(null);
                          setP({ ...p, travellers: preview.rows });
                          setTravellerPage(0);
                          setImportBatchId(preview.batchId ?? null);
                          setImportSelection(null);
                          setPreview(null);
                        }}
                      >
                        {t('Replace draft manifest with these rows')}
                      </button>
                    )}
                    {preview.rows.length > 0 &&
                      preview.errors.length > 0 &&
                      preview.batchId &&
                      preview.rowProofs?.length === preview.rows.length &&
                      preview.sourceRows?.length === preview.rows.length && (
                        <fieldset className="valid-row-choices">
                          <legend>{t('Valid rows to apply')}</legend>
                          <p>
                            {t(
                              'Choose the valid rows that will replace the draft manifest. Invalid and unselected rows will stay out.',
                            )}
                          </p>
                          {preview.rows
                            .slice(
                              validPage * travellerPageSize,
                              (validPage + 1) * travellerPageSize,
                            )
                            .map((row, offset) => {
                              const index = validPage * travellerPageSize + offset;
                              return (
                                <label key={index}>
                                  <input
                                    type="checkbox"
                                    aria-label={`Select source row ${preview.sourceRows![index]}`}
                                    checked={chosenRows.includes(index)}
                                    onChange={(event) =>
                                      setChosenRows((current) =>
                                        event.target.checked
                                          ? [...current, index].sort((a, b) => a - b)
                                          : current.filter((value) => value !== index),
                                      )
                                    }
                                  />
                                  <span>
                                    {t('Source row')} {preview.sourceRows![index]}: {row.name} ·{' '}
                                    {row.nationality}
                                  </span>
                                </label>
                              );
                            })}
                          {preview.rows.length > travellerPageSize && (
                            <nav
                              className="page-controls"
                              aria-label={t('Valid manifest row pages')}
                            >
                              <span className="list-count">
                                {t('Valid rows')} {validPage * travellerPageSize + 1}–
                                {Math.min((validPage + 1) * travellerPageSize, preview.rows.length)}{' '}
                                {t('of')} {preview.rows.length}
                              </span>
                              <button
                                type="button"
                                className="button secondary"
                                disabled={validPage === 0}
                                onClick={() => setValidPage(validPage - 1)}
                              >
                                {t('Previous valid rows')}
                              </button>
                              <button
                                type="button"
                                className="button secondary"
                                disabled={
                                  (validPage + 1) * travellerPageSize >= preview.rows.length
                                }
                                onClick={() => setValidPage(validPage + 1)}
                              >
                                {t('Next valid rows')}
                              </button>
                            </nav>
                          )}
                          <button
                            type="button"
                            className="button secondary"
                            onClick={() => setChosenRows(preview.rows.map((_, index) => index))}
                          >
                            {t('Select all valid rows')}
                          </button>
                          <p className="selected-row-summary">
                            Selected source rows ({chosenRows.length}):{' '}
                            {chosenRows.length
                              ? chosenRows.map((index) => preview.sourceRows![index]).join(', ')
                              : t('None')}
                          </p>
                          <button
                            type="button"
                            className="button secondary"
                            disabled={chosenRows.length === 0}
                            onClick={() => {
                              setInvalidTraveller(null);
                              setP({
                                ...p,
                                travellers: chosenRows.map((index) => preview.rows[index]),
                              });
                              setTravellerPage(0);
                              setImportBatchId(preview.batchId ?? null);
                              setImportSelection(
                                chosenRows.map((index) => ({
                                  index,
                                  sourceRow: preview.sourceRows![index],
                                  proof: preview.rowProofs![index],
                                })),
                              );
                              setPreview(null);
                            }}
                          >
                            {t('Confirm and replace draft with')} {chosenRows.length}{' '}
                            {t('selected valid rows')}
                          </button>
                        </fieldset>
                      )}
                  </div>
                )}
              </details>
            </>
          )}
        </div>
        <div className="save-bar">
          <span>
            <LockKeyhole size={14} />
            {t('Your draft is private to this workspace.')}
          </span>
          <button className="button primary" disabled={busy}>
            {busy ? t('Saving…') : t('Save draft')} <Check size={17} />
          </button>
        </div>
      </form>
    </>
  );
}
