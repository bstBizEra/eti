import { createHash } from 'node:crypto';
import type pg from 'pg';

// Synthetic expected-crossing rows for the border officer app (ADR-037, migration 031).
// Invented masked names, opaque references and fake QR tokens only: nothing here is a real
// traveller, trip, checkpoint list or MoPS record. Dates follow the Asia/Vientiane day the
// seed runs on (today and tomorrow), so a long-lived dev database needs a re-seed to stay
// current.

export const borderAuthority = '00000000-0000-4000-8000-000000000302';
export const borderOfficer = '00000000-0000-4000-8000-000000000014';
/** A second officer in the same authority at another checkpoint (Wattay, code 4). */
export const borderOfficerWattay = '00000000-0000-4000-8000-000000000015';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
/** The fake 43-character QR token a synthetic traveller's code would carry. */
export const syntheticBorderToken = (n: number) =>
  createHash('sha256').update(`synthetic-border-token-${n}`).digest('base64url');
const id = (n: number) => `00000000-0000-4000-8031-${String(n).padStart(12, '0')}`;

type Row = {
  n: number;
  checkpoint: string;
  direction: 'entry' | 'exit';
  day: 0 | 1 | 3;
  traveller: number;
  group?: { key: number; label: string; size: number };
  name: string;
  ref: string;
  coverage: string;
  permit: string;
};
const tour = { key: 900, label: 'G-BTN24', size: 4 };
export const borderSeedRows: Row[] = [
  // An individual trip expected today: insurer confirmed (demo), no permit workflow.
  {
    n: 1,
    checkpoint: '20',
    direction: 'entry',
    day: 0,
    traveller: 1,
    name: 'S*** T***',
    ref: 'BTN0A1K7',
    coverage: 'DEMO_CONFIRMED',
    permit: 'NOT_APPLICABLE',
  },
  // A four-person tour group today: insurance and TeleTour are separate statuses.
  ...(
    [
      [2, 'A*** S***', 'BTN0G2M4', 'DEMO_CONFIRMED'],
      [3, 'B*** S***', 'BTN0G3P8', 'DEMO_CONFIRMED'],
      [4, 'C*** S***', 'BTN0G4R2', 'ISSUANCE_PENDING'],
      [5, 'D*** S***', 'BTN0G5T6', 'DEMO_CONFIRMED'],
    ] as const
  ).map(([n, name, ref, coverage]): Row => ({
    n,
    checkpoint: '20',
    direction: 'entry',
    day: 0,
    traveller: n,
    group: tour,
    name,
    ref,
    coverage,
    permit: 'DEMO_APPROVED',
  })),
  // Leaving through Boten today.
  {
    n: 6,
    checkpoint: '20',
    direction: 'exit',
    day: 0,
    traveller: 6,
    name: 'E*** T***',
    ref: 'BTN0X6W3',
    coverage: 'DEMO_CONFIRMED',
    permit: 'NOT_APPLICABLE',
  },
  // Expected tomorrow, payment not finished.
  {
    n: 7,
    checkpoint: '20',
    direction: 'entry',
    day: 1,
    traveller: 7,
    name: 'F*** T***',
    ref: 'BTN1A7Y5',
    coverage: 'PAYMENT_PENDING',
    permit: 'NOT_APPLICABLE',
  },
  // Expected in three days: not on today's list, but a known code (UX test finding 8).
  {
    n: 9,
    checkpoint: '20',
    direction: 'entry',
    day: 3,
    traveller: 9,
    name: 'G*** T***',
    ref: 'BTN3L9C4',
    coverage: 'DEMO_CONFIRMED',
    permit: 'NOT_APPLICABLE',
  },
  // The same traveller-trip as n=1, also declared for Wattay: whichever checkpoint
  // confirms first wins; the other sees a conflict.
  {
    n: 8,
    checkpoint: '4',
    direction: 'entry',
    day: 0,
    traveller: 1,
    name: 'S*** T***',
    ref: 'BTN0A1K7',
    coverage: 'DEMO_CONFIRMED',
    permit: 'NOT_APPLICABLE',
  },
];

export async function seedBorder(client: pg.PoolClient | pg.Pool) {
  await client.query(
    "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,'Vanh · border officer (Wattay)') ON CONFLICT DO NOTHING",
    [borderOfficerWattay, borderOfficerWattay],
  );
  await client.query(
    "INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'border') ON CONFLICT DO NOTHING",
    [borderOfficerWattay, borderAuthority],
  );
  await client.query(
    "INSERT INTO jurisdiction_assignments(id,user_id,tenant_id,scope,code,label,catalog_version) VALUES($1,$2,$3,'checkpoint','4','Wattay International Airport','lao-datamaps-6e9a38a-2026-06-06') ON CONFLICT DO NOTHING",
    [id(9000), borderOfficerWattay, borderAuthority],
  );
  for (const r of borderSeedRows)
    await client.query(
      `INSERT INTO border_arrivals(id,authority_tenant_id,checkpoint_code,direction,expected_date,
        traveller_key,group_key,group_label,group_size,masked_name,qr_ref,qr_hash,coverage_status,permit_status)
       VALUES($1,$2,$3,$4,(now() AT TIME ZONE 'Asia/Vientiane')::date + $5::int,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (id) DO UPDATE SET expected_date=EXCLUDED.expected_date`,
      [
        id(r.n),
        borderAuthority,
        r.checkpoint,
        r.direction,
        r.day,
        id(1000 + r.traveller),
        r.group ? id(r.group.key) : null,
        r.group?.label ?? null,
        r.group?.size ?? null,
        r.name,
        r.ref,
        sha(syntheticBorderToken(r.traveller)),
        r.coverage,
        r.permit,
      ],
    );
}
