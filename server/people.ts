import { randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { serviceTimes } from './catalog.js';
import {
  adultAge,
  ageOn,
  personClaimSchema,
  personCopySchema,
  personCreateSchema,
  personUpdateSchema,
  savedPeopleLimit,
  type Context,
  type PersonClaimLink,
  type PersonClaimResult,
  type PersonRelationship,
  type SavedPeoplePage,
  type SavedPerson,
  type Traveller,
  type TravellerGender,
} from '../shared/contracts.js';
import { fail } from './auth.js';
import { decrypt, encrypt, hash } from './domain.js';

// Family and friends profiles (ADR-026, migration 020). RLS limits every row to the user who
// saved it in the selected tenant; these functions add role checks, optimistic versions and
// the shape of each response. Personal details are sealed in `payload` and never logged.

export const peopleFlag = 'traveller.app';

type Details = {
  name: string;
  nationality: string;
  birthDate: string;
  documentNumber: string;
  /** As on the travel document; sealed with the other details. Absent on older entries (H5). */
  gender?: TravellerGender;
};
type Row = {
  id: string;
  tenant_id: string;
  relationship: PersonRelationship;
  payload: string;
  version: number;
  claimed_at: Date | null;
  updated_at: Date;
  link_expires_at: Date | null;
};

const uuid = z.string().uuid();
const aad = (tenantId: string, id: string, version: number) =>
  `${tenantId}:person:${id}:${version}`;
const today = () => new Date().toISOString().slice(0, 10);

/** Saved people belong to the traveller (customer) role only. */
export function assertTraveller(ctx: Context) {
  if (ctx.role !== 'customer')
    fail(403, 'ROLE_DENIED', 'Only a traveller account can keep saved people.');
}

const select = `SELECT p.id,p.tenant_id,p.relationship,p.payload,p.version,p.claimed_at,p.updated_at,
  (SELECT l.expires_at FROM saved_person_claim_links l WHERE l.person_id=p.id
    AND l.revoked_at IS NULL AND l.redeemed_at IS NULL AND l.expires_at>now()
    ORDER BY l.created_at DESC LIMIT 1) AS link_expires_at
  FROM saved_people p`;

function details(row: Row, key: string) {
  return decrypt<Details>(row.payload, aad(row.tenant_id, row.id, row.version), key);
}

function view(row: Row, key: string): SavedPerson {
  const d = details(row, key);
  return {
    id: row.id,
    relationship: row.relationship,
    name: d.name,
    nationality: d.nationality,
    birthDate: d.birthDate,
    ...(d.gender ? { gender: d.gender } : {}),
    age: ageOn(d.birthDate, today()),
    // Enough to tell two documents apart, never the number itself.
    documentHint: d.documentNumber.slice(-3),
    version: row.version,
    updatedAt: new Date(row.updated_at).toISOString(),
    claim: row.claimed_at
      ? { status: 'claimed', claimedAt: new Date(row.claimed_at).toISOString() }
      : row.link_expires_at
        ? { status: 'link_active', expiresAt: new Date(row.link_expires_at).toISOString() }
        : { status: 'none' },
  };
}

async function find(db: PoolClient, id: string, lock = false) {
  uuid.parse(id);
  const row = (
    await db.query<Row>(`${select} WHERE p.id=$1${lock ? ' FOR UPDATE OF p' : ''}`, [id])
  ).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Person was not found.');
  return row!;
}

const selfTaken = (error: unknown) =>
  (error as { code?: string; constraint?: string })?.code === '23505' &&
  (error as { constraint?: string }).constraint === 'saved_people_one_self';

export async function listPeople(db: PoolClient, key: string): Promise<SavedPeoplePage> {
  const rows = (await db.query<Row>(`${select} ORDER BY p.created_at,p.id`)).rows;
  // Names are sealed, so sorting happens after decryption (at most savedPeopleLimit rows).
  const items = rows
    .map((row) => view(row, key))
    .sort((a, b) =>
      a.relationship === 'self' ? -1 : b.relationship === 'self' ? 1 : a.name.localeCompare(b.name),
    );
  return { items, limit: savedPeopleLimit };
}

export async function createPerson(db: PoolClient, ctx: Context, key: string, input: unknown) {
  const body = personCreateSchema.parse(input);
  // Serialise creates per purchaser so the limit holds under concurrent requests.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    `${ctx.tenantId}:${ctx.userId}:people`,
  ]);
  const count = Number((await db.query('SELECT count(*) FROM saved_people')).rows[0].count);
  if (count >= savedPeopleLimit)
    fail(409, 'PEOPLE_LIMIT', `You can keep up to ${savedPeopleLimit} people.`);
  const id = randomUUID();
  const { relationship, ...sealed } = body;
  try {
    await db.query('SAVEPOINT person_insert');
    await db.query(
      'INSERT INTO saved_people(id,tenant_id,owner_id,relationship,payload) VALUES($1,$2,$3,$4,$5)',
      [id, ctx.tenantId, ctx.userId, relationship, encrypt(sealed, aad(ctx.tenantId, id, 1), key)],
    );
  } catch (error) {
    if (!selfTaken(error)) throw error;
    await db.query('ROLLBACK TO SAVEPOINT person_insert');
    fail(409, 'SELF_EXISTS', 'You have already saved yourself. Edit that entry instead.');
  }
  return view(await find(db, id), key);
}

export async function updatePerson(
  db: PoolClient,
  key: string,
  id: string,
  input: unknown,
): Promise<SavedPerson> {
  const body = personUpdateSchema.parse(input);
  const row = await find(db, id, true);
  if (row.version !== body.expectedVersion)
    fail(409, 'PERSON_CHANGED', 'This person was changed elsewhere. Refresh before saving.');
  const current = details(row, key);
  const { relationship, expectedVersion, ...rest } = body;
  const sealed: Details = {
    name: rest.name,
    nationality: rest.nationality,
    birthDate: rest.birthDate,
    documentNumber: rest.documentNumber ?? current.documentNumber,
    ...(rest.gender ? { gender: rest.gender } : {}),
  };
  const version = expectedVersion + 1;
  try {
    await db.query('SAVEPOINT person_update');
    const result = await db.query(
      'UPDATE saved_people SET relationship=$1,payload=$2,version=$3 WHERE id=$4 AND version=$5',
      [
        relationship,
        encrypt(sealed, aad(row.tenant_id, id, version), key),
        version,
        id,
        row.version,
      ],
    );
    if (!result.rowCount) fail(409, 'PERSON_CHANGED', 'This person was changed elsewhere.');
  } catch (error) {
    if (!selfTaken(error)) throw error;
    await db.query('ROLLBACK TO SAVEPOINT person_update');
    fail(409, 'SELF_EXISTS', 'You have already saved yourself. Edit that entry instead.');
  }
  // Changed details cancel any unused claim link, so a link always matches what was shared.
  await revokeOpenLinks(db, id);
  return view(await find(db, id), key);
}

export async function deletePerson(db: PoolClient, id: string, query: unknown) {
  const { expectedVersion } = z
    .object({ expectedVersion: z.coerce.number().int().positive() })
    .strict()
    .parse(query);
  const row = await find(db, id, true);
  if (row.version !== expectedVersion)
    fail(409, 'PERSON_CHANGED', 'This person was changed elsewhere. Refresh before deleting.');
  await db.query('DELETE FROM saved_people WHERE id=$1 AND version=$2', [id, expectedVersion]);
  return { id, deleted: true };
}

/**
 * Full traveller rows for "Add from my people". This is the one response that carries the
 * document number, because the draft needs it; the client copies the rows into its draft
 * and the case keeps no link back to the saved person.
 */
export async function copyToDraft(db: PoolClient, key: string, input: unknown) {
  const { ids } = personCopySchema.parse(input);
  const unique = [...new Set(ids)];
  const rows = (await db.query<Row>(`${select} WHERE p.id=ANY($1::uuid[])`, [unique])).rows;
  if (rows.length !== unique.length) fail(404, 'NOT_FOUND', 'Person was not found.');
  const byId = new Map(rows.map((row) => [row.id, row]));
  const travellers: Traveller[] = unique.map((id) => {
    const d = details(byId.get(id)!, key);
    return {
      name: d.name,
      nationality: d.nationality,
      birthDate: d.birthDate,
      documentNumber: d.documentNumber,
      ...(d.gender ? { gender: d.gender } : {}),
    };
  });
  return { travellers };
}

async function revokeOpenLinks(db: PoolClient, personId: string) {
  await db.query(
    'UPDATE saved_person_claim_links SET revoked_at=now() WHERE person_id=$1 AND revoked_at IS NULL AND redeemed_at IS NULL',
    [personId],
  );
}

/** A new single-use link for an adult; any earlier open link for the person is revoked. */
export async function createClaimLink(
  db: PoolClient,
  ctx: Context,
  key: string,
  id: string,
): Promise<PersonClaimLink> {
  const row = await find(db, id, true);
  if (row.relationship === 'self')
    fail(422, 'CLAIM_SELF', 'This entry is you. A claim link is for someone else.');
  if (row.claimed_at) fail(409, 'ALREADY_CLAIMED', 'This person has already claimed their view.');
  const age = ageOn(details(row, key).birthDate, today());
  if (age === null || age < adultAge)
    fail(
      422,
      'CLAIM_CHILD',
      'Claim links are only for adults. A child’s policy stays with the purchaser.',
    );
  await revokeOpenLinks(db, id);
  const token = randomBytes(32).toString('base64url');
  const expires = (
    await db.query<{ expires_at: Date }>(
      `INSERT INTO saved_person_claim_links(id,person_id,tenant_id,owner_id,token_hash,expires_at)
       VALUES($1,$2,$3,$4,$5,now()+make_interval(hours=>$6)) RETURNING expires_at`,
      [
        randomUUID(),
        id,
        ctx.tenantId,
        ctx.userId,
        hash(token),
        (await serviceTimes(db)).claimLinkHours,
      ],
    )
  ).rows[0].expires_at;
  return { token, expiresAt: new Date(expires).toISOString() };
}

export async function revokeClaimLink(db: PoolClient, id: string) {
  await find(db, id, true);
  await revokeOpenLinks(db, id);
  return { id, revoked: true };
}

const redeemErrors: Record<string, [number, string, string]> = {
  NOT_FOUND: [404, 'CLAIM_LINK_INVALID', 'This claim link is not valid. Ask for a new one.'],
  USED: [409, 'CLAIM_LINK_USED', 'This claim link has already been used.'],
  EXPIRED: [410, 'CLAIM_LINK_EXPIRED', 'This claim link has expired. Ask for a new one.'],
  OWN_LINK: [409, 'CLAIM_OWN_LINK', 'You made this link. Share it with the person it is for.'],
  DENIED: [403, 'ROLE_DENIED', 'Sign in with a traveller account to claim.'],
};

/** Records the claim. Grants no access to any case or policy yet (ADR-012 PENDING). */
export async function redeemClaim(db: PoolClient, input: unknown): Promise<PersonClaimResult> {
  const { token } = personClaimSchema.parse(input);
  const status = (
    await db.query<{ status: string }>('SELECT saved_person_claim_redeem($1) AS status', [
      hash(token),
    ])
  ).rows[0].status;
  if (status !== 'CLAIMED') {
    const [code, name, message] = redeemErrors[status] ?? redeemErrors.NOT_FOUND;
    fail(code, name, message);
  }
  return { status: 'CLAIM_RECORDED', accessGranted: false };
}
