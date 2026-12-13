import { useEffect, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import { Pencil, Plus, Share2, Trash2, UsersRound, ChevronLeft, Copy } from 'lucide-react';
import {
  adultAge,
  personRelationships,
  type PersonClaimLink,
  type PersonClaimResult,
  type PersonRelationship,
  type SavedPeoplePage,
  type SavedPerson,
  type TravellerGender,
} from '../../shared/contracts';
import { api, date, type ActionProps } from '../lib';
import { CountrySelect, Field, GenderSelect, documentNumberInput } from '../components';
import { BottomSheet } from '../ui/kit';
import { t } from '../i18n';
import { ageLabel, relationshipLabel } from './peopleLabels';

// "My people" (ADR-026): insured candidates the signed-in purchaser keeps for later trips.
// The purchaser is always the signed-in account. Details are copied into a draft when added
// to a trip; nothing here links a case to a saved person.

const accessNotice =
  'Claiming records the request only. It does not give access to the policy yet: purchaser representation and delivery to insured people await owner approval (ADR-012).';

type Form = {
  relationship: PersonRelationship;
  name: string;
  birthDate: string;
  nationality: string;
  documentNumber: string;
  gender?: TravellerGender;
};
const blank: Form = {
  relationship: 'friend',
  name: '',
  birthDate: '',
  nationality: 'LA',
  documentNumber: '',
};

export function PeopleScreen({ me, busy, act }: ActionProps) {
  const [page, setPage] = useState<SavedPeoplePage | null>(null),
    [loadError, setLoadError] = useState(false),
    [reload, setReload] = useState(0),
    [editing, setEditing] = useState<SavedPerson | 'new' | null>(null),
    [form, setForm] = useState<Form>(blank),
    [removing, setRemoving] = useState<SavedPerson | null>(null),
    [sharing, setSharing] = useState<{ person: SavedPerson; link: PersonClaimLink } | null>(null),
    [qr, setQr] = useState(''),
    [copied, setCopied] = useState(false),
    [notice, setNotice] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    setLoadError(false);
    api<SavedPeoplePage>('/people', me, 'GET', undefined, abort.signal)
      .then(setPage)
      .catch(() => {
        if (!abort.signal.aborted) setLoadError(true);
      });
    return () => abort.abort();
  }, [me, reload]);
  const shareUrl = sharing
    ? `${location.origin}${location.pathname}#claim-policy/${sharing.link.token}`
    : '';
  useEffect(() => {
    setQr('');
    setCopied(false);
    if (!shareUrl) return;
    let live = true;
    void QRCode.toDataURL(shareUrl, { width: 208, margin: 2 }).then((url) => live && setQr(url));
    return () => {
      live = false;
    };
  }, [shareUrl]);
  const hasSelf = page?.items.some((p) => p.relationship === 'self');
  const startEdit = (person: SavedPerson | 'new') => {
    setNotice('');
    setEditing(person);
    setForm(
      person === 'new'
        ? { ...blank, relationship: hasSelf || page?.items.length ? 'friend' : 'self' }
        : {
            relationship: person.relationship,
            name: person.name,
            birthDate: person.birthDate,
            nationality: person.nationality,
            documentNumber: '',
            gender: person.gender,
          },
    );
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    void act(async () => {
      const { documentNumber, ...rest } = form;
      if (editing === 'new') await api<SavedPerson>('/people', me, 'POST', form);
      else
        await api<SavedPerson>(`/people/${editing.id}`, me, 'PUT', {
          ...rest,
          ...(documentNumber.trim() ? { documentNumber } : {}),
          expectedVersion: editing.version,
        });
      setNotice(
        (editing === 'new' ? t('{name} was added.') : t('{name} was saved.')).replace(
          '{name}',
          form.name.trim(),
        ),
      );
      setEditing(null);
      setReload((n) => n + 1);
    }, false);
  };
  if (editing) {
    const isNew = editing === 'new';
    return (
      <div className="people-screen">
        <button type="button" className="text-link back-link" onClick={() => setEditing(null)}>
          <ChevronLeft size={16} aria-hidden="true" /> {t('My people')}
        </button>
        <h1>{isNew ? t('Add a person') : t('Edit person')}</h1>
        <form className="panel people-form" onSubmit={save}>
          <Field label={t('Full name')} hint={t('As it appears on the travel document.')}>
            <input
              required
              minLength={2}
              maxLength={160}
              autoComplete="off"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </Field>
          <Field label={t('Relationship to you')}>
            <select
              value={form.relationship}
              onChange={(e) =>
                setForm({ ...form, relationship: e.target.value as PersonRelationship })
              }
            >
              {personRelationships
                .filter(
                  (r) =>
                    r !== 'self' ||
                    !hasSelf ||
                    (editing !== 'new' && editing.relationship === 'self'),
                )
                .map((r) => (
                  <option key={r} value={r}>
                    {relationshipLabel(r)}
                  </option>
                ))}
            </select>
          </Field>
          <Field label={t('Date of birth')}>
            <input
              type="date"
              required
              min="1900-01-01"
              max={new Date().toISOString().slice(0, 10)}
              value={form.birthDate}
              onChange={(e) => setForm({ ...form, birthDate: e.target.value })}
            />
          </Field>
          <Field label={t('Nationality')}>
            <CountrySelect
              required
              value={form.nationality}
              onChange={(code) => setForm({ ...form, nationality: code })}
            />
          </Field>
          <Field label={t('Gender')} hint={t('As on the travel document.')}>
            <GenderSelect value={form.gender} onChange={(gender) => setForm({ ...form, gender })} />
          </Field>
          <Field
            label={t('Travel document number')}
            hint={
              isNew
                ? t('Stored encrypted. Use synthetic numbers in this demonstration.')
                : t('Ends in {hint}. Leave empty to keep it.').replace(
                    '{hint}',
                    editing.documentHint,
                  )
            }
          >
            <input
              required={isNew}
              minLength={3}
              maxLength={40}
              autoComplete="off"
              spellCheck={false}
              value={form.documentNumber}
              onChange={(e) =>
                setForm({ ...form, documentNumber: documentNumberInput(e.target.value) })
              }
            />
          </Field>
          <div className="form-actions">
            <button className="button primary" disabled={busy}>
              {busy ? t('Saving…') : isNew ? t('Add person') : t('Save changes')}
            </button>
            <button type="button" className="button secondary" onClick={() => setEditing(null)}>
              {t('Cancel')}
            </button>
          </div>
        </form>
      </div>
    );
  }
  return (
    <div className="people-screen">
      <a className="text-link back-link" href="#me">
        <ChevronLeft size={16} aria-hidden="true" /> {t('Me')}
      </a>
      <div className="traveller-heading">
        <h1>{t('My people')}</h1>
        {page && page.items.length < page.limit && (
          <button type="button" className="button primary" onClick={() => startEdit('new')}>
            <Plus size={18} aria-hidden="true" /> {t('Add person')}
          </button>
        )}
      </div>
      <p className="traveller-note">
        {t(
          'People you often insure. You stay the purchaser; add them to a trip as insured travellers.',
        )}
      </p>
      {notice && (
        <p className="people-notice" role="status">
          {notice}
        </p>
      )}
      {!page ? (
        loadError ? (
          <div className="panel" role="alert">
            <p>{t('Your people could not load. Try again.')}</p>
            <button className="button secondary" onClick={() => setReload((n) => n + 1)}>
              {t('Retry')}
            </button>
          </div>
        ) : (
          <div className="panel" role="status">
            {t('Loading…')}
          </div>
        )
      ) : page.items.length === 0 ? (
        <div className="panel people-empty">
          <UsersRound size={32} aria-hidden="true" />
          <h2>{t('No people saved yet')}</h2>
          <p>
            {t('Save yourself, family and friends once, then add them to any trip in one step.')}
          </p>
          <button type="button" className="button primary" onClick={() => startEdit('new')}>
            <Plus size={18} aria-hidden="true" /> {t('Add your first person')}
          </button>
        </div>
      ) : (
        <ul className="people-list" aria-label={t('Saved people')}>
          {page.items.map((person) => {
            const child = person.age !== null && person.age < adultAge;
            const canShare =
              person.relationship !== 'self' && !child && person.claim.status !== 'claimed';
            return (
              <li key={person.id} className="people-card">
                <div className="people-card-main">
                  <h2>{person.name}</h2>
                  <p>
                    {relationshipLabel(person.relationship)}
                    {person.age !== null && <> · {ageLabel(person.age)}</>}
                    {' · '}
                    {person.nationality}
                  </p>
                  <p className="muted">
                    {t('Document ending {hint}').replace('{hint}', person.documentHint)}
                  </p>
                  {person.claim.status === 'claimed' && (
                    <p className="people-claim">
                      {t('Claim recorded {date}').replace(
                        '{date}',
                        date(person.claim.claimedAt.slice(0, 10)),
                      )}
                    </p>
                  )}
                  {person.claim.status === 'link_active' && (
                    <p className="people-claim">
                      {t('Claim link open until {date}').replace(
                        '{date}',
                        date(person.claim.expiresAt.slice(0, 10)),
                      )}
                    </p>
                  )}
                  {child && <p className="muted">{t('Under 18: no claim link.')}</p>}
                </div>
                <div className="people-card-actions">
                  <button
                    type="button"
                    className="button secondary"
                    aria-label={t('Edit {name}').replace('{name}', person.name)}
                    onClick={() => startEdit(person)}
                  >
                    <Pencil size={16} aria-hidden="true" /> {t('Edit')}
                  </button>
                  {canShare && (
                    <button
                      type="button"
                      className="button secondary"
                      aria-label={t('Share claim link with {name}').replace('{name}', person.name)}
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          const link = await api<PersonClaimLink>(
                            `/people/${person.id}/claim-link`,
                            me,
                            'POST',
                          );
                          setSharing({ person, link });
                          setReload((n) => n + 1);
                        }, false)
                      }
                    >
                      <Share2 size={16} aria-hidden="true" /> {t('Claim link')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="button secondary danger"
                    aria-label={t('Delete {name}').replace('{name}', person.name)}
                    onClick={() => setRemoving(person)}
                  >
                    <Trash2 size={16} aria-hidden="true" /> {t('Delete')}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <BottomSheet
        open={!!removing}
        title={t('Delete {name}?').replace('{name}', removing?.name ?? '')}
        onClose={() => setRemoving(null)}
      >
        <p>
          {t(
            'This removes the saved details from My people. Trips that already include this person keep their own copy.',
          )}
        </p>
        <div className="form-actions">
          <button
            type="button"
            className="button primary danger"
            disabled={busy}
            onClick={() => {
              const person = removing!;
              void act(async () => {
                await api(`/people/${person.id}?expectedVersion=${person.version}`, me, 'DELETE');
                setRemoving(null);
                setNotice(t('{name} was deleted.').replace('{name}', person.name));
                setReload((n) => n + 1);
              }, false);
            }}
          >
            {t('Delete')}
          </button>
          <button type="button" className="button secondary" onClick={() => setRemoving(null)}>
            {t('Cancel')}
          </button>
        </div>
      </BottomSheet>
      <BottomSheet
        open={!!sharing}
        title={t('Claim link for {name}').replace('{name}', sharing?.person.name ?? '')}
        onClose={() => setSharing(null)}
      >
        <p>
          {t(
            'Send this link to {name} only. It works once, for a signed-in traveller, until {date}.',
          )
            .replace('{name}', sharing?.person.name ?? '')
            .replace('{date}', sharing ? date(sharing.link.expiresAt.slice(0, 10)) : '')}
        </p>
        {qr && (
          <img
            className="people-qr"
            src={qr}
            width={208}
            height={208}
            alt={t('QR code for the claim link')}
          />
        )}
        <Field label={t('Claim link')}>
          <input readOnly value={shareUrl} onFocus={(e) => e.target.select()} />
        </Field>
        <p className="people-access-note">{t(accessNotice)}</p>
        <div className="form-actions">
          <button
            type="button"
            className="button primary"
            onClick={() =>
              void navigator.clipboard
                ?.writeText(shareUrl)
                .then(() => setCopied(true))
                .catch(() => setCopied(false))
            }
          >
            <Copy size={16} aria-hidden="true" /> {copied ? t('Copied') : t('Copy link')}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => {
              const person = sharing!.person;
              void act(async () => {
                await api(`/people/${person.id}/claim-link`, me, 'DELETE');
                setSharing(null);
                setReload((n) => n + 1);
              }, false);
            }}
          >
            {t('Cancel link')}
          </button>
        </div>
      </BottomSheet>
    </div>
  );
}

/** The screen a claim link opens. Redeeming records intent only (ADR-012 PENDING). */
export function ClaimPolicy({ me, busy, act, token }: ActionProps & { token: string }) {
  const [result, setResult] = useState<PersonClaimResult | null>(null);
  return (
    <div className="people-screen">
      <h1>{t('Claim your policy view')}</h1>
      <div className="panel people-form">
        {result ? (
          <p role="status">
            <strong>{t('Your claim is recorded.')}</strong> {t(accessNotice)}
          </p>
        ) : (
          <>
            <p>
              {t(
                'Someone who insured you on a trip shared this link so you can see your own policy in your account.',
              )}
            </p>
            <p className="people-access-note">{t(accessNotice)}</p>
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  setResult(await api<PersonClaimResult>('/people/claims', me, 'POST', { token }));
                }, false)
              }
            >
              {t('Record my claim')}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
