// The insurer directory for screens (ADR-062): GET /api/v1/insurers, loaded once per page and
// shared. Until it answers, or when it fails, the synthetic placeholders A-E stand in, so a
// screen never waits on it. Signed-out readable; public fields only.
import { useEffect, useState } from 'react';
import { insurers as placeholders } from '../shared/products';
import type { PublicInsurer, PublicInsurers } from '../shared/settings';
import { t } from './i18n';

export type DirectoryInsurer = Pick<
  PublicInsurer,
  'id' | 'mark' | 'status' | 'logo' | 'hotline' | 'claimsEmail' | 'synthetic'
> & { name: string; nameLo: string | null };

const fallback: DirectoryInsurer[] = placeholders.map((p) => ({
  id: p.id,
  name: p.name,
  nameLo: null,
  mark: p.mark,
  status: 'active',
  logo: null,
  hotline: null,
  claimsEmail: null,
  synthetic: true,
}));

let loading: Promise<DirectoryInsurer[]> | null = null;
function load() {
  loading ??= fetch('/api/v1/insurers', { credentials: 'same-origin' })
    .then((r) => (r.ok ? (r.json() as Promise<PublicInsurers>) : Promise.reject(r.status)))
    .then((d) =>
      d.insurers.map((p) => ({
        id: p.id,
        name: p.name.en,
        nameLo: p.name.lo,
        mark: p.mark,
        status: p.status,
        logo: p.logo,
        hotline: p.hotline,
        claimsEmail: p.claimsEmail,
        synthetic: p.synthetic,
      })),
    )
    .catch(() => {
      loading = null;
      return fallback;
    });
  return loading;
}

/** Every listed insurer (any status), placeholders until the directory loads. */
export function useInsurers(): DirectoryInsurer[] {
  const [list, setList] = useState(fallback);
  useEffect(() => {
    let active = true;
    void load().then((l) => active && setList(l));
    return () => {
      active = false;
    };
  }, []);
  return list;
}

// Placeholder insurer names are 'Placeholder insurer X'; translate the words, keep the letter.
export const insurerName = (name?: string) =>
  name?.replace(/^Placeholder insurer/, t('Placeholder insurer'));

export const insurerLogoUrl = (sha: string) => `/api/v1/settings/assets/${sha}`;
/** Brand id -> display name, for receipts and summaries. */
export const insurerNames = (list: DirectoryInsurer[]) =>
  Object.fromEntries(list.map((p) => [p.id, p.name]));
