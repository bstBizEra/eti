// Shared pieces of the Settings screen: status badges, field labels, the kip input. Split from SettingsScreen.tsx (audit B5); see ADR-060.
import { useEffect, useId, useState } from 'react';
import { dateTime } from '../../lib';
import { t } from '../../i18n';
import {
  type SettingBody,
  type SettingStatus,
  type SettingVersion,
} from '../../../shared/settings';
import { AmountEcho } from '../../ui/Money';
import { amountText, parseAmount } from '../../../shared/money';

// One date-and-time format, in Lao on a Lao page (L1, 12 Dec test).
export const when = (iso: string | null) => (iso ? dateTime(iso) : '–');

const statusName = (status: SettingStatus) =>
  t(
    {
      draft: 'Draft',
      submitted: 'Awaiting decision',
      approved: 'Published · active',
      rejected: 'Rejected',
      retired: 'Replaced',
    }[status],
  );

const statusTone: Record<SettingStatus, string> = {
  draft: 'neutral',
  submitted: 'pending',
  approved: 'success',
  rejected: 'danger',
  retired: 'neutral',
};

export function Status({ status }: { status: SettingStatus }) {
  return (
    <span className={`badge ${statusTone[status]}`}>
      <span />
      {statusName(status)}
    </span>
  );
}

export const fieldLabels: Record<string, string> = {
  supportHotline: 'Support hotline',
  hotlineHours: 'Hotline hours',
  supportEmail: 'Support email',
  messagingNumber: 'Messaging number (WhatsApp, LINE)',
  website: 'Website',
  officeAddress: 'Office address',
  complaintsEmail: 'Complaints email',
  dataProtectionOwner: 'Data protection owner (role)',
  dataProtectionEmail: 'Data protection email',
};

export type Run = (method: string, path: string, body: unknown, done: string) => Promise<void>;

export type SecretChanges = Record<string, string | null>;

export type FieldsProps = {
  version: SettingVersion;
  body: SettingBody;
  setBody: (b: SettingBody) => void;
  issues: Map<string, string>;
  secrets: SecretChanges;
  setSecrets: (s: SecretChanges) => void;
};

/**
 * A price typed in whole kip ("69,500"), stored in minor units (H4). The figure under the
 * field shows the stored price, so a slip of a zero is visible before approval.
 */
export function KipField({
  label,
  minor,
  currency,
  onChange,
}: {
  label: string;
  minor: number;
  currency: string;
  onChange: (minor: number) => void;
}) {
  const id = useId();
  const [text, setText] = useState(() => amountText(minor, currency));
  // Follow a value changed elsewhere (reset, new band) unless the field holds unparsed text.
  useEffect(() => {
    const parsed = parseAmount(text, currency);
    if (parsed !== null && parsed !== minor) setText(amountText(minor, currency));
  }, [minor]);
  return (
    <label className="field">
      <span>
        {label} ({currency})
      </span>
      <input
        inputMode={currency === 'LAK' ? 'numeric' : 'decimal'}
        autoComplete="off"
        value={text}
        aria-describedby={id}
        aria-invalid={parseAmount(text, currency) === null || undefined}
        onChange={(e) => {
          setText(e.target.value);
          // An unreadable price is sent as 0, which the server refuses with a field message.
          onChange(parseAmount(e.target.value, currency) ?? 0);
        }}
      />
      <AmountEcho text={text} currency={currency} id={id} />
    </label>
  );
}
