// Phase 0 quality gate: the first download must stay small on slow mobile networks.
// Measures what index.html loads before any lazy portal bundle: the entry script, its
// modulepreloads and the stylesheet, gzip-compressed, against fixed budgets.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

export const budgets = { script: 200 * 1024, style: 30 * 1024 };

export function initialAssets(html: string) {
  const attr = (tag: string, name: string) => tag.match(new RegExp(`${name}="([^"]+)"`))?.[1];
  const tags = html.match(/<(script|link)\b[^>]*>/g) ?? [];
  const scripts = tags
    .filter(
      (t) =>
        (t.startsWith('<script') && t.includes('type="module"')) || /rel="modulepreload"/.test(t),
    )
    .map((t) => attr(t, 'src') ?? attr(t, 'href'))
    .filter((p): p is string => !!p?.startsWith('/assets/'));
  const styles = tags
    .filter((t) => /rel="stylesheet"/.test(t))
    .map((t) => attr(t, 'href'))
    .filter((p): p is string => !!p?.startsWith('/assets/'));
  return { scripts, styles };
}

export function measure(dir: string) {
  const { scripts, styles } = initialAssets(readFileSync(join(dir, 'index.html'), 'utf8'));
  if (!scripts.length) throw new Error('No entry script found in index.html.');
  const size = (paths: string[]) =>
    paths.reduce((sum, p) => sum + gzipSync(readFileSync(join(dir, p))).length, 0);
  return { script: size(scripts), style: size(styles), scripts, styles };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = measure('dist/web');
  const kb = (n: number) => (n / 1024).toFixed(1) + ' KB';
  console.log(`Initial JS ${kb(result.script)} gzip (budget ${kb(budgets.script)})`);
  console.log(`Initial CSS ${kb(result.style)} gzip (budget ${kb(budgets.style)})`);
  if (result.script > budgets.script || result.style > budgets.style) {
    console.error('Bundle budget exceeded. Lazy-load the new code or raise the budget by ADR.');
    process.exit(1);
  }
}
