// One language at a time. App sets the language on each render from the header toggle;
// t() then returns the Lao draft for an English source string, or the English itself.
// DRAFT: Lao wording (i18n.lo.ts) is a machine-assisted draft pending review by a Lao speaker
// (PRODUCT.md: Lao linguistic and legal review is pending). Keys are the English UI text.
export type Lang = 'en' | 'lo';
let current: Lang = 'en';
export const setLang = (lang: Lang) => {
  current = lang;
};
export const getLang = () => current;
// The Lao dictionary is a separate chunk, loaded only when Lao is chosen. Until it has
// arrived t() returns the English source text.
let LO: Record<string, string> | null = null;
let pending: Promise<void> | null = null;
export const laoReady = () => LO !== null;
export const loadLao = (): Promise<void> =>
  (pending ??= import('./i18n.lo').then(
    (m) => {
      LO = m.LO;
    },
    (error: unknown) => {
      // Offline before the chunk was cached: stay in English and allow a later retry.
      pending = null;
      throw error;
    },
  ));
/** The Lao draft for an English source string whatever the chosen language, once loaded. */
export const laoText = (en: string) => LO?.[en] ?? null;
export const t = (en: string) => (current === 'lo' && LO ? (LO[en] ?? en) : en);
