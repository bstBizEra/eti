// One-time-code message text (ADR-098, retest finding NT7). One template for SMS and email,
// in the traveller's language when the app sent one, else Lao first and then English. It
// carries the code, its lifetime, a warning never to share it and, when Admin Settings has an
// approved support hotline (publicContacts, ADR-062), that number. Nothing else: no name, no
// account detail. The Lao lines are drafts for the Lao language review.
import type { DeliveryAdapter } from './notifyDelivery.js';
import type { OtpChannel, OtpMessage, OtpSender } from './otp.js';

export type OtpLang = 'en' | 'lo';

const phonePattern = /^\+?[0-9][0-9 ]{5,24}$/;

const copy = {
  en: {
    subject: 'Your eTravel sign-in code',
    code: (code: string, minutes: number) =>
      `Your eTravel code is ${code}. It expires in ${minutes} minutes.`,
    warning: 'Never share this code. eTravel staff will never ask for it.',
    help: (hotline: string) => `Help: ${hotline}`,
  },
  lo: {
    subject: 'ລະຫັດເຂົ້າສູ່ລະບົບ eTravel ຂອງທ່ານ',
    code: (code: string, minutes: number) =>
      `ລະຫັດ eTravel ຂອງທ່ານແມ່ນ ${code}. ໃຊ້ໄດ້ ${minutes} ນາທີ.`,
    warning: 'ຢ່າບອກລະຫັດນີ້ໃຫ້ຜູ້ໃດ. ພະນັກງານ eTravel ຈະບໍ່ຖາມລະຫັດນີ້.',
    help: (hotline: string) => `ຊ່ວຍເຫຼືອ: ${hotline}`,
  },
} as const;

export function otpMessageText(input: {
  code: string;
  minutes: number;
  lang?: OtpLang | null;
  hotline?: string | null;
}) {
  if (!/^\d{6}$/.test(input.code)) throw new Error('A one-time code is six digits.');
  const hotline =
    input.hotline && phonePattern.test(input.hotline.trim()) ? input.hotline.trim() : null;
  const block = (lang: OtpLang) =>
    [
      copy[lang].code(input.code, input.minutes),
      copy[lang].warning,
      ...(hotline ? [copy[lang].help(hotline)] : []),
    ].join('\n');
  if (input.lang === 'en' || input.lang === 'lo')
    return { subject: copy[input.lang].subject, text: block(input.lang) };
  return {
    subject: `${copy.lo.subject} · ${copy.en.subject}`,
    text: `${block('lo')}\n\n${block('en')}`,
  };
}

/**
 * The live one-time-code sender (ADR-098): hands the composed message to the same live email
 * and SMS adapters the notification worker uses. Built only when `otp.sms` or `otp.email` is
 * live (contract reference and provider settings present, ADR-047). It never returns the code
 * and never logs; a provider failure becomes one generic 503 for the caller.
 */
export class DeliveryOtpSender implements OtpSender {
  readonly live = true;
  readonly channels: OtpChannel[];
  constructor(private readonly adapters: Partial<Record<OtpChannel, DeliveryAdapter>>) {
    this.channels = (['email', 'sms'] as const).filter(
      (c) => adapters[c] && !adapters[c].synthetic,
    );
    if (!this.channels.length) throw new Error('A live one-time-code sender needs a live adapter.');
  }
  async send(message: OtpMessage) {
    const adapter = this.adapters[message.channel];
    if (!adapter || adapter.synthetic) throw new OtpDeliveryError('OTP_CHANNEL_UNAVAILABLE');
    try {
      await adapter.send({
        deliveryId: message.challengeId,
        channel: message.channel,
        destination: message.destination,
        subject: message.subject,
        text: message.text,
        data: { notificationId: message.challengeId, kind: 'otp' },
      });
    } catch {
      throw new OtpDeliveryError('OTP_SEND_FAILED');
    }
    return {};
  }
}

/** A sender could not hand the code over; `code` is a fixed word, never provider text. */
export class OtpDeliveryError extends Error {
  constructor(readonly code: 'OTP_CHANNEL_UNAVAILABLE' | 'OTP_SEND_FAILED') {
    super(code);
  }
}
