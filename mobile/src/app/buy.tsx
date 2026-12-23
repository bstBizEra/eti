import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import type { Catalog } from '../../../shared/products';
import { ApiError, getJson, InsecureApiUrlError, isNetworkFailure } from '../api';
import {
  defaultTripDays,
  endAfterStartMove,
  lastTripEnd,
  tripEnd,
} from '../../../shared/tripDates';
import { COMMON_COUNTRIES } from '../../../shared/countries';
import { useAuth } from '../auth';
import {
  acceptQuote,
  blankTraveller,
  buyStep,
  createTrip,
  currentQuote,
  defaultPick,
  documentNumberInput,
  earliestBirthDate,
  estimate,
  genderLabel,
  latestTripDate,
  getAttempt,
  getCase,
  loadCatalog,
  loadInsurers,
  money,
  nextDay,
  productName,
  quoteExpired,
  requestQuote,
  saveTravellers,
  simulateAttempt,
  startAttempt,
  submitTrip,
  travellerFieldErrors,
  travellerProblems,
  travellerGenders,
  tripProblems,
  type BuyCase,
  type Insurer,
  type PaymentAttempt,
  type TravellerField,
  type TravellerInput,
} from '../buy';
import { Button, Card, Field, Loading, Notice, Screen, T } from '../components';
import { addDays, formatDate, formatDateTime, vientianeToday } from '../dates';
import { DateField, PickerField } from '../pickers';
import {
  checkpointOptions,
  countryOptions,
  destinationLabel,
  destinationPlace,
  destinationText,
  districtOptions,
  entryBorder,
  entryText,
  provinceOptions,
} from '../places';
import { useI18n } from '../i18n';
import { colors, space } from '../theme';

const STEPS = ['Trip details', 'Cover & travellers', 'Review & payment', 'ePolicy'];
const MAX_TRAVELLERS = 9;

/** A labelled checkbox: the whole row is the control (at least 44 pt). */
function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      onPress={() => onChange(!checked)}
      style={styles.option}
    >
      <View style={[styles.box, checked && styles.boxOn]}>
        {checked ? <T style={styles.boxMark}>✓</T> : null}
      </View>
      <T style={{ flex: 1 }}>{label}</T>
    </Pressable>
  );
}

/** One choice of a radio group. */
function Radio({
  label,
  detail,
  selected,
  disabled,
  onPress,
}: {
  label: string;
  detail?: string;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled: !!disabled }}
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      disabled={disabled}
      onPress={onPress}
      style={[styles.option, disabled && { opacity: 0.55 }]}
    >
      <View style={[styles.radio, selected && styles.radioOn]} />
      <View style={{ flex: 1 }}>
        <T bold>{label}</T>
        {detail ? <T style={styles.muted}>{detail}</T> : null}
      </View>
    </Pressable>
  );
}

/** A plain-word message (English key) for a failed call. */
function MoneyInReview({ state }: { state: 'checking' | 'refund' | 'twice' }) {
  const { t } = useI18n();
  if (state === 'twice')
    return (
      <Notice title={t('You may pay twice')}>
        {t(
          'Your earlier payment is still being checked. If you pay again, eTravel finance must return one of the two payments, and that can take time.',
        )}
      </Notice>
    );
  return state === 'checking' ? (
    <Notice title={t('We received a payment · it is being checked')}>
      {t(
        'A payment for this trip arrived, but too late or at a moment when it could not be used. Your trip is not paid yet. eTravel finance is checking it, so please do not pay again now.',
      )}
    </Notice>
  ) : (
    <Notice title={t('Your earlier payment is to be returned')}>
      {t(
        'eTravel finance could not use the payment that arrived for this trip and has recorded that the money must be returned. Your trip is not paid. You can pay again now.',
      )}
    </Notice>
  );
}
function failure(error: unknown): string {
  if (isNetworkFailure(error))
    return 'Cannot reach the eTravel server. Check your connection and try again.';
  if (error instanceof InsecureApiUrlError)
    return 'This build is set up without a secure (https) server address, so it cannot connect.';
  if (error instanceof ApiError) {
    if (error.code === 'VERSION_CONFLICT')
      return 'Draft changed or was submitted. Refresh and retry.';
    if (error.code === 'QUOTE_EXPIRED' || error.code === 'QUOTE_NOT_ACCEPTED')
      return 'This quote has expired. Request a fresh quote to continue.';
    if (error.code === 'SUBMISSION_INVALID') return 'Resolve the application checks.';
    if (error.code === 'VALIDATION_ERROR') return 'Check the highlighted details and try again.';
    if (error.code === 'PRODUCT_INELIGIBLE')
      return 'This proposed plan is unavailable for these travel dates.';
  }
  return 'That did not work. Try again.';
}

// Buy cover in the app (ADR-099): the web traveller's four steps against the same API. Every
// step is a demonstration: the quote is illustrative, payment is the synthetic simulator (no
// money moves, ADR-007/047) and nothing here is insurance coverage (ADR-011). A paid trip
// appears in the Wallet, as on the web.
export default function BuyScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const { t, lang } = useI18n();
  const { status } = useAuth();
  const today = vientianeToday();

  const [detail, setDetail] = useState<BuyCase | null>(null);
  const [loading, setLoading] = useState(!!params.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Step 1: trip.
  const [provinceId, setProvinceId] = useState('');
  const [districtId, setDistrictId] = useState('');
  const [checkpointId, setCheckpointId] = useState('');
  const [startDate, setStartDate] = useState(nextDay(today));
  // One default trip length from Settings service times (M7), as on the web.
  const [tripDays, setTripDays] = useState(defaultTripDays);
  const [topNationalities, setTopNationalities] = useState<readonly string[]>(COMMON_COUNTRIES);
  const [endDate, setEndDate] = useState(() => tripEnd(nextDay(today), defaultTripDays));
  const [endChosen, setEndChosen] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    // L7 (ADR-102): nationalities listed first come from Settings; the defaults until then.
    getJson<{ topNationalities?: string[] }>('/settings/reference-lists', { signal: abort.signal })
      .then((lists) => {
        if (Array.isArray(lists.topNationalities) && lists.topNationalities.length)
          setTopNationalities(lists.topNationalities);
      })
      .catch(() => {});
    getJson<{ defaultTripDays?: number }>('/settings/service-times', { signal: abort.signal })
      .then((times) => {
        if (typeof times.defaultTripDays === 'number' && times.defaultTripDays >= 1)
          setTripDays(times.defaultTripDays);
      })
      .catch(() => {});
    return () => abort.abort();
  }, []);
  useEffect(() => {
    if (!endChosen && !params.id) setEndDate(tripEnd(startDate, tripDays));
    // Only a new default moves an untouched end; start changes are handled where they happen.
  }, [tripDays]);
  const [tripTried, setTripTried] = useState(false);
  // Step 2: travellers.
  const [travellers, setTravellers] = useState<TravellerInput[]>([blankTraveller()]);
  const [travellersTried, setTravellersTried] = useState(false);
  const [serverInvalid, setServerInvalid] = useState<{ index: number; field: TravellerField }[]>(
    [],
  );
  const [attested, setAttested] = useState(false);
  // Step 3: cover.
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [insurers, setInsurers] = useState<Insurer[] | null>(null);
  const [insurerId, setInsurerId] = useState('');
  const [productId, setProductId] = useState('');
  const [accepted, setAccepted] = useState(false);
  // Step 4: pay.
  const [method, setMethod] = useState<'lao_qr' | 'card'>('lao_qr');
  const [attempt, setAttempt] = useState<PaymentAttempt | null>(null);

  // Money that arrived too late is being checked (ADR-109).
  const checking = attempt?.moneyInReview === 'checking';
  // An expired gateway code whose payment notice may only be late: nobody knows yet that no
  // money moved.
  const unconfirmed =
    attempt?.status === 'EXPIRED' &&
    attempt.provider === 'easypos-sandbox' &&
    !attempt.moneyInReview;
  const [payAgain, setPayAgain] = useState(false);
  useEffect(() => setPayAgain(false), [attempt?.id, checking]);

  const adoptCase = useCallback((c: BuyCase) => {
    setDetail(c);
    const saved = c.payload?.travellers;
    if (c.status === 'DRAFT' && Array.isArray(saved) && saved.length)
      setTravellers(saved.map((row) => ({ ...blankTraveller(), ...row })));
    setAttempt(c.payments[0]?.attempts?.[0] ?? null);
  }, []);

  const reload = useCallback(
    async (id: string) => {
      const fresh = await getCase(id);
      adoptCase(fresh);
      return fresh;
    },
    [adoptCase],
  );

  useEffect(() => {
    if (!params.id) return;
    let active = true;
    getCase(params.id)
      .then((c) => active && adoptCase(c))
      .catch((e) => active && setError(failure(e)))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [params.id, adoptCase]);

  const step = buyStep(detail);
  useEffect(() => {
    if (step !== 'cover' || catalog) return;
    void loadCatalog().then((c) => setCatalog(c ?? []));
    void loadInsurers().then((i) => setInsurers(i ?? []));
  }, [step, catalog]);
  useEffect(() => {
    if (catalog && detail && !productId)
      setProductId(defaultPick(catalog, detail.startDate, detail.endDate));
  }, [catalog, detail, productId]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return; // The session ended.
      if (e instanceof ApiError) setServerInvalid(travellerFieldErrors(e.fields));
      setError(failure(e));
      if (detail && e instanceof ApiError && e.status === 409)
        await reload(detail.id).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  // While an attempt is open, ask the server every 5 s (at most 190 times, enough for a
  // 15-minute gateway QR, ADR-106).
  const [polls, setPolls] = useState(0);
  useEffect(() => setPolls(0), [attempt?.id]);
  useEffect(() => {
    if (!attempt || attempt.status !== 'PENDING' || polls >= 190 || !detail) return;
    let active = true;
    const timer = setTimeout(() => {
      getAttempt(attempt.id)
        .then(async (next) => {
          if (!active) return;
          setAttempt(next);
          if (next.status !== 'PENDING') await reload(detail.id);
        })
        .catch(() => undefined)
        .finally(() => active && setPolls((n) => n + 1));
    }, 5000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [attempt, polls, detail, reload]);

  if (status === 'signedOut') return <Redirect href="/sign-in" />;

  const stepIndex = { trip: 0, travellers: 1, cover: 2, pay: 2, done: 3 }[step];
  const q = detail ? currentQuote(detail) : null;
  const payment = detail?.payments[0] ?? null;
  const place = destinationPlace(provinceId, districtId);
  const destination = place ? destinationText(place) : '';
  const border = checkpointId ? entryBorder(checkpointId) : undefined;
  const tripErrors = tripProblems({ destination, startDate, endDate }, today);
  const lastTripDay = latestTripDate(today);
  const travellerErrors = travellers.map((row) => travellerProblems(row, today));
  const travellersValid = travellerErrors.every((e) => Object.keys(e).length === 0);
  const fieldError = (index: number, field: TravellerField) => {
    const local = travellersTried ? travellerErrors[index]?.[field] : undefined;
    if (local) return t(local);
    return serverInvalid.some((s) => s.index === index && s.field === field)
      ? t('Check this detail.')
      : undefined;
  };
  const setTraveller = (index: number, patch: Partial<TravellerInput>) =>
    setTravellers((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const title = detail
    ? `${detail.destination || t('Destination not set')} · ${detail.reference}`
    : t('Start an insurance application');

  return (
    <Screen title={title}>
      <Notice title={t('Demonstration only')}>
        {t(
          'During the pilot every step is a demonstration. No insurance policy is issued and nothing is charged.',
        )}
      </Notice>
      <View
        accessibilityRole="text"
        accessibilityLabel={`${stepIndex + 1} / 4 · ${t(STEPS[stepIndex])}`}
      >
        <T style={styles.muted}>
          {`${stepIndex + 1} / 4 · `}
          <T bold>{t(STEPS[stepIndex])}</T>
        </T>
        <View style={styles.progress}>
          {STEPS.map((name, i) => (
            <View key={name} style={[styles.bar, i <= stepIndex && styles.barOn]} />
          ))}
        </View>
      </View>
      {error ? <Notice tone="error">{t(error)}</Notice> : null}
      {loading ? <Loading label={t('Loading…')} /> : null}

      {!loading && step === 'trip' ? (
        <Card>
          <T bold accessibilityRole="header">
            {t('Individual travel')}
          </T>
          <T style={styles.muted}>{t('For you and the people travelling with you.')}</T>
          {/* H2: the same province and district choice, and entry checkpoint, as the web. */}
          <PickerField
            label={t('Destination province')}
            options={provinceOptions(lang)}
            value={provinceId}
            placeholder={t('Select province')}
            onChange={(id) => {
              setProvinceId(id);
              setDistrictId('');
            }}
            error={tripTried && !provinceId ? t('Choose the province and district.') : undefined}
          />
          <PickerField
            label={t('Destination district')}
            options={provinceId ? districtOptions(provinceId, lang) : []}
            value={districtId}
            placeholder={provinceId ? t('Select district') : t('Choose the province first.')}
            disabled={!provinceId}
            onChange={setDistrictId}
            error={
              tripTried && provinceId && !districtId
                ? t('Choose the province and district.')
                : undefined
            }
          />
          <PickerField
            label={t('Planned entry checkpoint (optional)')}
            options={[
              { value: '', label: t('Manual / unknown checkpoint') },
              ...checkpointOptions(lang),
            ]}
            value={checkpointId}
            placeholder={t('Manual / unknown checkpoint')}
            onChange={setCheckpointId}
          />
          <T style={styles.muted}>
            {t('Reference only. This selection does not confirm an official address or permit.')}
          </T>
          {/* H3: dates from a picker, never before today (Vientiane), end never before start. */}
          <DateField
            label={t('Planned entry date / requested cover start')}
            value={startDate}
            min={today}
            max={lastTripDay}
            onChange={(day) => {
              setStartDate(day);
              setEndDate(
                endChosen ? endAfterStartMove(day, endDate, tripDays) : tripEnd(day, tripDays),
              );
            }}
          />
          <DateField
            label={t('Planned exit date / requested cover end')}
            value={endDate}
            min={startDate >= today ? startDate : today}
            max={
              startDate && lastTripEnd(startDate) < lastTripDay
                ? lastTripEnd(startDate)
                : lastTripDay
            }
            onChange={(day) => {
              setEndChosen(true);
              setEndDate(day);
            }}
          />
          <T style={styles.muted}>
            {t(
              'Requested dates are not confirmed cover dates. The insurer determines the actual policy period.',
            )}
          </T>
          {tripTried && tripErrors.length ? (
            <Notice tone="error">{tripErrors.map((p) => t(p)).join('\n')}</Notice>
          ) : null}
          <Button
            label={t('Continue to cover & travellers')}
            busy={busy}
            onPress={() => {
              setTripTried(true);
              if (tripErrors.length) return;
              void run(async () => {
                const created = await createTrip({
                  destination,
                  destinationPlace: place,
                  ...(border ? { entryBorder: border, entryPoint: entryText(border) } : {}),
                  startDate,
                  endDate,
                });
                router.setParams({ id: created.id });
                await reload(created.id);
              });
            }}
          />
        </Card>
      ) : null}

      {!loading && detail && step === 'travellers' ? (
        <Card>
          <T bold accessibilityRole="header">
            {t('Travellers')}
          </T>
          <T style={styles.muted}>
            {`${
              detail.payload.destinationPlace
                ? destinationLabel(
                    detail.payload.destinationPlace as Parameters<typeof destinationLabel>[0],
                    lang,
                  )
                : detail.destination
            } · ${formatDate(detail.startDate, lang)} – ${formatDate(detail.endDate, lang)}`}
          </T>
          <Notice>
            {t(
              'During the pilot, enter synthetic or specimen details only, never your real passport.',
            )}
          </Notice>
          {travellers.map((row, index) => (
            <View key={index} style={styles.traveller}>
              <T bold>{t('Traveller {n}').replace('{n}', String(index + 1))}</T>
              <Field
                label={t('Full name as on the document')}
                value={row.name}
                onChangeText={(v) => setTraveller(index, { name: v })}
                maxLength={160}
                autoCapitalize="words"
                error={fieldError(index, 'name')}
              />
              <PickerField
                label={t('Nationality')}
                options={countryOptions(lang, topNationalities)}
                value={row.nationality}
                placeholder={t('Choose')}
                onChange={(v) => setTraveller(index, { nationality: v })}
                firstCount={topNationalities.length}
                firstTitle={t('Common nationalities')}
                restTitle={t('All countries')}
                error={fieldError(index, 'nationality')}
              />
              <DateField
                label={t('Date of birth')}
                value={row.birthDate}
                min={earliestBirthDate}
                max={today}
                start={addDays(today, -30 * 365)}
                error={fieldError(index, 'birthDate')}
                onChange={(v) => setTraveller(index, { birthDate: v })}
              />
              <PickerField
                label={t('Gender (optional)')}
                hint={t('As on the travel document.')}
                options={travellerGenders.map((g) => ({ value: g, label: t(genderLabel[g]) }))}
                value={row.gender ?? ''}
                placeholder={t('Choose')}
                onChange={(v) =>
                  setTraveller(index, { gender: (v || undefined) as TravellerInput['gender'] })
                }
                error={fieldError(index, 'gender')}
              />
              <Field
                label={t('Document number')}
                value={row.documentNumber}
                onChangeText={(v) =>
                  setTraveller(index, { documentNumber: documentNumberInput(v) })
                }
                maxLength={40}
                autoCapitalize="characters"
                autoCorrect={false}
                error={fieldError(index, 'documentNumber')}
              />
              {travellers.length > 1 ? (
                <Button
                  variant="link"
                  label={t('Remove traveller {n}').replace('{n}', String(index + 1))}
                  onPress={() => setTravellers((rows) => rows.filter((_, i) => i !== index))}
                />
              ) : null}
            </View>
          ))}
          {travellers.length < MAX_TRAVELLERS ? (
            <Button
              variant="secondary"
              label={t('Add a traveller')}
              onPress={() => setTravellers((rows) => [...rows, blankTraveller()])}
            />
          ) : null}
          {detail.errors.length ? (
            <View style={styles.stack}>
              <T bold>{t('Application checks')}</T>
              {detail.errors.map((e, i) => (
                <T key={i} style={styles.problem}>
                  {t(e.message)}
                </T>
              ))}
            </View>
          ) : null}
          <Check
            label={t(
              'I have checked the traveller details and attest to this synthetic submission.',
            )}
            checked={attested}
            onChange={setAttested}
          />
          <Button
            label={t('Submit application')}
            busy={busy}
            disabled={!attested}
            onPress={() => {
              setTravellersTried(true);
              setServerInvalid([]);
              if (!travellersValid) return;
              void run(async () => {
                await saveTravellers(detail, travellers);
                const saved = await reload(detail.id);
                if (saved.errors.length) return;
                await submitTrip(saved);
                await reload(detail.id);
                setAttested(false);
              });
            }}
          />
        </Card>
      ) : null}

      {!loading && detail && step === 'cover' ? (
        <Card>
          <T bold accessibilityRole="header">
            {t('Proposed cover')}
          </T>
          <T style={styles.muted}>
            {`${detail.travellerCount} ${t('traveller(s) in the frozen roster.')}`}
          </T>
          {q && !q.acceptedAt && !quoteExpired(q) ? (
            <View style={styles.stack}>
              <T bold>{q.productName}</T>
              <View style={styles.total}>
                <T>{t('Total illustrative premium')}</T>
                <T bold style={styles.amount}>
                  {money(q.amountMinor, q.currency)}
                </T>
              </View>
              <T style={styles.muted}>
                {`${t('Expires')} ${formatDateTime(q.expiresAt, lang)} ${t('· terms')} ${q.termsVersion}${t('. No real cover is offered.')}`}
              </T>
              <Check
                label={t(
                  'I confirm the listed travellers, selected insurer and package, total, and sample terms. I understand this is a demonstration without coverage.',
                )}
                checked={accepted}
                onChange={setAccepted}
              />
              <Button
                label={t('Accept demonstration terms')}
                busy={busy}
                disabled={!accepted}
                onPress={() =>
                  void run(async () => {
                    await acceptQuote(q);
                    await reload(detail.id);
                    setAccepted(false);
                  })
                }
              />
            </View>
          ) : (
            <View style={styles.stack}>
              {q && quoteExpired(q) ? (
                <Notice>{t('This quote has expired. Request a fresh quote to continue.')}</Notice>
              ) : null}
              {!catalog || !insurers ? <Loading label={t('Loading…')} /> : null}
              {insurers ? (
                <View accessibilityRole="radiogroup" style={styles.stack}>
                  <T bold>{t('Choose one insurer · demonstration')}</T>
                  {insurers.map((i) => (
                    <Radio
                      key={i.id}
                      label={
                        lang === 'lo' && i.nameLo
                          ? i.nameLo
                          : i.name.replace(/^Placeholder insurer/, t('Placeholder insurer'))
                      }
                      selected={insurerId === i.id}
                      onPress={() => setInsurerId(i.id)}
                    />
                  ))}
                  <T style={styles.muted}>
                    {t(
                      'No insurer is pre-selected. A–E are placeholders with the same proposed price and benefits; no insurer offer or logo is approved.',
                    )}
                  </T>
                </View>
              ) : null}
              {catalog ? (
                <View accessibilityRole="radiogroup" style={styles.stack}>
                  <T bold>{t('Choose one package')}</T>
                  {catalog.map((p) => {
                    const price = estimate(
                      catalog,
                      p.id,
                      detail.startDate,
                      detail.endDate,
                      detail.travellerCount,
                    );
                    return (
                      <Radio
                        key={p.id}
                        label={productName(p, lang) || t(p.name)}
                        detail={
                          price
                            ? `${price.band.minDays}–${price.band.maxDays} ${t('day band ·')} ${money(price.perPerson, price.currency)} ${t('per person')}`
                            : t('Unavailable for these dates')
                        }
                        selected={productId === p.id}
                        disabled={!price}
                        onPress={() => setProductId(p.id)}
                      />
                    );
                  })}
                </View>
              ) : null}
              {catalog && productId
                ? (() => {
                    const price = estimate(
                      catalog,
                      productId,
                      detail.startDate,
                      detail.endDate,
                      detail.travellerCount,
                    );
                    return price ? (
                      <T style={styles.muted}>
                        {`${t('Estimated total')}: ${money(price.total, price.currency)}`}
                      </T>
                    ) : null;
                  })()
                : null}
              {!insurerId ? (
                <T style={styles.muted}>{t('Choose an insurer to get a quote.')}</T>
              ) : null}
              <Button
                label={
                  q && quoteExpired(q)
                    ? t('Request a fresh demonstration quote')
                    : t('Get demonstration quote')
                }
                busy={busy}
                disabled={
                  !insurerId ||
                  !catalog ||
                  !estimate(catalog, productId, detail.startDate, detail.endDate, 1)
                }
                onPress={() =>
                  void run(async () => {
                    adoptCase(await requestQuote(detail.id, productId, insurerId));
                  })
                }
              />
            </View>
          )}
        </Card>
      ) : null}

      {!loading && detail && q && step === 'pay' ? (
        <Card>
          <T style={styles.demoPay}>{t('Demonstration payment · no money moves')}</T>
          <View style={styles.total}>
            <T>{t('Total illustrative premium')}</T>
            <T bold style={styles.amount}>
              {money(q.amountMinor, q.currency)}
            </T>
          </View>
          {!attempt || attempt.status === 'EXPIRED' || attempt.status === 'FAILED' ? (
            <View style={styles.stack}>
              {attempt?.moneyInReview ? (
                <MoneyInReview state={checking && payAgain ? 'twice' : attempt.moneyInReview} />
              ) : unconfirmed ? (
                <Notice title={t('QR code expired · payment not confirmed yet')}>
                  {t(
                    'If you already paid, do not pay again. The confirmation can come late, and your trip then changes to paid. If you did not pay, get a new code.',
                  )}
                </Notice>
              ) : attempt ? (
                <Notice
                  title={
                    attempt.status === 'EXPIRED'
                      ? attempt.method === 'lao_qr'
                        ? t('QR code expired · no money moved')
                        : t('Payment window expired · no money moved')
                      : t('Payment failed · no money moved')
                  }
                >
                  {attempt.status === 'EXPIRED'
                    ? attempt.method === 'lao_qr'
                      ? t('This QR code can no longer be paid. Get a new code to try again.')
                      : t('This card attempt can no longer be completed. Start a new attempt.')
                    : t(
                        'The payment did not go through. You were not charged. You can try again; only one payment can ever succeed.',
                      )}
                </Notice>
              ) : null}
              {!payment ? (
                <View accessibilityRole="radiogroup" style={styles.stack}>
                  <T bold>{t('How would you like to pay?')}</T>
                  <Radio
                    label="LaoQR"
                    detail={t('Scan with your banking app. This demonstration QR cannot be paid.')}
                    selected={method === 'lao_qr'}
                    onPress={() => setMethod('lao_qr')}
                  />
                  <Radio
                    label={t('Card')}
                    detail={t('No card details are collected here.')}
                    selected={method === 'card'}
                    onPress={() => setMethod('card')}
                  />
                </View>
              ) : null}
              {unconfirmed || (checking && !payAgain) ? (
                <Button
                  label={t('Check again')}
                  busy={busy}
                  onPress={() =>
                    void run(async () => {
                      await reload(detail.id);
                    })
                  }
                />
              ) : null}
              <Button
                variant={unconfirmed || (checking && !payAgain) ? 'secondary' : 'primary'}
                label={
                  checking && !payAgain
                    ? t('Pay again anyway')
                    : unconfirmed
                      ? t('I did not pay · get a new code')
                      : attempt
                        ? attempt.status === 'EXPIRED' && attempt.method === 'lao_qr'
                          ? t('Get a new QR code')
                          : t('Try again')
                        : (payment?.method ?? method) === 'lao_qr'
                          ? t('Show LaoQR code')
                          : t('Continue to card payment')
                }
                busy={busy}
                onPress={() =>
                  // Paying again while the first money is checked takes a second step.
                  checking && !payAgain
                    ? setPayAgain(true)
                    : void run(async () => {
                        // The money may have arrived since the last look (ADR-109).
                        if (attempt?.provider === 'easypos-sandbox' && !attempt.moneyInReview) {
                          const now = await getAttempt(attempt.id);
                          if (now.moneyInReview) return setAttempt(now);
                          if (now.status === 'SUCCEEDED') return void (await reload(detail.id));
                        }
                        const chosen =
                          payment?.method === 'card' ? 'card' : payment ? 'lao_qr' : method;
                        setAttempt(await startAttempt(q, payment, chosen));
                        await reload(detail.id);
                      })
                }
              />
            </View>
          ) : attempt.status === 'PENDING' ? (
            <View style={styles.stack}>
              {attempt.moneyInReview ? <MoneyInReview state={attempt.moneyInReview} /> : null}
              <T bold accessibilityRole="header">
                {t('Waiting for payment')}
              </T>
              <T>
                {attempt.method === 'lao_qr'
                  ? t('Scan this code with your banking app. The page updates on its own.')
                  : t('Approve the payment with your card issuer. The page updates on its own.')}
              </T>
              {attempt.method === 'lao_qr' && attempt.qrPayload ? (
                <View
                  style={styles.qr}
                  accessible
                  accessibilityRole="image"
                  accessibilityLabel={
                    attempt.provider === 'easypos-sandbox'
                      ? t('Test LaoQR code. Do not pay it with real money.')
                      : t('Demonstration LaoQR code. It cannot be paid.')
                  }
                >
                  <QRCode value={attempt.qrPayload} size={220} />
                  <T style={styles.muted}>
                    {attempt.provider === 'easypos-sandbox'
                      ? t('Test QR · do not pay with real money')
                      : t('Demonstration QR · not payable')}
                  </T>
                </View>
              ) : null}
              <T style={styles.muted}>{`${t('Reference')}: ${attempt.reference}`}</T>
              <T
                style={styles.muted}
              >{`${t('Expires')} ${formatDateTime(attempt.expiresAt, lang)}`}</T>
              {attempt.provider === 'easypos-sandbox' ? null : (
                <View style={styles.simulator}>
                  <T bold accessibilityRole="header">
                    {t('Demonstration simulator')}
                  </T>
                  <T>{t('No bank is connected. Choose what the payer’s bank does.')}</T>
                  {(['success', 'failure', 'expire'] as const).map((outcome) => (
                    <Button
                      key={outcome}
                      variant="secondary"
                      disabled={busy}
                      label={
                        outcome === 'success'
                          ? t('Simulate: payer approves')
                          : outcome === 'failure'
                            ? t('Simulate: payment fails')
                            : attempt.method === 'lao_qr'
                              ? t('Simulate: QR code expires')
                              : t('Simulate: time runs out')
                      }
                      onPress={() =>
                        void run(async () => {
                          setAttempt(await simulateAttempt(attempt.id, outcome));
                          await reload(detail.id);
                        })
                      }
                    />
                  ))}
                </View>
              )}
              {attempt.provider === 'easypos-sandbox' && !attempt.qrPayload ? (
                <Button
                  label={t('Show LaoQR code')}
                  busy={busy}
                  onPress={() =>
                    void run(async () => {
                      setAttempt(await startAttempt(q, payment, 'lao_qr'));
                      await reload(detail.id);
                    })
                  }
                />
              ) : null}
              <T style={styles.muted}>
                {`${detail.reference} · ${t('Only one payment for this version can ever succeed.')}`}
              </T>
            </View>
          ) : null}
        </Card>
      ) : null}

      {!loading && detail && step === 'done' ? (
        <Card>
          {attempt?.status === 'SUCCEEDED' ? (
            <View style={styles.stack}>
              <T bold accessibilityRole="header">
                {t('Demonstration receipt · not a tax receipt')}
              </T>
              <T style={styles.muted}>
                {t(
                  'Demonstration payment recorded. No money moved and no cover is issued by this receipt.',
                )}
              </T>
              <T>{`${t('Reference')}: ${attempt.reference}`}</T>
              <T>{`${t('Amount')}: ${money(attempt.amountMinor, attempt.currency)}`}</T>
              <T>{`${t('Method')}: ${attempt.method === 'lao_qr' ? 'LaoQR' : t('Card')}`}</T>
              <T>{`${t('Time')}: ${formatDateTime(attempt.completedAt ?? attempt.createdAt, lang)}`}</T>
            </View>
          ) : null}
          <Notice
            title={
              detail.bind?.authority === 'delegated_demo'
                ? t('ePolicy issued after payment (demo)')
                : t('Payment simulated · ePolicy issuance pending')
            }
          >
            {detail.bind?.authority === 'delegated_demo'
              ? t(
                  'Issued right after the successful payment under delegated insurer authority. The insurer reviews it afterwards. Demonstration only: no insurance coverage until a signed delegation agreement exists.',
                )
              : t(
                  'No insurer policy number or ePolicy is available. This demonstration does not establish coverage.',
                )}
          </Notice>
          <Button label={t('Open wallet')} onPress={() => router.replace('/wallet')} />
          <Button variant="secondary" label={t('My trips')} onPress={() => router.replace('/')} />
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  problem: { color: colors.danger, fontSize: 14, lineHeight: 20 },
  stack: { gap: space.sm },
  traveller: {
    gap: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: space.md,
  },
  progress: { flexDirection: 'row', gap: space.xs, marginTop: space.xs },
  bar: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.line },
  barOn: { backgroundColor: colors.primary },
  option: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 48 },
  box: {
    width: 24,
    height: 24,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: { backgroundColor: colors.primary },
  boxMark: { color: colors.surface, fontSize: 16, lineHeight: 20 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: colors.primary },
  radioOn: { borderWidth: 7 },
  total: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  amount: { fontSize: 20, color: colors.deepTeal },
  demoPay: { color: colors.demoStripColor, fontSize: 14 },
  qr: { alignItems: 'center', gap: space.sm, padding: space.md, backgroundColor: colors.surface },
  simulator: {
    gap: space.sm,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.badgeDemoOutline,
    borderRadius: 8,
    padding: space.md,
  },
});
