import type { PersonRelationship } from '../../shared/contracts';
import { t } from '../i18n';

// Shared by My people and the insurance form's picker, without pulling in the QR code.
export const relationshipLabel = (r: PersonRelationship) =>
  t(
    {
      self: 'Me',
      spouse_partner: 'Spouse or partner',
      child: 'Child',
      parent: 'Parent',
      sibling: 'Sibling',
      friend: 'Friend',
      other: 'Other',
    }[r],
  );
export const ageLabel = (age: number | null) =>
  age === null ? '' : age === 1 ? t('1 year') : t('{n} years').replace('{n}', String(age));
