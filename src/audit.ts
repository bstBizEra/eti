import { label } from './lib';
import { t } from './i18n';
import type { AuditGroup } from '../shared/audit';

/** Readable wording for an audit action code such as "quote.offered.demo". */
export const auditLabel = (action: string) => {
  const text = action
    .split('.')
    .map((part) => {
      const code = part.toUpperCase();
      const known = label(code);
      if (known !== code.replaceAll('_', ' ').toLowerCase()) return known;
      // The dictionary holds the Lao word for each part of a trip's activity list.
      return t(
        part
          .replaceAll('_', ' ')
          .replace(/\bdemo\b/g, 'demonstration')
          .replace(/^teletour$/i, 'TeleTour')
          // Admin console actions (ADR-033).
          .replace(/^pii$/, 'personal data')
          // SOS desk drills (ADR-043).
          .replace(/^sos$/, 'SOS desk')
          .replace(/^role (staff|finance)$/, 'role set to $1'),
      );
    })
    .join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Filter choice wording; called at render time so the current language applies. */
export const auditGroupLabel = (group: AuditGroup | '') =>
  t(
    {
      '': 'All activity',
      application: 'Application changes',
      submission: 'Submissions',
      review: 'Officer reviews',
      insurance: 'Quotes, payment and insurer',
    }[group],
  );
