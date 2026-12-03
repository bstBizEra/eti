import { useEffect, useState } from 'react';
import { UsersRound } from 'lucide-react';
import { type SavedPeoplePage, type SavedPerson, type Traveller } from '../../shared/contracts';
import { api, type ActionProps } from '../lib';
import { BottomSheet } from '../ui/kit';
import { t } from '../i18n';
import { ageLabel, relationshipLabel } from './peopleLabels';

/**
 * "Add from my people" in the insurance form (ADR-026). The chosen people are copied into
 * the draft's travellers; the draft stays the source of truth and keeps no link to them.
 * The purchaser (signed-in account) is not added unless they pick their own "Me" entry.
 */
export function PeoplePicker({
  me,
  busy,
  act,
  disabled,
  onAdd,
}: ActionProps & { disabled?: boolean; onAdd: (travellers: Traveller[]) => void }) {
  const [open, setOpen] = useState(false),
    [people, setPeople] = useState<SavedPerson[] | null>(null),
    [failed, setFailed] = useState(false),
    [chosen, setChosen] = useState<string[]>([]);
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    setPeople(null);
    setFailed(false);
    setChosen([]);
    api<SavedPeoplePage>('/people', me, 'GET', undefined, abort.signal)
      .then((page) => setPeople(page.items))
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [open, me]);
  return (
    <>
      <button
        type="button"
        className="button secondary"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <UsersRound size={17} aria-hidden="true" />
        {t('Add from my people')}
      </button>
      <BottomSheet open={open} title={t('Add from my people')} onClose={() => setOpen(false)}>
        {failed ? (
          <p role="alert">{t('Your people could not load. Try again.')}</p>
        ) : !people ? (
          <p role="status">{t('Loading…')}</p>
        ) : people.length === 0 ? (
          <p>
            {t('No people saved yet')}. <a href="#people">{t('Save people in My people')}</a>
          </p>
        ) : (
          // Not a <form>: this sheet sits inside the draft form, and a nested submit would
          // reach the draft's own save handler.
          <div>
            <p className="muted">
              {t(
                'You stay the purchaser. Chosen people are copied into this trip as insured travellers.',
              )}
            </p>
            <fieldset className="people-picker" aria-label={t('Saved people')}>
              {people.map((person) => (
                <label key={person.id}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(person.id)}
                    onChange={(e) =>
                      setChosen(
                        e.target.checked
                          ? [...chosen, person.id]
                          : chosen.filter((id) => id !== person.id),
                      )
                    }
                  />
                  <span>
                    {person.name} · {relationshipLabel(person.relationship)}
                    {person.age !== null && <> · {ageLabel(person.age)}</>}
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="form-actions">
              <button
                type="button"
                className="button primary"
                disabled={busy || chosen.length === 0}
                onClick={() =>
                  void act(async () => {
                    const { travellers } = await api<{ travellers: Traveller[] }>(
                      '/people/travellers',
                      me,
                      'POST',
                      { ids: chosen },
                    );
                    onAdd(travellers);
                    setOpen(false);
                  }, false)
                }
              >
                {chosen.length
                  ? t('Add {n} to this trip').replace('{n}', String(chosen.length))
                  : t('Choose people to add')}
              </button>
            </div>
          </div>
        )}
      </BottomSheet>
    </>
  );
}
