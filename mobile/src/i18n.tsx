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
  Wallet: 'ກະເປົາ',
  Profile: 'ໂປຣໄຟລ໌',
  'Help & SOS': 'ຊ່ວຍເຫຼືອ ແລະ SOS',
  'My trips': 'ການເດີນທາງຂອງຂ້ອຍ',
  Language: 'ພາສາ',
  'Short reference': 'ເລກອ້າງອີງສັ້ນ',
  'Sign-in arrives in a later milestone.': 'ການເຂົ້າສູ່ລະບົບຈະມາໃນໄລຍະຕໍ່ໄປ.',
  'Your trips will appear here after sign-in.':
    'ການເດີນທາງຂອງທ່ານຈະສະແດງຢູ່ນີ້ຫຼັງຈາກເຂົ້າສູ່ລະບົບ.',
  'Call directly from your phone. eTravel is not a monitored emergency service.':
    'ໂທໂດຍກົງຈາກໂທລະສັບຂອງທ່ານ. eTravel ບໍ່ແມ່ນບໍລິການສຸກເສີນທີ່ມີຄົນຕິດຕາມ.',
  'API server': 'ເຊີບເວີ API',
  'Sample card': 'ບັດຕົວຢ່າງ',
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
