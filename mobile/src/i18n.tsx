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
