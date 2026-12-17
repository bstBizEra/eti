import { useEffect, useState } from 'react';
import { UserPlus } from 'lucide-react';
import {
  personRelationships,
  savedPeopleLimit,
  type PersonRelationship,
  type SavedPeoplePage,
  type SavedPerson,
  type Traveller,
} from '../../shared/contracts';
import { api, type ActionProps } from '../lib';
import { t } from '../i18n';
import { relationshipLabel } from './peopleLabels';

const sameKey = (name: string, birthDate: string, hint: string) =>
  `${name.trim().toLowerCase()}|${birthDate}|${hint.toUpperCase()}`;
const travellerKey = (row: Traveller) =>
  sameKey(row.name, row.birthDate, row.documentNumber.replace(/\s/g, '').slice(-3));
const personKey = (person: SavedPerson) =>
  sameKey(person.name, person.birthDate, person.documentHint);
const dismissKey = (caseId: string) => `etravel.saveTravellers.${caseId}`;

/**
 * M6, after payment: "Save these travellers for next time". Offers each traveller on the trip
 * who is not yet in My people (same name, birth date and document ending), with a relationship
 * to choose. Saving copies them into My people (ADR-026); the trip keeps no link to them.
 */
export function SaveTravellers({
  me,
  busy,
  act,
  caseId,
  travellers,
}: ActionProps & { caseId: string; travellers: Traveller[] }) {
  const [people, setPeople] = useState<SavedPerson[] | null>(null),
    [chosen, setChosen] = useState<Record<number, PersonRelationship | null>>({}),
    [done, setDone] = useState(0),
    [hidden, setHidden] = useState(() => {
      try {
        return localStorage.getItem(dismissKey(caseId)) === '1';
      } catch {
        return false;
      }
    });
  useEffect(() => {
    if (hidden) return;
    const abort = new AbortController();
    api<SavedPeoplePage>('/people', me, 'GET', undefined, abort.signal)
      .then((page) => setPeople(page.items))
      .catch(() => {});
    return () => abort.abort();
  }, [me, hidden, done]);
  if (hidden || !people) return null;
  const saved = new Set(people.map(personKey));
  const hasSelf = people.some((person) => person.relationship === 'self');
  const offered = travellers
    .map((row, index) => ({ row, index }))
    .filter(
      ({ row }) => row.name.trim() && row.documentNumber.trim() && !saved.has(travellerKey(row)),
    );
  const room = Math.max(0, savedPeopleLimit - people.length);
  if (!offered.length && !done) return null;
  const relationOf = (index: number): PersonRelationship | null =>
    index in chosen ? chosen[index] : null;
  const picked = offered.filter(({ index }) => relationOf(index));
  const close = () => {
    try {
      localStorage.setItem(dismissKey(caseId), '1');
    } catch {
      // Storage blocked: the offer simply shows again next time.
    }
    setHidden(true);
  };
  return (
    <section className="panel save-travellers" aria-labelledby={`save-travellers-${caseId}`}>
      <h2 id={`save-travellers-${caseId}`}>
        <UserPlus size={18} aria-hidden="true" /> {t('Save these travellers for next time')}
      </h2>
      {done > 0 && (
        <p className="notice" role="status">
          {t('{n} saved to My people.').replace('{n}', String(done))}
        </p>
      )}
      {offered.length > 0 && (
        <>
          <p className="muted">
            {t(
              'Next time you can add them with "Add from my people" instead of typing their details again. Choose who to save.',
            )}
          </p>
          <ul className="save-travellers-list">
            {offered.map(({ row, index }) => (
              <li key={index}>
                <label>
                  <input
                    type="checkbox"
                    checked={!!relationOf(index)}
                    disabled={!relationOf(index) && picked.length >= room}
                    onChange={(e) =>
                      setChosen({
                        ...chosen,
                        [index]: e.target.checked ? (hasSelf ? 'friend' : 'other') : null,
                      })
                    }
                  />
                  {row.name}
                </label>
                {relationOf(index) && (
                  <select
                    aria-label={`${t('Relationship')} · ${row.name}`}
                    value={relationOf(index)!}
                    onChange={(e) =>
                      setChosen({ ...chosen, [index]: e.target.value as PersonRelationship })
                    }
                  >
                    {personRelationships
                      .filter(
                        (r) =>
                          r !== 'self' ||
                          (!hasSelf &&
                            !picked.some(
                              ({ index: i }) => i !== index && relationOf(i) === 'self',
                            )),
                      )
                      .map((r) => (
                        <option key={r} value={r}>
                          {relationshipLabel(r)}
                        </option>
                      ))}
                  </select>
                )}
              </li>
            ))}
          </ul>
          {picked.length >= room && (
            <p className="muted">
              {t('You can keep up to {n} people.').replace('{n}', String(savedPeopleLimit))}
            </p>
          )}
        </>
      )}
      <div className="form-actions">
        <button type="button" className="button secondary" onClick={close}>
          {offered.length ? t('Not now') : t('Close')}
        </button>
        {offered.length > 0 && (
          <button
            type="button"
            className="button primary"
            disabled={busy || picked.length === 0}
            onClick={() =>
              void act(async () => {
                let count = 0;
                try {
                  for (const { row, index } of picked) {
                    await api('/people', me, 'POST', {
                      relationship: relationOf(index),
                      name: row.name,
                      nationality: row.nationality,
                      birthDate: row.birthDate,
                      documentNumber: row.documentNumber,
                      ...(row.gender ? { gender: row.gender } : {}),
                    });
                    count += 1;
                  }
                } finally {
                  // Saved ones drop out of the list when it reloads, even after a later failure.
                  setChosen({});
                  if (count) setDone((n) => n + count);
                }
              }, false)
            }
          >
            {t('Save to My people')}
          </button>
        )}
      </div>
    </section>
  );
}
