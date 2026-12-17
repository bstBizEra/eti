// EN/Lao for the traveller app. Same convention as the web (src/i18n.ts): the English text is
// the key, and the Lao drafts come from the web's dictionary (src/i18n.lo.ts) so both UIs
// share one set of reviewed strings. Strings the web does not have yet live in MOBILE_LO and
// should move into src/i18n.lo.ts when the web uses them. DRAFT: machine-assisted Lao
// pending review by a Lao speaker, as on the web.
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { LO } from '../../src/i18n.lo';
import { fonts } from './theme';

export type Lang = 'en' | 'lo';

const MOBILE_LO: Record<string, string> = {
  'Saved ePolicies': 'ePolicy ທີ່ບັນທຶກໄວ້',
  'Saved copy on this phone': 'ສຳເນົາທີ່ບັນທຶກໄວ້ໃນໂທລະສັບນີ້',
  'You are signed out. Sign in to refresh. Saved cards are removed when each trip ends.':
    'ທ່ານອອກຈາກລະບົບແລ້ວ. ເຂົ້າສູ່ລະບົບເພື່ອອັບເດດ. ບັດທີ່ບັນທຶກໄວ້ຈະຖືກລຶບເມື່ອແຕ່ລະການເດີນທາງສິ້ນສຸດ.',
  'Nothing saved on this phone.': 'ບໍ່ມີຫຍັງບັນທຶກໄວ້ໃນໂທລະສັບນີ້.',
  'Open saved ePolicies (offline)': 'ເປີດ ePolicy ທີ່ບັນທຶກໄວ້ (ອອບໄລນ໌)',
  'Shows the copy saved on this phone without signing in.':
    'ສະແດງສຳເນົາທີ່ບັນທຶກໄວ້ໃນໂທລະສັບນີ້ ໂດຍບໍ່ຕ້ອງເຂົ້າສູ່ລະບົບ.',
  Wallet: 'ກະເປົາ',
  Profile: 'ໂປຣໄຟລ໌',
  'Help & SOS': 'ຊ່ວຍເຫຼືອ ແລະ SOS',
  'My trips': 'ການເດີນທາງຂອງຂ້ອຍ',
  Language: 'ພາສາ',
  'Short reference': 'ເລກອ້າງອີງສັ້ນ',
  'Call directly from your phone. eTravel is not a monitored emergency service.':
    'ໂທໂດຍກົງຈາກໂທລະສັບຂອງທ່ານ. eTravel ບໍ່ແມ່ນບໍລິການສຸກເສີນທີ່ມີຄົນຕິດຕາມ.',
  'API server': 'ເຊີບເວີ API',
  // M1: sign-in, my trips, offline wallet.
  'Cannot reach the eTravel server. Check your connection and try again.':
    'ບໍ່ສາມາດເຊື່ອມຕໍ່ເຊີບເວີ eTravel ໄດ້. ກວດເບິ່ງການເຊື່ອມຕໍ່ຂອງທ່ານ ແລ້ວລອງໃໝ່.',
  'Enter the 6-digit code.': 'ໃສ່ລະຫັດ 6 ຕົວເລກ.',
  'One-time-code sign-in is switched off on this server.':
    'ການເຂົ້າສູ່ລະບົບດ້ວຍລະຫັດຄັ້ງດຽວຖືກປິດຢູ່ເຊີບເວີນີ້.',
  'This server uses the local development sender: no message was sent. A real code gateway is not chosen yet (ADR-016).':
    'ເຊີບເວີນີ້ໃຊ້ຕົວສົ່ງສຳລັບການພັດທະນາໃນເຄື່ອງ: ບໍ່ມີຂໍ້ຄວາມຖືກສົ່ງ. ຍັງບໍ່ທັນເລືອກຊ່ອງທາງສົ່ງລະຫັດແທ້ (ADR-016).',
  'Signing out removes your saved policies from this phone.':
    'ການອອກຈາກລະບົບຈະລຶບກົມມະທຳທີ່ບັນທຶກໄວ້ອອກຈາກໂທລະສັບນີ້.',
  'Trips you insure on the eTravel website appear here.':
    'ການເດີນທາງທີ່ທ່ານຊື້ປະກັນໄພຢູ່ເວັບໄຊ eTravel ຈະສະແດງຢູ່ນີ້.',
  'Your trips could not be loaded. Try again.': 'ບໍ່ສາມາດໂຫຼດການເດີນທາງຂອງທ່ານໄດ້. ລອງໃໝ່.',
  'This trip was not found.': 'ບໍ່ພົບການເດີນທາງນີ້.',
  'Opens the trip': 'ເປີດການເດີນທາງ',
  'Ministry review': 'ການກວດສອບຂອງກະຊວງ',
  Progress: 'ຄວາມຄືບໜ້າ',
  Done: 'ສຳເລັດ',
  'Demonstration only': 'ສາທິດເທົ່ານັ້ນ',
  Stopped: 'ຢຸດແລ້ວ',
  'Last updated {time}': 'ອັບເດດລ່າສຸດ {time}',
  'Showing the copy saved on this phone.': 'ກຳລັງສະແດງສຳເນົາທີ່ບັນທຶກໄວ້ໃນໂທລະສັບນີ້.',
  'Your policies could not be refreshed. Try again.': 'ບໍ່ສາມາດໂຫຼດກົມມະທຳຄືນໃໝ່ໄດ້. ລອງໃໝ່.',
  // M2: hospitals and clinics.
  'No hospitals or clinics here yet.': 'ຍັງບໍ່ມີໂຮງໝໍ ຫຼື ຄລີນິກຢູ່ບ່ອນນີ້.',
  // Notifications inbox and phone notifications (ADR-096).
  'Updates on your trips. A notification never confirms cover or a payment.':
    'ການອັບເດດກ່ຽວກັບການເດີນທາງຂອງທ່ານ. ການແຈ້ງເຕືອນບໍ່ເຄີຍຢືນຢັນການຄຸ້ມຄອງ ຫຼື ການຊຳລະເງິນ.',
  'Notifications could not be loaded. Try again.': 'ບໍ່ສາມາດໂຫຼດການແຈ້ງເຕືອນໄດ້. ລອງໃໝ່.',
  'No notifications yet.': 'ຍັງບໍ່ມີການແຈ້ງເຕືອນ.',
  'Mark all as read': 'ໝາຍທັງໝົດວ່າອ່ານແລ້ວ',
  Unread: 'ຍັງບໍ່ໄດ້ອ່ານ',
  'Marks it as read': 'ໝາຍວ່າອ່ານແລ້ວ',
  'Show older': 'ສະແດງອັນເກົ່າກວ່າ',
  'Notifications ({count} unread)': 'ການແຈ້ງເຕືອນ ({count} ຍັງບໍ່ໄດ້ອ່ານ)',
  'Opens your notifications': 'ເປີດການແຈ້ງເຕືອນຂອງທ່ານ',
  'Phone notifications': 'ການແຈ້ງເຕືອນໃນໂທລະສັບ',
  'On. This phone shows a short notice when a trip has an update.':
    'ເປີດຢູ່. ໂທລະສັບນີ້ຈະສະແດງແຈ້ງການສັ້ນໆເມື່ອການເດີນທາງມີການອັບເດດ.',
  'Off. Updates still appear in Notifications in the app.':
    'ປິດຢູ່. ການອັບເດດຍັງສະແດງຢູ່ໃນການແຈ້ງເຕືອນໃນແອັບ.',
  'Notifications are blocked for eTravel in your phone settings.':
    'ການແຈ້ງເຕືອນຂອງ eTravel ຖືກປິດກັ້ນໃນການຕັ້ງຄ່າໂທລະສັບຂອງທ່ານ.',
  'Phone notifications are not available on this build yet.':
    'ການແຈ້ງເຕືອນໃນໂທລະສັບຍັງບໍ່ພ້ອມໃຊ້ໃນເວີຊັນນີ້.',
  'A notice only says that there is an update and its trip reference. Details stay in the app.':
    'ແຈ້ງການບອກພຽງແຕ່ວ່າມີການອັບເດດ ແລະ ເລກອ້າງອີງການເດີນທາງ. ລາຍລະອຽດຢູ່ໃນແອັບເທົ່ານັ້ນ.',
  'Phone notifications could not be turned on. Try again.':
    'ບໍ່ສາມາດເປີດການແຈ້ງເຕືອນໃນໂທລະສັບໄດ້. ລອງໃໝ່.',
  'Turn on phone notifications': 'ເປີດການແຈ້ງເຕືອນໃນໂທລະສັບ',
  'Turn off phone notifications': 'ປິດການແຈ້ງເຕືອນໃນໂທລະສັບ',
  // M2 Help, SOS and buy cover (ADR-099), and the https guard (S9). DRAFT, pending review.
  'Open SOS': 'ເປີດ SOS',
  'Emergency numbers and sharing your location by text message':
    'ເບີໂທສຸກເສີນ ແລະ ການແບ່ງປັນທີ່ຢູ່ຂອງທ່ານທາງຂໍ້ຄວາມ',
  'Contact eTravel': 'ຕິດຕໍ່ eTravel',
  'Calls this number': 'ໂທຫາເບີນີ້',
  'Opens your email app': 'ເປີດແອັບອີເມວຂອງທ່ານ',
  'Opens the website': 'ເປີດເວັບໄຊ',
  'This is not an emergency line. In an emergency, call the numbers above.':
    'ນີ້ບໍ່ແມ່ນສາຍດ່ວນສຸກເສີນ. ໃນກໍລະນີສຸກເສີນ, ໃຫ້ໂທຫາເບີຂ້າງເທິງ.',
  'Support contact details are not published yet.': 'ຍັງບໍ່ທັນເຜີຍແຜ່ຂໍ້ມູນຕິດຕໍ່ຝ່າຍຊ່ວຍເຫຼືອ.',
  'Questions and answers': 'ຄຳຖາມ ແລະ ຄຳຕອບ',
  'Opens the help centre': 'ເປີດສູນຊ່ວຍເຫຼືອ',
  'Try fewer or different words.': 'ລອງໃຊ້ຄຳໜ້ອຍລົງ ຫຼື ຄຳອື່ນ.',
  'Shows the answer': 'ສະແດງຄຳຕອບ',
  'Hides the answer': 'ເຊື່ອງຄຳຕອບ',
  'Starts a demonstration quote and payment': 'ເລີ່ມໃບສະເໜີລາຄາ ແລະ ການຈ່າຍເງິນສາທິດ',
  'Trips you insure in the app or on the eTravel website appear here.':
    'ການເດີນທາງທີ່ທ່ານຊື້ປະກັນໄພໃນແອັບ ຫຼື ຢູ່ເວັບໄຊ eTravel ຈະສະແດງຢູ່ນີ້.',
  'Continues insuring this trip': 'ສືບຕໍ່ປະກັນການເດີນທາງນີ້',
  'During the pilot every step is a demonstration. No insurance policy is issued and nothing is charged.':
    'ໃນໄລຍະທົດລອງ ທຸກຂັ້ນຕອນແມ່ນການສາທິດ. ບໍ່ມີກົມທຳປະກັນໄພອອກໃຫ້ ແລະ ບໍ່ມີການເກັບເງິນ.',
  'During the pilot, enter synthetic or specimen details only, never your real passport.':
    'ໃນໄລຍະທົດລອງ, ໃຫ້ໃສ່ຂໍ້ມູນຈຳລອງ ຫຼື ຕົວຢ່າງເທົ່ານັ້ນ, ບໍ່ແມ່ນໜັງສືຜ່ານແດນແທ້ຂອງທ່ານ.',
  'Traveller {n}': 'ຜູ້ເດີນທາງ {n}',
  'Remove traveller {n}': 'ລຶບຜູ້ເດີນທາງ {n}',
  'Full name as on the document': 'ຊື່ ແລະ ນາມສະກຸນຕາມເອກະສານ',
  'Nationality (two-letter code)': 'ສັນຊາດ (ລະຫັດສອງຕົວອັກສອນ)',
  'Check this detail.': 'ກວດເບິ່ງຂໍ້ມູນນີ້.',
  'Open wallet': 'ເປີດກະເປົາ',
  'No insurer is pre-selected. A–E are placeholders with the same proposed price and benefits; no insurer offer or logo is approved.':
    'ບໍ່ມີບໍລິສັດປະກັນໄພໃດຖືກເລືອກໄວ້ລ່ວງໜ້າ. A–E ແມ່ນຕົວແທນທີ່ມີລາຄາ ແລະ ຜົນປະໂຫຍດທີ່ສະເໜີຄືກັນ; ຍັງບໍ່ມີຂໍ້ສະເໜີ ຫຼື ໂລໂກ້ຂອງບໍລິສັດປະກັນໄພໃດໄດ້ຮັບການອະນຸມັດ.',
  'Draft changed or was submitted. Refresh and retry.':
    'ສະບັບຮ່າງມີການປ່ຽນແປງ ຫຼື ຖືກສົ່ງແລ້ວ. ໂຫຼດຄືນ ແລ້ວລອງໃໝ່.',
  'Resolve the application checks.': 'ແກ້ໄຂການກວດສອບຄຳຮ້ອງ.',
  'Check the highlighted details and try again.': 'ກວດເບິ່ງຂໍ້ມູນທີ່ໝາຍໄວ້ ແລ້ວລອງໃໝ່.',
  'This proposed plan is unavailable for these travel dates.':
    'ແຜນທີ່ສະເໜີນີ້ບໍ່ມີໃຫ້ສຳລັບວັນທີເດີນທາງເຫຼົ່ານີ້.',
  'Enter the destination (at least 2 characters).': 'ໃສ່ຈຸດໝາຍປາຍທາງ (ຢ່າງໜ້ອຍ 2 ຕົວອັກສອນ).',
  'Enter dates as YYYY-MM-DD.': 'ໃສ່ວັນທີເປັນ ປປປປ-ດດ-ວວ (YYYY-MM-DD).',
  'The trip cannot start in the past.': 'ການເດີນທາງບໍ່ສາມາດເລີ່ມໃນອະດີດໄດ້.',
  'A trip can last 1 to 60 days. Choose an end date within 60 days of the start.':
    'ການເດີນທາງໃຊ້ເວລາໄດ້ 1 ຫາ 60 ມື້. ເລືອກວັນສິ້ນສຸດພາຍໃນ 60 ມື້ນັບແຕ່ວັນເລີ່ມ.',
  'The trip cannot end before it starts.': 'ການເດີນທາງບໍ່ສາມາດສິ້ນສຸດກ່ອນມັນເລີ່ມໄດ້.',
  'Enter the full name as on the document.': 'ໃສ່ຊື່ ແລະ ນາມສະກຸນຕາມເອກະສານ.',
  'Use a two-letter nationality code': 'ໃຊ້ລະຫັດສັນຊາດສອງຕົວອັກສອນ',
  'The date of birth cannot be in the future.': 'ວັນເດືອນປີເກີດບໍ່ສາມາດເປັນອະນາຄົດໄດ້.',
  'Enter the document number (3 to 40 characters).': 'ໃສ່ເລກເອກະສານ (3 ຫາ 40 ຕົວອັກສອນ).',
  // Data-input review H2/H3 (13 Dec 2026): pickers on the buy screen.
  'Choose a date': 'ເລືອກວັນທີ',
  'Use this date': 'ໃຊ້ວັນທີນີ້',
  Day: 'ວັນ',
  Year: 'ປີ',
  'No match.': 'ບໍ່ພົບລາຍການທີ່ກົງກັນ.',
  'Choose the province and district you are travelling to.':
    'ເລືອກແຂວງ ແລະ ເມືອງທີ່ທ່ານຈະເດີນທາງໄປ.',
  'Choose the trip dates.': 'ເລືອກວັນທີເດີນທາງ.',
  'Choose the date of birth.': 'ເລືອກວັນເດືອນປີເກີດ.',
  'Check the date of birth.': 'ກວດເບິ່ງວັນເດືອນປີເກີດ.',
  'Select province': 'ເລືອກແຂວງ',
  'Select district': 'ເລືອກເມືອງ',
  'Destination province': 'ແຂວງປາຍທາງ',
  'Destination district': 'ເມືອງປາຍທາງ',
  'Planned entry checkpoint (optional)': 'ດ່ານເຂົ້າທີ່ວາງແຜນ (ບໍ່ບັງຄັບ)',
  'Choose the province first.': 'ເລືອກແຂວງກ່ອນ.',
  'Gender (optional)': 'ເພດ (ບໍ່ບັງຄັບ)',
  'This build is set up without a secure (https) server address, so it cannot connect.':
    'ເວີຊັນນີ້ຕັ້ງຄ່າທີ່ຢູ່ເຊີບເວີທີ່ບໍ່ປອດໄພ (ບໍ່ແມ່ນ https), ຈຶ່ງບໍ່ສາມາດເຊື່ອມຕໍ່ໄດ້.',
};

/** Lao text for an English key, or the English text when there is no draft yet. */
export function translate(en: string, lang: Lang): string {
  if (lang === 'en') return en;
  return LO[en] ?? MOBILE_LO[en] ?? en;
}

type I18n = {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (en: string) => string;
  /** Font family for body text in the current language (undefined = platform font). */
  font: string | undefined;
  fontBold: string | undefined;
};

const I18nContext = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>('en');
  const value = useMemo<I18n>(
    () => ({
      lang,
      setLang,
      t: (en) => translate(en, lang),
      font: lang === 'lo' ? fonts.lao : undefined,
      fontBold: lang === 'lo' ? fonts.laoBold : undefined,
    }),
    [lang],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n outside I18nProvider');
  return value;
}
