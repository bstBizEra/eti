// Platform layer: Read models: insurer tasks, profile, case list, wallet, page, audit and import history, case detail, review queue.
// Moved unchanged from server/platform.ts (audit B5). The layers extend each other in order
// core -> workflows -> reads -> cases -> payments -> Platform; a layer only calls layers below it.
import { startDateErrors, vientianeToday } from '../../shared/tripDates.js';
import { insurerDirectory } from '../insurerDirectory.js';
import { delegatedReview, ePolicyStatus } from '../../shared/insurerStatus.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  personalProfileSchema,
  companyProfileSchema,
  type Context,
  type CaseDetail,
  type CaseSummary,
  type ImportPage,
  type Profile,
  type Traveller,
  type InsurerTask,
  type WalletCard,
  type WalletPayload,
} from '../../shared/contracts.js';
import { fail } from '../auth.js';
import { contentHash, encrypt, decrypt, validateInsuranceSubmission } from '../domain.js';
import { legacyPersonId } from '../refunds.js';
import { type AuditPage } from '../../shared/audit.js';
import { submissionFor } from '../teletour.js';
import {
  uuid,
  type CaseRow,
  type Snapshot,
  roles,
  quoteView,
  paymentView,
  insurerTaskView,
} from './core.js';
import { PlatformWorkflows } from './workflows.js';

export class PlatformReads extends PlatformWorkflows {
  async insurerTasks(ctx: Context): Promise<InsurerTask[]> {
    roles(ctx, ['insurer']);
    this.demo();
    return this.db.tx(ctx, async (db) =>
      (
        await db.query(
          'SELECT * FROM insurer_tasks WHERE insurer_tenant_id=$1 ORDER BY created_at DESC LIMIT 100',
          [ctx.tenantId],
        )
      ).rows.map(insurerTaskView),
    );
  }
  async insurerTask(ctx: Context, id: string): Promise<InsurerTask> {
    roles(ctx, ['insurer']);
    this.demo();
    uuid.parse(id);
    return this.db.tx(ctx, async (db) => {
      const task = (
        await db.query('SELECT * FROM insurer_tasks WHERE id=$1 AND insurer_tenant_id=$2', [
          id,
          ctx.tenantId,
        ])
      ).rows[0];
      if (!task) fail(404, 'NOT_FOUND', 'Insurer task was not found.');
      return insurerTaskView(task);
    });
  }
  /** Keeps membership ids for unchanged travellers; also used by agency endorsement apply. */
  groupTravellers(previous: Traveller[], incoming: Traveller[]) {
    const known = new Set(previous.map((row) => row.membershipId).filter(Boolean));
    const prior = new Map(previous.map((row) => [row.membershipId, row]));
    const identity = (row: Traveller) =>
      contentHash([row.nationality, row.birthDate, row.documentNumber]);
    const unchanged = new Map<string, string[]>();
    for (const row of previous) {
      if (!row.membershipId) continue;
      const key = identity(row);
      unchanged.set(key, [...(unchanged.get(key) ?? []), row.membershipId]);
    }
    const used = new Set<string>();
    const supplied = new Set<string>();
    const created: string[] = [];
    const rows = incoming.map((row) => {
      const { membershipId, ...data } = row;
      if (membershipId && (!known.has(membershipId) || supplied.has(membershipId)))
        fail(409, 'MEMBERSHIP_CHANGED', 'Refresh the group roster before saving.');
      if (membershipId) supplied.add(membershipId);
      // shortcut: a changed document identity gets a new QR; verified corrections need an owner rule.
      const exact = unchanged.get(identity(row));
      const id =
        (membershipId && identity(prior.get(membershipId)!) === identity(row)
          ? membershipId
          : null) ??
        (!membershipId && exact?.length === 1 ? exact[0] : null) ??
        randomUUID();
      if (used.has(id)) fail(409, 'MEMBERSHIP_CHANGED', 'Refresh the group roster before saving.');
      used.add(id);
      if (!known.has(id)) created.push(id);
      return { ...data, membershipId: id };
    });
    return { rows, created };
  }
  async profile(ctx: Context): Promise<Profile> {
    const { kind, owner } = this.profileIdentity(ctx);
    return this.db.tx(ctx, async (db) => {
      const row = await this.profileRow(db, ctx);
      return {
        kind,
        version: row?.version ?? 0,
        details: row
          ? decrypt(
              row.payload,
              `${ctx.tenantId}:${kind}:${owner}:${row.version}`,
              this.db.config.key,
            )
          : null,
        updatedAt: row ? new Date(row.created_at).toISOString() : null,
      };
    });
  }
  async saveProfile(ctx: Context, input: unknown): Promise<Profile> {
    const { kind, owner } = this.profileIdentity(ctx);
    const schema = kind === 'personal' ? personalProfileSchema : companyProfileSchema;
    const body = z
      .object({ expectedVersion: z.number().int().min(0), details: schema })
      .strict()
      .parse(input);
    await this.db.tx(ctx, async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `${ctx.tenantId}:${kind}:${owner}:profile`,
      ]);
      const current = await this.profileRow(db, ctx);
      if ((current?.version ?? 0) !== body.expectedVersion)
        fail(409, 'PROFILE_CHANGED', 'This profile changed. Refresh before saving.');
      const version = body.expectedVersion + 1;
      await db.query(
        'INSERT INTO profile_versions(tenant_id,kind,owner_id,version,payload,actor_id) VALUES($1,$2,$3,$4,$5,$6)',
        [
          ctx.tenantId,
          kind,
          owner,
          version,
          encrypt(body.details, `${ctx.tenantId}:${kind}:${owner}:${version}`, this.db.config.key),
          ctx.userId,
        ],
      );
    });
    return this.profile(ctx);
  }
  async list(ctx: Context) {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    return this.db.tx(ctx, async (db) => {
      const rows = (await db.query('SELECT * FROM cases ORDER BY updated_at DESC LIMIT 100'))
        .rows as CaseRow[];
      const result: CaseSummary[] = [];
      for (const row of rows) {
        const decisions = await this.decisions(db, row.current_snapshot);
        const bind = (
          await db.query(
            'SELECT b.status,b.authority,q.insurer_id FROM bind_attempts b JOIN quotes q ON q.id=b.quote_id WHERE q.snapshot_id=$1 ORDER BY q.expires_at DESC LIMIT 1',
            [row.current_snapshot],
          )
        ).rows[0];
        result.push(
          await this.summary(
            db,
            row,
            this.payload(row),
            await this.status(db, row, decisions, bind?.status),
          ),
        );
      }
      return result;
    });
  }
  /**
   * Offline policy wallet (ADR-028): one minimal card per case in the selected tenant that has
   * a successful demonstration payment or a demonstration insurer outcome on its current
   * version. Only names, references, dates, package and statuses leave the server; document
   * numbers and birth dates never do, because the client keeps this payload on the phone.
   */
  async wallet(ctx: Context): Promise<WalletPayload> {
    roles(ctx, ['customer']);
    return this.db.tx(ctx, async (db) => {
      const directory = await insurerDirectory(db);
      const rows = (
        await db.query(
          // A trip whose paid ePolicy is being changed keeps its card (ADR-103).
          `SELECT * FROM cases c WHERE (status<>'DRAFT' AND current_snapshot IS NOT NULL)
            OR EXISTS(SELECT 1 FROM policy_replacements r WHERE r.case_id=c.id AND r.status='open')
           ORDER BY updated_at DESC LIMIT 50`,
        )
      ).rows as CaseRow[];
      const cards: WalletCard[] = [];
      for (const row of rows) {
        // The version in force: the paid one while a change is open (ADR-103).
        const snap = await this.coveredSnapshot(db, row);
        if (!snap) continue;
        const money = (
          await db.query(
            'SELECT p.status AS payment,q.product_name,q.insurer_id,b.status AS bind,b.authority AS bind_authority FROM payments p JOIN quotes q ON q.id=p.quote_id LEFT JOIN bind_attempts b ON b.quote_id=q.id WHERE p.snapshot_id=$1',
            [snap],
          )
        ).rows[0];
        if (!money || (money.payment !== 'SIMULATED_SUCCEEDED' && !money.bind)) continue;
        const p =
          snap === row.current_snapshot
            ? this.payload(row)
            : decrypt<Snapshot>(
                (await db.query('SELECT payload FROM snapshots WHERE id=$1', [snap])).rows[0]
                  .payload,
                `${row.tenant_id}:${snap}`,
                this.db.config.key,
              ).application;
        const brand = directory.insurers.find((i) => i.id === money.insurer_id);
        // D1 (12 Dec 2026): a delegated issue reads "insurer review pending" until it accepts.
        const review = delegatedReview(
          money.bind ? { status: money.bind, authority: money.bind_authority } : null,
          (await this.insurerTaskState(db, snap))?.decision?.outcome,
        );
        const handles = (
          await db.query(
            'SELECT h.id,h.traveller_index,h.token_cipher,h.membership_id,m.source,m.legacy_anchor_id FROM verification_handles h JOIN trip_memberships m ON m.id=h.membership_id WHERE h.case_id=$1',
            [row.id],
          )
        ).rows;
        // An approved refund cancels the whole trip or the people it names (retest R1).
        const refunds = (
          await db.query(
            `SELECT scope,selected_people FROM refund_requests WHERE case_id=$1
               AND decision_status IN ('approved','partially_approved')`,
            [row.id],
          )
        ).rows as { scope: string; selected_people: string[] }[];
        const tripCancelled = refunds.some((r) => r.scope === 'trip');
        const cancelledPeople = new Set(refunds.flatMap((r) => r.selected_people));
        const handleFor = (traveller: Traveller, index: number) =>
          handles.find((h) =>
            h.source === 'case'
              ? h.membership_id === traveller.membershipId
              : h.legacy_anchor_id === snap && Number(h.traveller_index) === index,
          );
        const tokenFor = (handle: (typeof handles)[number] | undefined) =>
          handle
            ? decrypt<string>(
                handle.token_cipher,
                `${ctx.tenantId}:${handle.id}`,
                this.db.config.key,
              )
            : null;
        cards.push({
          caseId: row.id,
          reference: row.reference,
          kind: row.kind,
          destination: p.destination,
          startDate: p.startDate,
          endDate: p.endDate,
          travellers: p.travellers.map((traveller, index) => {
            const handle = handleFor(traveller, index);
            const cancelled =
              tripCancelled ||
              cancelledPeople.has(legacyPersonId(String(snap), index)) ||
              Boolean(handle && cancelledPeople.has(String(handle.membership_id)));
            return {
              name: traveller.name,
              verificationToken: cancelled ? null : tokenFor(handle),
              cancelled,
            };
          }),
          cancelled: tripCancelled,
          packageName: money.product_name ?? null,
          insurerName: brand?.name.en ?? null,
          paymentStatus: money.payment ?? null,
          insurerStatus: money.bind ?? null,
          bindAuthority: money.bind_authority ?? null,
          insurerReview: review,
          ePolicyStatus: ePolicyStatus(money.bind, money.bind_authority, review),
          insurerHotline: brand?.hotline ?? null,
          synthetic: true,
        });
      }
      return { generatedAt: new Date().toISOString(), cards };
    });
  }
  async page(ctx: Context, input: unknown) {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    const params = z
      .object({
        q: z.string().trim().max(80).default(''),
        kind: z.enum(['all', 'individual', 'group']).default('all'),
        state: z.enum(['all', 'draft', 'submitted']).default('all'),
        offset: z.coerce.number().int().min(0).max(10000).default(0),
      })
      .strict()
      .parse(input);
    const condition =
      "WHERE ($1='' OR position(lower($1) in lower(reference))>0) AND ($2='all' OR kind=$2) AND ($3='all' OR status=upper($3))";
    return this.db.tx(ctx, async (db) => {
      const values = [params.q, params.kind, params.state],
        total = Number(
          (await db.query(`SELECT count(*) FROM cases ${condition}`, values)).rows[0].count,
        ),
        rows = (
          await db.query(
            `SELECT * FROM cases ${condition} ORDER BY updated_at DESC,id DESC LIMIT 20 OFFSET $4`,
            [...values, params.offset],
          )
        ).rows as CaseRow[],
        items: CaseSummary[] = [];
      for (const row of rows) {
        const decisions = await this.decisions(db, row.current_snapshot);
        const bind = (
          await db.query(
            'SELECT b.status,b.authority,q.insurer_id FROM bind_attempts b JOIN quotes q ON q.id=b.quote_id WHERE q.snapshot_id=$1 ORDER BY q.expires_at DESC LIMIT 1',
            [row.current_snapshot],
          )
        ).rows[0];
        items.push(
          await this.summary(
            db,
            row,
            this.payload(row),
            await this.status(db, row, decisions, bind?.status),
          ),
        );
      }
      return {
        items,
        total,
        offset: params.offset,
        nextOffset:
          params.offset + items.length < total && params.offset + items.length <= 10000
            ? params.offset + items.length
            : null,
      };
    });
  }
  async auditTrail(ctx: Context, id: string, input: unknown): Promise<AuditPage> {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    return this.db.tx(ctx, async (db) => {
      // Same 404 as case detail when RLS hides the case, before any audit row is read.
      await this.row(db, id);
      return this.auditPage(db, id, input);
    });
  }
  async importsPage(ctx: Context, id: string, input: unknown): Promise<ImportPage> {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    return this.db.tx(ctx, async (db) => {
      await this.row(db, id);
      return this.importHistoryPage(db, id, input);
    });
  }
  async detail(ctx: Context, id: string): Promise<CaseDetail> {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    let insurerTenantId: string | null = null;
    const detail = await this.db.tx(ctx, async (db): Promise<CaseDetail> => {
      const row = await this.row(db, id),
        p = this.payload(row),
        decisions = await this.decisions(db, row.current_snapshot);
      const quotes = (
        await db.query('SELECT * FROM quotes WHERE snapshot_id=$1 ORDER BY expires_at DESC', [
          row.current_snapshot,
        ])
      ).rows.map(quoteView);
      const paymentRows = (
        await db.query(
          'SELECT p.* FROM payments p JOIN quotes q ON q.id=p.quote_id WHERE q.snapshot_id=$1',
          [row.current_snapshot],
        )
      ).rows;
      const attempts = await this.attemptsFor(
        db,
        paymentRows.map((p) => String(p.id)),
      );
      const payments = paymentRows.map((p) => paymentView(p, attempts));
      const bind =
        (
          await db.query(
            'SELECT b.status,b.authority FROM bind_attempts b JOIN quotes q ON q.id=b.quote_id WHERE q.snapshot_id=$1 ORDER BY q.expires_at DESC LIMIT 1',
            [row.current_snapshot],
          )
        ).rows[0] ?? null;
      const provisional =
        (
          await db.query(
            'SELECT status,created_at AS "createdAt" FROM provisional_confirmations WHERE snapshot_id=$1',
            [row.current_snapshot],
          )
        ).rows[0] ?? null;
      const taskState = await this.insurerTaskState(db, row.current_snapshot);
      insurerTenantId = taskState?.insurerTenantId ?? null;
      const insurerTask = taskState
        ? {
            status: taskState.decision?.outcome ?? ('PRE_REVIEW_DEMO' as const),
            insurerDecides: false,
            decidedAt: taskState.decision
              ? new Date(taskState.decision.created_at).toISOString()
              : null,
            // An accept carries no reason; a decline or referral reason is the insurer's
            // message to the agency (synthetic, free of traveller data by policy).
            reason:
              taskState.decision && taskState.decision.outcome !== 'ACCEPTED_DEMO'
                ? taskState.decision.reason
                : null,
          }
        : null;
      const snapshot = (
        await db.query(
          'SELECT payload,snapshot_hash,insured_hash,legacy_review_required FROM snapshots WHERE id=$1',
          [row.current_snapshot],
        )
      ).rows[0];
      const insuranceSnapshot =
        row.kind === 'group' && snapshot
          ? decrypt<Snapshot>(
              snapshot.payload,
              `${ctx.tenantId}:${row.current_snapshot}`,
              this.db.config.key,
            )
          : null;
      const insuranceEntry = insuranceSnapshot?.application.entryPoint
        ? {
            entryPoint: insuranceSnapshot.application.entryPoint,
            entryBorder: insuranceSnapshot.application.entryBorder,
          }
        : null;
      const tourRow = row.kind === 'group' ? await this.latestTour(db, id) : null;
      const tourDecisions = tourRow ? await this.decisions(db, tourRow.id) : [];
      const tourOrder = tourRow ? (await submissionFor(db, tourRow.id))?.stage_order : undefined;
      const tourSnapshot = tourRow
        ? decrypt<Snapshot>(tourRow.payload, `${ctx.tenantId}:${tourRow.id}`, this.db.config.key)
        : null;
      const tour =
        tourRow && tourSnapshot
          ? {
              snapshotId: tourRow.id as string,
              snapshotHash: tourRow.snapshot_hash as string,
              version: Number(tourRow.version),
              rosterVersion:
                tourRow.roster_version === null ? null : Number(tourRow.roster_version),
              status: this.tourStatus(tourDecisions, tourOrder),
              payload: tourSnapshot.application,
              decisions: tourDecisions,
            }
          : null;
      // Group and individual trips both carry traveller QR handles (wallet, ADR-028). A trip
      // cancelled by an approved refund shows none: its QR no longer passes a check (G4).
      const cancelled = await this.tripCancelled(db, id);
      const verification = (
        await db.query(
          'SELECT h.id,h.traveller_index,h.token_cipher,h.membership_id,m.source,m.legacy_anchor_id FROM verification_handles h JOIN trip_memberships m ON m.id=h.membership_id WHERE h.case_id=$1 AND NOT $2::boolean ORDER BY h.traveller_index',
          [id, cancelled],
        )
      ).rows
        .filter((handle) =>
          handle.source === 'case'
            ? p.travellers.some((traveller) => traveller.membershipId === handle.membership_id)
            : handle.legacy_anchor_id === row.current_snapshot ||
              handle.legacy_anchor_id === tourRow?.id,
        )
        .map((handle) => ({
          token: decrypt<string>(
            handle.token_cipher,
            `${ctx.tenantId}:${handle.id}`,
            this.db.config.key,
          ),
          travellerIndex: Number(handle.traveller_index),
          membershipId: handle.membership_id as string,
        }));
      // Replacing a paid ePolicy (ADR-103): the open change, the premium already held (shown
      // as credit until the current version is paid) and how many paid versions it replaced.
      const openChange = await this.openReplacementRow(db, id);
      const replacement = openChange ? { namesOnly: Boolean(openChange.names_only) } : null;
      const currentPaid = payments.some((x) => x.status === 'SIMULATED_SUCCEEDED');
      const held = currentPaid ? null : await this.heldMinor(db, id);
      const doubleCover = currentPaid || cancelled ? [] : await this.doubleCover(db, ctx, id, p);
      const replacedVersions = Number(
        (
          await db.query(
            `SELECT count(DISTINCT p.snapshot_id)::int AS n FROM payments p JOIN quotes q ON q.id=p.quote_id
              WHERE q.case_id=$1 AND p.status='SIMULATED_SUCCEEDED'
               AND p.snapshot_id IS DISTINCT FROM $2::uuid`,
            [id, row.current_snapshot],
          )
        ).rows[0].n,
      );
      const audit = await this.auditPage(db, id);
      const importPage = await this.importHistoryPage(db, id);
      // The traveller-facing version: the first submission reads 1. `version` counts every
      // saved draft edit (optimistic locking), so it already reads 2 at the first submit.
      const submissions = Number(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM snapshots WHERE case_id=$1 AND purpose='insurance' AND ($2::uuid IS NULL OR version <= (SELECT version FROM snapshots WHERE id=$2))",
            [id, row.current_snapshot],
          )
        ).rows[0].n,
      );
      return {
        ...(await this.summary(db, row, p, await this.status(db, row, decisions, bind?.status))),
        payload: p,
        rosterVersion: Number(row.roster_version),
        submissionNumber: row.current_snapshot ? submissions : submissions + 1,
        snapshotId: row.current_snapshot,
        snapshotHash: snapshot?.snapshot_hash ?? null,
        demoBindReady: Boolean(
          row.kind === 'individual' ||
          snapshot?.legacy_review_required ||
          (tourRow &&
            this.tourStatus(tourDecisions) === 'DEMO_APPROVED' &&
            Number(tourRow.roster_version ?? 1) === Number(row.roster_version) &&
            tourRow.insured_hash === snapshot?.insured_hash),
        ),
        decisions,
        tour,
        insuranceEntry,
        verification,
        quotes,
        payments,
        coverChoice: row.cover_choice ?? null,
        bind: bind
          ? { ...bind, review: delegatedReview(bind, taskState?.decision?.outcome) }
          : null,
        provisional,
        insurerTask,
        tourNeedsResubmission: await this.tourSuperseded(db, row, tourRow),
        replacement,
        credit:
          held && held.heldMinor > 0 && held.currency
            ? { heldMinor: held.heldMinor, currency: held.currency }
            : null,
        replacedVersions,
        doubleCover,
        audit: audit.items,
        auditNextCursor: audit.nextCursor,
        errors: [
          ...validateInsuranceSubmission(p),
          // A draft cannot be submitted once its start date has passed (H1).
          ...(row.status === 'DRAFT' && !replacement?.namesOnly
            ? startDateErrors(p.startDate, vientianeToday(this.now()))
            : []),
        ],
        imports: importPage.items,
        importsNextCursor: importPage.nextCursor,
      };
    });
    // Under delegated authority the insurer reviews after issue, so the agency never waits.
    if (detail.insurerTask && insurerTenantId)
      detail.insurerTask.insurerDecides =
        !(await this.db.tx(ctx, (db) => this.delegated(db, ctx))) &&
        (await this.insurerDecides(ctx, insurerTenantId));
    return detail;
  }
  async reviews(ctx: Context) {
    roles(ctx, ['tourism', 'security']);
    return this.db.tx(ctx, async (db) => {
      const rows = (
        await db.query(
          'SELECT s.*,g.stage FROM snapshots s JOIN review_grants g ON g.snapshot_id=s.id WHERE g.reviewer_id=$1 AND g.active AND g.stage=$2 AND g.reviewer_tenant_id=$3 ORDER BY s.created_at DESC LIMIT 100',
          [ctx.userId, ctx.role, ctx.tenantId],
        )
      ).rows;
      return this.reviewItems(db, rows);
    });
  }
  async reviewPage(ctx: Context, input: unknown) {
    roles(ctx, ['tourism', 'security']);
    const { cursor, status, reference } = z
      .object({
        cursor: z.string().max(100).optional(),
        status: z.enum(['all', 'pending', 'decided']).default('all'),
        reference: z.string().trim().toUpperCase().max(40).default(''),
      })
      .strict()
      .parse(input);
    const match = cursor?.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z)\|([0-9a-f-]{36})$/);
    const date = match ? new Date(match[1]) : null;
    if (
      cursor &&
      (!match ||
        !date ||
        Number.isNaN(date.valueOf()) ||
        match[1].startsWith('0000-') ||
        date.toISOString().slice(0, 19) !== match[1].slice(0, 19) ||
        !uuid.safeParse(match[2]).success)
    )
      fail(400, 'INVALID_CURSOR', 'Review page cursor is invalid.');
    return this.db.tx(
      ctx,
      async (db) => {
        const decisionFilter =
          status === 'all'
            ? ''
            : ` AND ${status === 'pending' ? 'NOT ' : ''}EXISTS (SELECT 1 FROM decisions d WHERE d.snapshot_id=s.id AND d.stage=$2)`;
        const scope =
          'FROM snapshots s JOIN review_grants g ON g.snapshot_id=s.id WHERE g.reviewer_id=$1 AND g.active AND g.stage=$2 AND g.reviewer_tenant_id=$3' +
          decisionFilter +
          (reference ? ' AND s.case_reference=$4' : '');
        const values = reference
          ? [ctx.userId, ctx.role, ctx.tenantId, reference]
          : [ctx.userId, ctx.role, ctx.tenantId];
        const total = Number((await db.query(`SELECT count(*) ${scope}`, values)).rows[0].count);
        const rows = (
          await db.query(
            `SELECT s.*,g.stage,to_char(s.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at ${scope}${match ? ` AND (s.created_at,s.id)<($${values.length + 1}::timestamptz,$${values.length + 2}::uuid)` : ''} ORDER BY s.created_at DESC,s.id DESC LIMIT 21`,
            match ? [...values, match[1], match[2]] : values,
          )
        ).rows;
        const items = await this.reviewItems(db, rows.slice(0, 20));
        const last = rows[19];
        return {
          items,
          total,
          status,
          reference,
          cursor: cursor ?? null,
          nextCursor: rows.length > 20 ? `${last.cursor_at}|${last.id}` : null,
        };
      },
      true,
    );
  }
}
