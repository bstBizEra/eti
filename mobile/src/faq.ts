// Help centre answers (ADR-031) for the app: the web's own content, versioned in Git
// (src/traveller/helpContent.ts), so the app and the web never say different things. Only the
// language pick lives here.
import {
  helpContentVersion,
  helpEntries,
  searchHelp,
  type HelpEntry,
} from '../../src/traveller/helpContent';
import type { Lang } from './i18n';

export { helpContentVersion, helpEntries, searchHelp, type HelpEntry };

export const pick = <T>(value: { en: T; lo: T }, lang: Lang): T =>
  lang === 'lo' ? value.lo : value.en;

/** Results grouped by topic, in content order: one heading per run of the same topic. */
export function groupByTopic(entries: HelpEntry[], lang: Lang) {
  const groups: { topic: string; entries: HelpEntry[] }[] = [];
  for (const entry of entries) {
    const topic = pick(entry.topic, lang);
    const last = groups[groups.length - 1];
    if (last && last.topic === topic) last.entries.push(entry);
    else groups.push({ topic, entries: [entry] });
  }
  return groups;
}
