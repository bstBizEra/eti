import { createHash, randomUUID } from 'node:crypto';
import { notifyEvent } from './notifications.js';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Context, FeatureFlags } from '../shared/contracts.js';
import {
  diffSettingBodies,
  liveSettingSections,
  needsSecondApprover,
  parseSettingBody,
  secretChangesSchema,
  settingDefaults,
  settingSecretNames,
  logoMaxBytes,
  type InsurerPartners,
  type ProductsSetting,
  type InsurerPortalList,
  type LiveSettingSection,
  type SettingAsset,
  type PublicContacts,
  type SecretStatus,
  type SettingDiff,
  type SettingsSystem,
  type SettingVersion,
  type SettingVersionList,
} from '../shared/settings.js';
import { revealMinutes } from '../shared/admin.js';
import { savedPeopleLimit, uploadMaxBytes } from '../shared/contracts.js';
import { fail } from './auth.js';
import { encrypt } from './domain.js';
import { brokerIssuer } from './admin.js';

// Admin Settings (ADR-060, migration 049). Every function runs in a runtime-role transaction
// for the actor. RLS and the setting_versions trigger repeat the role, tenant, author and
// four-eyes checks made here.

const uuid = z.string().uuid();
const note = z.string().trim().min(1).max(300).nullable().optional();
const section = z.enum(liveSettingSections);
const createBody = z
  .object({
    section,
    /** Copy the body of an existing version of the same section; else the empty default. */
    fromVersionId: uuid.optional(),
    note,
  })
  .strict();
const editBody = z
  .object({
    body: z.unknown(),
    note,
    expectedRevision: z.number().int(),
    /** Write-only secrets: a new value, or null to remove. Never returned. */
    secrets: secretChangesSchema.optional(),
  })
  .strict();
const decisionBody = z
  .object({ approve: z.boolean(), reason: z.string().trim().min(10).max(500).optional() })
  .strict();
const listQuery = z.object({ section: section.optional() }).strict();
const diffQuery = z.object({ from: uuid, to: uuid }).strict();

const columns = `v.id,v.section,v.version,v.status,v.body,v.note,v.revision,
 v.created_by AS "createdById",c.name AS "createdByName",v.created_at AS "createdAt",
 v.updated_at AS "updatedAt",v.submitted_by AS "submittedById",s.name AS "submittedByName",
 v.submitted_at AS "submittedAt",d.name AS "decidedByName",v.decided_at AS "decidedAt",
 v.decision_reason AS "decisionReason",v.retired_at AS "retiredAt"`;
const from = `setting_versions v JOIN users c ON c.id=v.created_by
 LEFT JOIN users s ON s.id=v.submitted_by LEFT JOIN users d ON d.id=v.decided_by`;
const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
const shape = (r: Record<string, unknown>, secrets: SecretStatus[] = []): SettingVersion =>
  ({
    ...r,
    secrets,
    createdAt: iso(r.createdAt as Date),
    updatedAt: iso(r.updatedAt as Date),
    submittedAt: iso(r.submittedAt as Date | null),
    decidedAt: iso(r.decidedAt as Date | null),
    retiredAt: iso(r.retiredAt as Date | null),
  }) as SettingVersion;

async function audit(
  db: PoolClient,
  ctx: Context,
  action: string,
  id: string | null,
  reason?: string,
) {
  await db.query(
    'INSERT INTO admin_audit_events(id,tenant_id,actor_id,action,setting_version_id,reason) VALUES($1,$2,$3,$4,$5,$6)',
    [randomUUID(), ctx.tenantId, ctx.userId, `settings.${action}`, id, reason ?? null],
  );
}

/** Which secrets each version carries: names and who set them when, never the values. */
async function secretsOf(db: PoolClient, ids: string[]) {
  const out = new Map<string, SecretStatus[]>();
  if (!ids.length) return out;
  const rows = (
    await db.query<{ version_id: string; name: string; set_at: Date; set_by_name: string }>(
      `SELECT s.version_id,s.name,s.set_at,u.name AS set_by_name FROM setting_secrets s
       JOIN users u ON u.id=s.set_by WHERE s.version_id=ANY($1::uuid[]) ORDER BY s.name`,
      [ids],
    )
  ).rows;
  for (const r of rows)
    out.set(r.version_id, [
      ...(out.get(r.version_id) ?? []),
      { name: r.name, setAt: new Date(r.set_at).toISOString(), setByName: r.set_by_name },
    ]);
  return out;
}

/** One version of the selected operations tenant (RLS), or 404. `lock` takes a row lock. */
async function version(db: PoolClient, id: string, lock = false): Promise<SettingVersion> {
  uuid.parse(id);
  const row = (
    await db.query(
      `SELECT ${columns} FROM ${from} WHERE v.id=$1 AND v.section=ANY($2::text[])${lock ? ' FOR UPDATE OF v' : ''}`,
      [id, liveSettingSections],
    )
  ).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Setting version was not found.');
  return shape(row, (await secretsOf(db, [id])).get(id));
}

export async function listSettingVersions(
  db: PoolClient,
  input: unknown,
): Promise<SettingVersionList> {
  const q = listQuery.parse(input);
  const rows = (
    await db.query(
      `SELECT ${columns} FROM ${from} WHERE v.section=ANY($2::text[]) AND ($1::text IS NULL OR v.section=$1) ORDER BY v.section,v.version DESC LIMIT 300`,
      [q.section ?? null, liveSettingSections],
    )
  ).rows;
  const secrets = await secretsOf(
    db,
    rows.map((r) => String(r.id)),
  );
  return { items: rows.map((r) => shape(r, secrets.get(String(r.id)))) };
}

export const getSettingVersion = (db: PoolClient, id: string) => version(db, id);

/** A new draft: a copy of another version of the same section, or the empty default. */
export async function createSettingDraft(db: PoolClient, ctx: Context, input: unknown) {
  const body = createBody.parse(input);
  let source: unknown = settingDefaults[body.section];
  if (body.fromVersionId) {
    const base = await version(db, body.fromVersionId);
    if (base.section !== body.section)
      fail(422, 'SECTION_MISMATCH', 'Copy a version of the same settings section.');
    source = base.body;
  }
  const parsed = parseSettingBody(body.section, source);
  // Serialise version numbers per section in this tenant.
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `settings:${ctx.tenantId}:${body.section}`,
  ]);
  const next = (
    await db.query(
      "SELECT coalesce(max(version),0)+1 AS n FROM setting_versions WHERE section=$1 AND tenant_id::text=current_setting('app.tenant_id',true)",
      [body.section],
    )
  ).rows[0].n as number;
  const id = randomUUID();
  await db.query(
    'INSERT INTO setting_versions(id,tenant_id,section,version,body,note,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [id, ctx.tenantId, body.section, next, JSON.stringify(parsed), body.note ?? null, ctx.userId],
  );
  await audit(db, ctx, 'draft_created', id);
  if (body.fromVersionId && settingSecretNames[body.section].length)
    await db.query('SELECT copy_setting_secrets($1,$2)', [body.fromVersionId, id]);
  return version(db, id);
}

/** AAD binding a secret's ciphertext to its tenant and name (migration 050). */
export const secretAad = (tenantId: string, name: string) => `setting-secret:${tenantId}:${name}`;

function assertAuthor(ctx: Context, v: SettingVersion) {
  if (v.createdById !== ctx.userId)
    fail(403, 'AUTHOR_ONLY', 'Only the author can change or submit this draft.');
}

export async function editSettingDraft(
  db: PoolClient,
  ctx: Context,
  id: string,
  input: unknown,
  key: string,
) {
  const { body, note: text, expectedRevision, secrets } = editBody.parse(input);
  const current = await version(db, id, true);
  if (current.status !== 'draft')
    fail(409, 'NOT_DRAFT', 'Only a draft can change. Start a new draft from this version.');
  assertAuthor(ctx, current);
  if (current.revision !== expectedRevision)
    fail(409, 'STALE_REVISION', 'This draft changed since you opened it. Reload and try again.');
  const parsed = parseSettingBody(current.section, body);
  await checkReferences(db, current.section, parsed);
  await db.query('UPDATE setting_versions SET body=$2,note=$3 WHERE id=$1', [
    id,
    JSON.stringify(parsed),
    text === undefined ? current.note : text,
  ]);
  await audit(db, ctx, 'draft_edited', id);
  const allowed = settingSecretNames[current.section];
  for (const [name, value] of Object.entries(secrets ?? {})) {
    if (!allowed.includes(name))
      fail(422, 'UNKNOWN_SECRET', 'This section has no secret with that name.');
    // Replace = delete then insert: the runtime role may not read the old ciphertext.
    await db.query('DELETE FROM setting_secrets WHERE version_id=$1 AND name=$2', [id, name]);
    if (value !== null)
      await db.query(
        'INSERT INTO setting_secrets(version_id,name,cipher,set_by) VALUES($1,$2,$3,$4)',
        [id, name, encrypt(value, secretAad(ctx.tenantId, name), key), ctx.userId],
      );
    await audit(db, ctx, value === null ? 'secret_removed' : 'secret_set', id, `Secret ${name}`);
  }
  return version(db, id);
}

export async function submitSettingDraft(db: PoolClient, ctx: Context, id: string) {
  const current = await version(db, id, true);
  if (current.status !== 'draft') fail(409, 'NOT_DRAFT', 'This version was already submitted.');
  assertAuthor(ctx, current);
  await checkReferences(db, current.section, parseSettingBody(current.section, current.body));
  await db.query("UPDATE setting_versions SET status='submitted',submitted_by=$2 WHERE id=$1", [
    id,
    ctx.userId,
  ]);
  await audit(db, ctx, 'submitted', id);
  await notifyEvent(db, 'approval.setting.pending', id);
  return version(db, id);
}

/** Locks every version of a section so two approvals cannot race past each other. */
async function lockSection(db: PoolClient, id: string): Promise<LiveSettingSection> {
  uuid.parse(id);
  const found = (
    await db.query('SELECT section FROM setting_versions WHERE id=$1 AND section=ANY($2::text[])', [
      id,
      liveSettingSections,
    ])
  ).rows[0]?.section as LiveSettingSection | undefined;
  if (!found) fail(404, 'NOT_FOUND', 'Setting version was not found.');
  await db.query(
    "SELECT id FROM setting_versions WHERE section=$1 AND tenant_id::text=current_setting('app.tenant_id',true) ORDER BY id FOR UPDATE",
    [found],
  );
  return found!;
}

async function approve(db: PoolClient, ctx: Context, v: SettingVersion, reason?: string) {
  // The section is locked (lockSection), so the active version cannot change under this check.
  await checkReferences(db, v.section, parseSettingBody(v.section, v.body));
  const retired = (
    await db.query(
      "UPDATE setting_versions SET status='retired' WHERE section=$1 AND status='approved' AND tenant_id::text=current_setting('app.tenant_id',true) RETURNING id",
      [v.section],
    )
  ).rows;
  for (const r of retired) await audit(db, ctx, 'retired', r.id);
  await db.query(
    "UPDATE setting_versions SET status='approved',decided_by=$2,decision_reason=$3 WHERE id=$1",
    [v.id, ctx.userId, reason ?? null],
  );
}

/**
 * Decision by an admin or finance member. For a four-eyes section the decider never wrote
 * or submitted the version. Approval retires the section's approved version atomically.
 */
export async function decideSetting(db: PoolClient, ctx: Context, id: string, input: unknown) {
  const { approve: yes, reason } = decisionBody.parse(input);
  await lockSection(db, id);
  const current = await version(db, id);
  if (current.status !== 'submitted')
    fail(409, 'NOT_SUBMITTED', 'Only a submitted version can be decided.');
  if (
    needsSecondApprover(current.section) &&
    (current.createdById === ctx.userId || current.submittedById === ctx.userId)
  )
    fail(403, 'FOUR_EYES_REQUIRED', 'A second admin or finance member must decide this version.');
  if (!yes && !reason)
    fail(422, 'REASON_REQUIRED', 'Give a reason of at least 10 characters to reject.');
  parseSettingBody(current.section, current.body);
  if (yes) await approve(db, ctx, current, reason);
  else
    await db.query(
      "UPDATE setting_versions SET status='rejected',decided_by=$2,decision_reason=$3 WHERE id=$1",
      [id, ctx.userId, reason],
    );
  await audit(db, ctx, yes ? 'approved' : 'rejected', id, reason);
  return version(db, id);
}

/**
 * Author publish for a self-publish section (contacts): submit and approve in one
 * transaction, leaving both audit events. A four-eyes section answers 403.
 */
export async function publishSettingDraft(db: PoolClient, ctx: Context, id: string) {
  const sectionName = await lockSection(db, id);
  if (needsSecondApprover(sectionName))
    fail(403, 'FOUR_EYES_REQUIRED', 'Submit this version for a second admin or finance member.');
  const draft = await version(db, id);
  if (draft.status !== 'draft') fail(409, 'NOT_DRAFT', 'This version was already submitted.');
  assertAuthor(ctx, draft);
  parseSettingBody(draft.section, draft.body);
  await db.query("UPDATE setting_versions SET status='submitted',submitted_by=$2 WHERE id=$1", [
    id,
    ctx.userId,
  ]);
  await audit(db, ctx, 'submitted', id);
  await approve(db, ctx, await version(db, id));
  await audit(db, ctx, 'published', id);
  // S7 (ADR-097): one admin may publish contacts alone (ADR-060), so every other active
  // admin of the tenant is told in-app, and the alert itself is on the console audit trail.
  const alerted = Number(
    (await db.query('SELECT notify_contacts_published($1) AS n', [id])).rows[0]?.n ?? 0,
  );
  await audit(db, ctx, 'admins_alerted', id, `Other admins alerted: ${alerted}`);
  return version(db, id);
}

export async function diffSettingVersions(db: PoolClient, input: unknown): Promise<SettingDiff> {
  const q = diffQuery.parse(input);
  const a = await version(db, q.from),
    b = await version(db, q.to);
  if (a.section !== b.section)
    fail(422, 'SECTION_MISMATCH', 'Compare two versions of the same section.');
  const pick = (v: SettingVersion) => ({
    id: v.id,
    section: v.section,
    version: v.version,
    status: v.status,
  });
  // Secrets: only whether each is set or replaced, never a value.
  const secretChanges = [...new Set([...a.secrets, ...b.secrets].map((x) => x.name))]
    .sort()
    .flatMap((name) => {
      const x = a.secrets.find((s) => s.name === name),
        y = b.secrets.find((s) => s.name === name);
      if (x?.setAt === y?.setAt) return [];
      const state = (v: SecretStatus | undefined) =>
        v ? `set ${v.setAt.slice(0, 10)}` : 'not set';
      return [{ path: `secrets.${name}`, before: state(x), after: state(y) }];
    });
  return {
    from: pick(a),
    to: pick(b),
    changes: [...diffSettingBodies(a.body, b.body), ...secretChanges],
  };
}

/**
 * Signed-out contacts: the publisher's approved version, every field null when none is
 * approved. Read through settings_public (migration 049), which serves public sections only.
 */
export async function publicContacts(db: PoolClient): Promise<PublicContacts> {
  const row = (
    await db.query<{ version: number; body: unknown; approved_at: Date }>(
      "SELECT version,body,approved_at FROM settings_public('contacts')",
    )
  ).rows[0];
  if (!row) return { ...settingDefaults.contacts, version: null, approvedAt: null };
  return {
    ...parseSettingBody('contacts', row.body),
    version: row.version,
    approvedAt: new Date(row.approved_at).toISOString(),
  };
}

/**
 * Read-only System section: feature flags (switched only by the release tool, ADR-046) and
 * the fixed safety limits that stay in reviewed code on purpose.
 */
export async function systemSettings(db: PoolClient, flags: FeatureFlags): Promise<SettingsSystem> {
  const rows = (
    await db.query<{ key: string; description: string; default_enabled: boolean }>(
      'SELECT key,description,default_enabled FROM feature_flags ORDER BY key',
    )
  ).rows;
  return {
    flags: rows.map((r) => ({
      key: r.key,
      description: r.description,
      defaultEnabled: r.default_enabled,
      enabledForYou: flags[r.key] === true,
    })),
    limits: [
      {
        id: 'reveal_minutes',
        label: 'Personal data reveal lasts (minutes)',
        value: String(revealMinutes),
        source: 'shared/admin.ts',
      },
      {
        id: 'saved_people_limit',
        label: 'Saved people per traveller',
        value: String(savedPeopleLimit),
        source: 'shared/contracts.ts',
      },
      {
        id: 'upload_max_mb',
        label: 'Largest upload (MB)',
        value: String(uploadMaxBytes / 1024 / 1024),
        source: 'shared/contracts.ts',
      },
    ],
    changedBy:
      'Feature flags change only through the release tool (npm run release, ADR-046). Limits change only through a reviewed code change.',
  };
}

// ---------------------------------------------------------------------------------------
// Insurer partners (ADR-062, migration 051).

/**
 * Cross-row rules a zod schema cannot see. For insurer partners: every portal is an insurer
 * organisation, every logo was uploaded here, and no brand the directory serves today
 * disappears or loses its portal (existing quotes, claims and refunds route by brand; a
 * partner that should stop selling is suspended instead).
 */
async function checkReferences(db: PoolClient, section: LiveSettingSection, body: unknown) {
  if (section === 'products') {
    // A product on existing quotes stays listed (withdraw it instead), ADR-063.
    const listed = new Set((body as ProductsSetting).products.map((p) => p.id));
    for (const r of (
      await db.query<{ product_id: string }>('SELECT product_id FROM operations_products_in_use()')
    ).rows)
      if (!listed.has(r.product_id))
        fail(
          422,
          'PRODUCT_IN_USE',
          `${r.product_id} is on existing quotes. Withdraw it instead of removing it.`,
        );
    return;
  }
  if (section !== 'insurer_partners') return;
  const { insurers } = body as InsurerPartners;
  const portals = new Set(
    (await db.query<{ id: string }>('SELECT id FROM operations_insurer_organisations()')).rows.map(
      (r) => r.id,
    ),
  );
  for (const p of insurers)
    if (p.tenantId && !portals.has(p.tenantId))
      fail(422, 'PORTAL_UNKNOWN', `${p.name.en}: choose an existing insurer portal.`);
  const logos = insurers.map((p) => p.logo).filter((l): l is string => !!l);
  if (logos.length) {
    const found = new Set(
      (
        await db.query<{ sha256: string }>(
          "SELECT sha256 FROM setting_assets WHERE sha256=ANY($1::text[]) AND tenant_id::text=current_setting('app.tenant_id',true)",
          [logos],
        )
      ).rows.map((r) => r.sha256),
    );
    for (const p of insurers)
      if (p.logo && !found.has(p.logo))
        fail(422, 'LOGO_UNKNOWN', `${p.name.en}: upload the logo again.`);
  }
  const inUse = (
    await db.query<{ insurer_id: string }>(
      'SELECT insurer_id FROM operations_insurer_brands_in_use()',
    )
  ).rows.map((r) => r.insurer_id);
  for (const id of inUse) {
    const after = insurers.find((p) => p.id === id);
    if (!after)
      fail(
        422,
        'INSURER_IN_USE',
        `${id} is on existing quotes. Suspend it instead of removing it.`,
      );
    if (!after!.tenantId)
      fail(
        422,
        'INSURER_IN_USE',
        `${after!.name.en} answers existing policies and needs a portal.`,
      );
  }
}

/** Insurer organisations an admin can route a brand to, with their active insurer members. */
export async function listInsurerPortals(db: PoolClient): Promise<InsurerPortalList> {
  return {
    items: (
      await db.query<{ id: string; name: string; members: number }>(
        'SELECT id,name,members FROM operations_insurer_organisations()',
      )
    ).rows,
  };
}

const portalBody = z.object({ name: z.string().trim().min(2).max(120) }).strict();
/**
 * "Create portal": a new insurer organisation. Nothing routes to it until an insurer
 * partners version naming it is approved by a second person.
 */
export async function createInsurerPortal(db: PoolClient, ctx: Context, input: unknown) {
  const { name } = portalBody.parse(input);
  const id = randomUUID();
  await db.query('SELECT operations_create_insurer_portal($1,$2)', [id, name]);
  await audit(db, ctx, 'portal_created', null, `Insurer portal created: ${name}`);
  return { id, name, members: 0 };
}

const portalMemberBody = z.object({ userId: uuid }).strict();
/**
 * Gives a pending broker sign-in the insurer role in one portal (migration 051), audited as
 * member.insurer_granted. The person must hold no membership anywhere yet.
 */
export async function grantInsurerAccess(
  db: PoolClient,
  ctx: Context,
  tenantId: string,
  input: unknown,
) {
  uuid.parse(tenantId);
  const { userId } = portalMemberBody.parse(input);
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('operations.grant:'||$1,0))", [
    userId,
  ]);
  const status = (
    await db.query('SELECT operations_access_status($1,$2) AS status', [userId, brokerIssuer()])
  ).rows[0]?.status as string | null;
  if (status === 'unknown') fail(404, 'NOT_FOUND', 'User was not found.');
  if (status === 'not_oidc')
    fail(409, 'NOT_BROKER_USER', 'Only people who signed in through the sign-in broker qualify.');
  if (status === 'member') fail(409, 'ALREADY_MEMBER', 'This person already has a workspace.');
  if (status !== 'pending') fail(403, 'ROLE_DENIED', 'Your role cannot perform this action.');
  const portals = await listInsurerPortals(db);
  const portal = portals.items.find((p) => p.id === tenantId);
  if (!portal) fail(404, 'NOT_FOUND', 'Insurer portal was not found.');
  await db.query('SELECT operations_grant_insurer_access($1,$2,$3)', [
    userId,
    tenantId,
    brokerIssuer(),
  ]);
  await db.query(
    'INSERT INTO admin_audit_events(id,tenant_id,actor_id,action,target_user_id,reason) VALUES($1,$2,$3,$4,$5,$6)',
    [
      randomUUID(),
      ctx.tenantId,
      ctx.userId,
      'member.insurer_granted',
      userId,
      `Insurer portal access: ${portal!.name}`,
    ],
  );
  return { userId, tenantId, status: 'GRANTED' as const };
}

const assetBody = z.object({ dataBase64: z.string().max(Math.ceil((logoMaxBytes * 4) / 3) + 8) });
/** PNG, JPEG or WebP by magic bytes; anything else (SVG, HTML, GIF) is refused. */
export function sniffImage(bytes: Buffer): SettingAsset['mime'] | null {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return 'image/webp';
  return null;
}

/** Stores a logo by its sha256 (idempotent: the same bytes give the same id). */
export async function uploadSettingAsset(
  db: PoolClient,
  ctx: Context,
  input: unknown,
): Promise<SettingAsset> {
  const { dataBase64 } = assetBody.parse(input);
  const bytes = Buffer.from(dataBase64, 'base64');
  if (bytes.length < 32 || bytes.length > logoMaxBytes)
    fail(422, 'ASSET_SIZE', 'Use an image of at most 150 KB.');
  const mime = sniffImage(bytes);
  if (!mime) fail(422, 'ASSET_TYPE', 'Use a PNG, JPEG or WebP image.');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const inserted = (
    await db.query(
      'INSERT INTO setting_assets(sha256,tenant_id,mime,bytes,created_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT (sha256) DO NOTHING RETURNING sha256',
      [sha256, ctx.tenantId, mime, bytes, ctx.userId],
    )
  ).rowCount;
  if (inserted) await audit(db, ctx, 'asset_uploaded', null, `Logo uploaded: ${sha256}`);
  return { sha256, mime: mime!, bytes: bytes.length };
}

/** A publisher asset for the public GET, or 404. */
export async function publicSettingAsset(db: PoolClient, sha: string) {
  if (!/^[0-9a-f]{64}$/.test(sha)) fail(404, 'NOT_FOUND', 'Not found.');
  const row = (
    await db.query<{ mime: string; bytes: Buffer }>('SELECT mime,bytes FROM setting_asset($1)', [
      sha,
    ])
  ).rows[0];
  if (!row) fail(404, 'NOT_FOUND', 'Not found.');
  return row!;
}
