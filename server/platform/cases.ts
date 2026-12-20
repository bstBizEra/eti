// Platform layer: Case lifecycle: create, update, submit, tour submission, replacement, revise and ministry decisions.
// Moved unchanged from server/platform.ts (audit B5). The layers extend each other in order
// core -> workflows -> reads -> cases -> payments -> Platform; a layer only calls layers below it.
import { startDateErrors, vientianeToday } from '../../shared/tripDates.js';
import { insurerDirectory } from '../insurerDirectory.js';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { applicationSchema, type Application, type Context } from '../../shared/contracts.js';
import { fail } from '../auth.js';
import {
  contentHash,
  insuredHash,
  encrypt,
  decrypt,
  validateSubmission,
  validateLegacyGroupSubmission,
  validateInsuranceSubmission,
} from '../domain.js';
import { notify } from '../notifications.js';
import { openPermitAssessment } from '../refunds.js';
import { loadFlags } from '../flags.js';
import { namesOnlyChange } from '../../shared/replacement.js';
import { stageOpen, teletourFlag } from '../../shared/teletour.js';
import {
  assertReady,
  fieldCommentsSchema,
  loadPolicy,
  recordComments,
  recordSubmission,
  submissionFor,
} from '../teletour.js';
import { uuid, expected, type Snapshot, sharedTrip, roles } from './core.js';
import { PlatformReads } from './reads.js';

export class PlatformCases extends PlatformReads {
  async create(ctx: Context, input: unknown) {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    // A group draft may start before its destination is entered; saving and submitting still require one.
    const p = (
      (input as { kind?: unknown } | null)?.kind === 'group'
        ? applicationSchema.extend({
            destination: applicationSchema.shape.destination.or(z.literal('')).default(''),
          })
        : applicationSchema
    ).parse(input);
    if (ctx.role === 'customer' && p.kind !== 'individual')
      fail(403, 'ROLE_DENIED', 'Use an operator workspace for group tours.');
    if (ctx.role !== 'customer' && p.kind !== 'group')
      fail(403, 'ROLE_DENIED', 'Use your individual workspace for personal travel.');
    const members = p.kind === 'group' ? this.groupTravellers([], p.travellers) : null;
    const stored = members ? { ...p, travellers: members.rows } : p;
    const id = randomUUID(),
      reference = `ET-${new Date().getUTCFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
    await this.db.tx(ctx, async (db) => {
      await db.query(
        "INSERT INTO cases(id,tenant_id,owner_id,reference,kind,status,payload) VALUES($1,$2,$3,$4,$5,'DRAFT',$6)",
        [
          id,
          ctx.tenantId,
          ctx.userId,
          reference,
          p.kind,
          encrypt(stored, `${ctx.tenantId}:${id}`, this.db.config.key),
        ],
      );
      if (members) await this.recordMemberships(db, ctx, id, members.created);
      await this.audit(db, ctx, { id, tenant_id: ctx.tenantId }, 'application.created');
    });
    return this.detail(ctx, id);
  }
  async update(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer', 'preparer', 'submitter']);
    const body = z
      .object({
        expectedVersion: expected,
        payload: applicationSchema,
        importBatchId: uuid.optional(),
        importSelection: z
          .array(
            z
              .object({
                index: z.number().int().min(0).max(999),
                sourceRow: z.number().int().min(2),
                proof: z.string().regex(/^[0-9a-f]{64}$/),
              })
              .strict(),
          )
          .min(1)
          .max(1000)
          .optional(),
      })
      .strict()
      .parse(input);
    if (body.importSelection && !body.importBatchId)
      fail(400, 'IMPORT_CHANGED', 'Select a preview batch before applying rows.');
    await this.db.tx(ctx, async (db) => {
      const apply = async () => {
        const row = await this.row(db, id, true);
        if (row.status !== 'DRAFT' || row.version !== body.expectedVersion)
          fail(
            409,
            'VERSION_CONFLICT',
            'This application changed or is frozen. Refresh before editing.',
          );
        const tour = row.kind === 'group' ? await this.latestTour(db, id) : null;
        if (
          tour &&
          !['RETURNED', 'REJECTED'].includes(this.tourStatus(await this.decisions(db, tour.id)))
        )
          fail(409, 'TOUR_ROSTER_FROZEN', 'The submitted TeleTour trip and roster are frozen.');
        if (body.payload.kind !== row.kind)
          fail(400, 'KIND_IMMUTABLE', 'Application type cannot change.');
        if (body.importBatchId) {
          const selection = body.importSelection;
          const batch = (
            await db.query(
              'SELECT * FROM import_batches WHERE id=$1 AND case_id=$2 AND tenant_id=$3 FOR UPDATE',
              [body.importBatchId, id, ctx.tenantId],
            )
          ).rows[0];
          if (
            !batch ||
            batch.actor_id !== ctx.userId ||
            batch.applied_version !== null ||
            (selection
              ? selection.length !== body.payload.travellers.length ||
                selection.length > batch.accepted_count ||
                selection.some(({ index, sourceRow, proof }, position) => {
                  if (
                    index >= batch.accepted_count ||
                    (position &&
                      (index <= selection[position - 1].index ||
                        sourceRow <= selection[position - 1].sourceRow))
                  )
                    return true;
                  const expectedProof = this.importDigest([
                    'manifest-row',
                    body.importBatchId,
                    index,
                    sourceRow,
                    body.payload.travellers[position],
                  ]);
                  return !timingSafeEqual(
                    Buffer.from(proof, 'hex'),
                    Buffer.from(expectedProof, 'hex'),
                  );
                })
              : batch.error_count !== 0 ||
                batch.accepted_count !== body.payload.travellers.length ||
                batch.rows_digest !== this.importDigest(body.payload.travellers))
          )
            fail(
              409,
              'IMPORT_CHANGED',
              'Import preview does not match the saved manifest. Preview the current file again.',
            );
        }
        const previous = this.payload(row);
        const members =
          row.kind === 'group'
            ? this.groupTravellers(previous.travellers, body.payload.travellers)
            : null;
        const stored = members ? { ...body.payload, travellers: members.rows } : body.payload;
        const rosterChanged =
          row.kind === 'group' &&
          contentHash(sharedTrip(previous)) !== contentHash(sharedTrip(stored));
        if (members) await this.recordMemberships(db, ctx, id, members.created);
        await db.query(
          'UPDATE cases SET payload=$1,version=version+1,roster_version=roster_version+$3,updated_at=now() WHERE id=$2',
          [encrypt(stored, `${ctx.tenantId}:${id}`, this.db.config.key), id, rosterChanged ? 1 : 0],
        );
        if (tour)
          await db.query('UPDATE review_grants SET active=false WHERE snapshot_id=$1', [tour.id]);
        if (body.importBatchId) {
          await db.query(
            'UPDATE import_batches SET applied_version=$1,selected_source_rows=$2,selection_digest=$3 WHERE id=$4',
            [
              row.version + 1,
              body.importSelection?.map(({ sourceRow }) => sourceRow) ?? null,
              body.importSelection ? this.importDigest(body.payload.travellers) : null,
              body.importBatchId,
            ],
          );
          await this.audit(db, ctx, row, 'manifest.import.applied');
        }
        await this.audit(db, ctx, row, 'draft.updated');
        return id;
      };
      if (body.importBatchId) {
        await this.command(
          db,
          ctx,
          body.importBatchId,
          'manifest.import.apply',
          { actorId: ctx.userId, id, ...body },
          apply,
        );
        const applied = await this.row(db, id, true);
        if (applied.status !== 'DRAFT' || applied.version !== body.expectedVersion + 1)
          fail(409, 'IMPORT_CHANGED', 'This imported draft changed. Refresh before editing.');
      } else await apply();
    });
    return this.detail(ctx, id);
  }
  async submit(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer', 'submitter']);
    this.demo();
    const body = z
      .object({ expectedVersion: expected, idempotencyKey: uuid, attested: z.literal(true) })
      .strict()
      .parse(input);
    await this.db.tx(ctx, async (db) =>
      this.command(db, ctx, body.idempotencyKey, 'submit', { id, ...body }, async () => {
        const row = await this.row(db, id, true);
        if (row.status !== 'DRAFT' || row.version !== body.expectedVersion)
          fail(409, 'VERSION_CONFLICT', 'Draft changed or was submitted. Refresh and retry.');
        if ((row.kind === 'individual') !== (ctx.role === 'customer'))
          fail(403, 'ROLE_DENIED', 'This workspace cannot submit this application type.');
        // A change of a paid ePolicy after the trip started fixes names only (ADR-103): the
        // start date is the paid one, so it may lie in the past.
        const replacing = row.kind === 'individual' ? await this.openReplacementRow(db, id) : null;
        const p = this.payload(row),
          errors = [
            ...validateInsuranceSubmission(p),
            ...(replacing?.names_only
              ? []
              : startDateErrors(p.startDate, vientianeToday(this.now()))),
          ];
        if (replacing?.names_only) {
          const from = (
            await db.query('SELECT payload FROM snapshots WHERE id=$1', [replacing.from_snapshot])
          ).rows[0];
          const paid = decrypt<Snapshot>(
            from.payload,
            `${row.tenant_id}:${replacing.from_snapshot}`,
            this.db.config.key,
          ).application;
          if (!namesOnlyChange(paid, p))
            fail(
              409,
              'REPLACEMENT_NAMES_ONLY',
              'The trip has started, so only traveller names can change. Discard the other changes.',
            );
        }
        if (errors.length)
          throw new (await import('@nestjs/common')).HttpException(
            {
              code: 'SUBMISSION_INVALID',
              message: 'Resolve the application checks.',
              fields: errors,
            },
            422,
          );
        const tour = row.kind === 'group' ? await this.latestTour(db, id) : null;
        const submitted = tour
          ? decrypt<Snapshot>(tour.payload, `${ctx.tenantId}:${tour.id}`, this.db.config.key)
          : null;
        if (tour && submitted) {
          if (
            contentHash(sharedTrip(submitted.application)) !== contentHash(sharedTrip(p)) ||
            tour.insured_hash !== insuredHash(p.travellers)
          )
            fail(
              409,
              'INSURED_SET_CHANGED',
              'Insurance must use the submitted TeleTour trip and roster.',
            );
        }
        const applicableTourEntry =
          tour &&
          !['RETURNED', 'REJECTED'].includes(this.tourStatus(await this.decisions(db, tour.id)))
            ? submitted?.application
            : null;
        const profileIdentity = {
            kind: row.kind === 'individual' ? ('personal' as const) : ('company' as const),
            owner: row.kind === 'individual' ? row.owner_id : row.tenant_id,
          },
          profile = await this.profileRow(db, ctx, profileIdentity);
        const insurance: Application =
          p.kind === 'group'
            ? {
                kind: 'group',
                startDate: p.startDate,
                endDate: p.endDate,
                destination: p.destination,
                destinationPlace: p.destinationPlace,
                entryPoint: applicableTourEntry?.entryPoint ?? p.entryPoint,
                entryBorder: applicableTourEntry?.entryBorder ?? p.entryBorder,
                travellers: p.travellers,
                itinerary: [],
              }
            : p;
        const snapshotId = randomUUID(),
          payload: Snapshot = {
            application: insurance,
            reference: row.reference,
            version: row.version,
            profile: {
              tenantId: row.tenant_id,
              kind: profileIdentity.kind,
              ownerId: profileIdentity.owner,
              version: profile?.version ?? 0,
            },
          };
        await db.query(
          'INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash,roster_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
          [
            snapshotId,
            id,
            ctx.tenantId,
            row.version,
            encrypt(payload, `${ctx.tenantId}:${snapshotId}`, this.db.config.key),
            contentHash(payload),
            insuredHash(p.travellers),
            row.roster_version,
          ],
        );
        await db.query(
          "UPDATE cases SET status='SUBMITTED',current_snapshot=$1,updated_at=now() WHERE id=$2",
          [snapshotId, id],
        );
        await this.audit(db, ctx, row, 'snapshot.submitted.demo', snapshotId);
        await this.outbox(db, row, 'contract.submitted.demo', snapshotId);
        await notify(db, ctx, {
          recipients: [row.owner_id, ctx.userId],
          caseId: id,
          kind: 'application.submitted',
          sourceId: snapshotId,
          reference: row.reference,
        });
        return id;
      }),
    );
    return this.detail(ctx, id);
  }
  async submitTour(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['submitter']);
    this.demo();
    const body = z
      .object({
        expectedVersion: z.number().int().min(0),
        idempotencyKey: uuid,
        attested: z.literal(true),
        payload: applicationSchema,
        // teletour.v2 readiness: passport expiry is not stored, so the agency declares it.
        passportValidityDeclared: z.boolean().optional(),
      })
      .strict()
      .parse(input);
    await this.db.tx(ctx, async (db) =>
      this.command(db, ctx, body.idempotencyKey, 'teletour.submit', { id, ...body }, async () => {
        const row = await this.row(db, id, true);
        if (row.kind !== 'group' || body.payload.kind !== 'group')
          fail(409, 'GROUP_REQUIRED', 'TeleTour is available only for group trips.');
        const insuranceRow = row.current_snapshot
          ? (
              await db.query('SELECT * FROM snapshots WHERE id=$1 AND purpose=$2', [
                row.current_snapshot,
                'insurance',
              ])
            ).rows[0]
          : null;
        if (row.status === 'SUBMITTED' && !insuranceRow)
          fail(409, 'INSURANCE_SNAPSHOT_MISSING', 'Insurance snapshot is missing.');
        const insurance = insuranceRow
          ? decrypt<Snapshot>(
              insuranceRow.payload,
              `${ctx.tenantId}:${insuranceRow.id}`,
              this.db.config.key,
            )
          : null;
        const source = insurance?.application ?? this.payload(row);
        if (
          contentHash(sharedTrip(source)) !== contentHash(sharedTrip(body.payload)) ||
          (insuranceRow && insuranceRow.insured_hash !== insuredHash(body.payload.travellers))
        )
          fail(409, 'INSURED_SET_CHANGED', 'TeleTour must use the shared trip and roster.');
        if (
          insurance?.application.entryPoint &&
          contentHash({
            point: insurance.application.entryPoint,
            border: insurance.application.entryBorder,
          }) !== contentHash({ point: body.payload.entryPoint, border: body.payload.entryBorder })
        )
          fail(409, 'ENTRY_FROZEN', 'TeleTour must use the submitted insurance entry.');
        // Meals and shopping are checked under the policy in force now (ADR-100).
        const errors = validateSubmission(body.payload, await loadPolicy(db));
        if (errors.length)
          throw new (await import('@nestjs/common')).HttpException(
            {
              code: 'TELETOUR_INVALID',
              message: 'Complete the TeleTour plan and licences.',
              fields: errors,
            },
            422,
          );
        const prior = await this.latestTour(db, id);
        const priorApplication = prior
          ? decrypt<Snapshot>(prior.payload, `${ctx.tenantId}:${prior.id}`, this.db.config.key)
              .application
          : null;
        const legacyVehicleAllowed = priorApplication
          ? !!priorApplication.vehicleLicence && !priorApplication.vehicles
          : !!insuranceRow?.legacy_review_required ||
            source.travellers.some((traveller) => !traveller.membershipId);
        if (body.payload.vehicleLicence && !legacyVehicleAllowed)
          fail(422, 'VEHICLE_ASSIGNMENTS_REQUIRED', 'Assign every traveller to a vehicle.');
        if ((prior ? Number(prior.version) : 0) !== body.expectedVersion)
          fail(409, 'VERSION_CONFLICT', 'TeleTour version changed. Refresh before submitting.');
        if (prior) {
          const decisions = await this.decisions(db, prior.id);
          // An applied endorsement (ADR-035) changed the insured roster after this TeleTour
          // version: its review no longer applies, so a new version must go through review.
          if (
            !['RETURNED', 'REJECTED'].includes(this.tourStatus(decisions)) &&
            !(await this.tourSuperseded(db, row, prior))
          )
            fail(409, 'TOUR_FROZEN', 'Current TeleTour version is under review or approved.');
        }
        const financial = await this.financial(db, row.current_snapshot);
        if (financial.bound || (prior && financial.paid))
          fail(
            409,
            'PAYMENT_LOCK',
            'A paid or bound group needs a reconciliation/amendment workflow before replacing TeleTour.',
          );
        // teletour.v2 (ADR-036): the readiness checklist blocks submit; the version then
        // freezes the review policy it was submitted under.
        const v2 = (await loadFlags(db, ctx))[teletourFlag]
          ? await assertReady(
              db,
              body.payload,
              row.current_snapshot,
              body.passportValidityDeclared === true,
            )
          : null;
        if (prior) {
          await db.query('UPDATE review_grants SET active=false WHERE snapshot_id=$1', [prior.id]);
        }
        const profileIdentity = { kind: 'company' as const, owner: row.tenant_id },
          profile = insurance ? null : await this.profileRow(db, ctx, profileIdentity);
        const snapshotId = randomUUID(),
          version = body.expectedVersion + 1,
          snapshot: Snapshot = {
            application: body.payload,
            reference: row.reference,
            version,
            insuranceAtSubmission: this.stage(financial),
            profile: insurance?.profile ?? {
              tenantId: row.tenant_id,
              kind: 'company',
              ownerId: row.tenant_id,
              version: profile?.version ?? 0,
            },
          };
        await db.query(
          "INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash,purpose,roster_version) VALUES($1,$2,$3,$4,$5,$6,$7,'teletour',$8)",
          [
            snapshotId,
            id,
            ctx.tenantId,
            version,
            encrypt(snapshot, `${ctx.tenantId}:${snapshotId}`, this.db.config.key),
            contentHash(snapshot),
            insuredHash(body.payload.travellers),
            row.roster_version,
          ],
        );
        if (v2)
          await recordSubmission(db, ctx, {
            snapshotId,
            caseId: id,
            version,
            policy: v2.policy,
            items: v2.items,
            payload: body.payload,
          });
        await this.ensureVerificationHandles(
          db,
          ctx,
          id,
          body.payload.travellers,
          insuredHash(body.payload.travellers),
          snapshotId,
        );
        for (const [reviewer, stage, agency] of [
          [
            '00000000-0000-4000-8000-000000000003',
            'tourism',
            '00000000-0000-4000-8000-000000000103',
          ],
          [
            '00000000-0000-4000-8000-000000000004',
            'security',
            '00000000-0000-4000-8000-000000000104',
          ],
        ])
          await db.query(
            'INSERT INTO review_grants(snapshot_id,tenant_id,reviewer_id,stage,active,reviewer_tenant_id) VALUES($1,$2,$3,$4,true,$5)',
            [snapshotId, ctx.tenantId, reviewer, stage, agency],
          );
        await this.audit(db, ctx, row, 'teletour.submitted.demo', snapshotId);
        await this.outbox(db, row, 'teletour.submitted.demo', snapshotId);
        return snapshotId;
      }),
    );
    return this.detail(ctx, id);
  }
  /**
   * Discards an open change of a paid ePolicy before the new version is paid: the paid version
   * becomes current again, unchanged (ADR-103).
   */
  async discardReplacement(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer']);
    const body = z.object({ expectedVersion: expected }).strict().parse(input);
    await this.db.tx(ctx, async (db) => {
      const row = await this.row(db, id, true);
      if (row.version !== body.expectedVersion)
        fail(409, 'VERSION_CONFLICT', 'This trip changed. Refresh and try again.');
      const open = await this.openReplacementRow(db, id);
      if (!open) fail(409, 'NO_REPLACEMENT', 'There is no open change to discard.');
      if (
        row.current_snapshot &&
        (
          await db.query(
            "SELECT 1 FROM payments WHERE snapshot_id=$1 AND status='SIMULATED_SUCCEEDED'",
            [row.current_snapshot],
          )
        ).rowCount
      )
        fail(409, 'REPLACEMENT_PAID', 'The new version is already paid.');
      const from = (
        await db.query('SELECT payload FROM snapshots WHERE id=$1', [open.from_snapshot])
      ).rows[0];
      const application = decrypt<Snapshot>(
        from.payload,
        `${row.tenant_id}:${open.from_snapshot}`,
        this.db.config.key,
      ).application;
      await db.query(
        "UPDATE cases SET status='SUBMITTED',current_snapshot=$1,payload=$2,version=version+1,updated_at=now() WHERE id=$3",
        [
          open.from_snapshot,
          encrypt(application, `${row.tenant_id}:${row.id}`, this.db.config.key),
          id,
        ],
      );
      await db.query(
        "UPDATE policy_replacements SET status='discarded',closed_at=now() WHERE id=$1",
        [open.id],
      );
      await this.audit(db, ctx, row, 'policy.replacement.discarded', open.from_snapshot);
      await this.syncBorderFeed(db, ctx, id);
    });
    return this.detail(ctx, id);
  }
  async revise(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['customer', 'submitter']);
    const body = z.object({ expectedVersion: expected }).strict().parse(input);
    await this.db.tx(ctx, async (db) => {
      const row = await this.row(db, id, true);
      if (row.version !== body.expectedVersion || row.status !== 'SUBMITTED')
        fail(
          409,
          'VERSION_CONFLICT',
          'Refresh the submitted application before creating a revision.',
        );
      const paid = (
        await db.query(
          "SELECT 1 FROM payments p JOIN quotes q ON q.id=p.quote_id WHERE q.snapshot_id=$1 AND p.status='SIMULATED_SUCCEEDED'",
          [row.current_snapshot],
        )
      ).rowCount;
      // A paid individual trip is changed by replacing its ePolicy (ADR-103); a paid group
      // changes its roster through a change request to its insurer (ADR-034).
      if (paid) {
        if (row.kind !== 'individual')
          fail(
            409,
            'PAYMENT_LOCK',
            'A paid group changes its roster through a change request to its insurer.',
          );
        await this.openReplacement(db, ctx, row);
      }
      await db.query('UPDATE review_grants SET active=false WHERE snapshot_id=$1', [
        row.current_snapshot,
      ]);
      await db.query(
        "UPDATE cases SET status='DRAFT',current_snapshot=null,version=version+1,updated_at=now() WHERE id=$1",
        [id],
      );
      await this.audit(db, ctx, row, 'revision.created', row.current_snapshot);
    });
    return this.detail(ctx, id);
  }
  async decide(ctx: Context, id: string, input: unknown) {
    roles(ctx, ['tourism', 'security']);
    this.demo();
    uuid.parse(id);
    const body = z
      .object({
        snapshotHash: z.string().length(64),
        outcome: z.enum(['DEMO_APPROVED', 'RETURNED', 'REJECTED']),
        reason: z.string().trim().min(3).max(500),
        // teletour.v2 only: return comments pinned to fields of this version.
        fieldComments: fieldCommentsSchema.optional(),
      })
      .strict()
      .parse(input);
    let contract: { contractNumber: string; notified: Record<string, number> } | null = null;
    let scope: { case_id: string; tenant_id: string; actor_id: string } | null = null;
    await this.db.tx(ctx, async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [id]);
      const row = (
        await db.query(
          'SELECT s.*,g.stage FROM snapshots s JOIN review_grants g ON g.snapshot_id=s.id WHERE s.id=$1 AND g.reviewer_id=$2 AND g.active AND g.stage=$3 AND g.reviewer_tenant_id=$4',
          [id, ctx.userId, ctx.role, ctx.tenantId],
        )
      ).rows[0];
      if (!row) fail(404, 'NOT_FOUND', 'Assigned snapshot was not found.');
      if (row.snapshot_hash !== body.snapshotHash)
        fail(409, 'SNAPSHOT_CHANGED', 'The reviewed snapshot does not match.');
      const decisions = await this.decisions(db, id);
      if (decisions.some((d) => d.stage === ctx.role))
        fail(409, 'ALREADY_DECIDED', 'This stage already has an immutable decision.');
      // A teletour.v2 version keeps the order it was submitted under (ADR-036); older
      // versions keep tourism first, then security.
      const submission = row.purpose === 'teletour' ? await submissionFor(db, id) : null;
      const stage = ctx.role as 'tourism' | 'security';
      if (submission) {
        if (decisions.some((d) => d.outcome !== 'DEMO_APPROVED'))
          fail(409, 'VERSION_CLOSED', 'This version was already returned or rejected.');
        if (!stageOpen(submission.stage_order, stage, decisions))
          fail(409, 'STAGE_ORDER', 'The earlier review stage must complete first.');
      } else if (
        ctx.role === 'security' &&
        !decisions.some((d) => d.stage === 'tourism' && d.outcome === 'DEMO_APPROVED')
      )
        fail(409, 'STAGE_ORDER', 'Tourism review must complete first.');
      const comments = body.fieldComments ?? [];
      if (comments.length && (!submission || body.outcome !== 'RETURNED'))
        fail(
          422,
          'FIELD_COMMENTS_NOT_ALLOWED',
          'Field comments apply only when returning a TeleTour version.',
        );
      if (submission && body.outcome === 'RETURNED' && !comments.length)
        fail(422, 'FIELD_COMMENTS_REQUIRED', 'Pin at least one comment to a field.');
      if (new Set(comments.map((c) => c.field)).size !== comments.length)
        fail(422, 'FIELD_COMMENTS_DUPLICATE', 'Use one comment per field.');
      const payload = decrypt<Snapshot>(row.payload, `${row.tenant_id}:${id}`, this.db.config.key);
      if (
        body.outcome === 'DEMO_APPROVED' &&
        (row.purpose === 'teletour'
          ? validateSubmission(payload.application)
          : validateLegacyGroupSubmission(payload.application)
        ).length
      )
        fail(422, 'REVIEW_BLOCKED', 'Submission checks are unresolved.');
      const decisionId = randomUUID();
      await db.query(
        'INSERT INTO decisions(id,snapshot_id,tenant_id,reviewer_id,stage,outcome,reason) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [decisionId, id, row.tenant_id, ctx.userId, ctx.role, body.outcome, body.reason],
      );
      const caseRef = { id: row.case_id, tenant_id: row.tenant_id };
      await this.audit(db, ctx, caseRef, `review.${ctx.role}.${body.outcome.toLowerCase()}`, id);
      // Refund and cancel (ADR-040): a rejected TeleTour permit on a paid group opens a
      // whole-trip refund assessment for the insurer while `refund.cancel` is on for the agency.
      if (body.outcome === 'REJECTED' && row.purpose === 'teletour')
        await openPermitAssessment(
          db,
          id,
          payload.application,
          (await insurerDirectory(db)).tenants,
        );
      // The last approval of a TeleTour version may complete a paid group (issue after
      // payment, migration 059): find the case to issue for, outside this transaction.
      if (
        body.outcome === 'DEMO_APPROVED' &&
        row.purpose === 'teletour' &&
        this.tourStatus([...decisions, { stage, outcome: 'DEMO_APPROVED' }]) === 'DEMO_APPROVED'
      )
        scope = (await db.query('SELECT * FROM delegated_bind_scope($1)', [id])).rows[0] ?? null;
      if (!submission) return;
      if (body.outcome !== 'DEMO_APPROVED') {
        await recordComments(db, ctx, {
          snapshotId: id,
          tenantId: row.tenant_id,
          caseId: row.case_id,
          decisionId,
          stage,
          comments,
        });
        await db.query('SELECT teletour_notify_outcome($1,$2)', [id, body.outcome]);
        return;
      }
      if (this.tourStatus([...decisions, { stage, outcome: 'DEMO_APPROVED' }]) !== 'DEMO_APPROVED')
        return;
      const issued = (
        await db.query(
          'SELECT contract_number,agency,insurer,border FROM teletour_issue_demo_contract($1)',
          [id],
        )
      ).rows[0];
      contract = {
        contractNumber: issued.contract_number,
        notified: { agency: issued.agency, insurer: issued.insurer, border: issued.border },
      };
      await this.audit(db, ctx, caseRef, 'teletour.contract.demo_recorded', id);
    });
    // The approval completes a paid group: issue its demo ePolicy for the agency, as the
    // submitter who sent this TeleTour version (the reviewer cannot read the case).
    // Assigned inside the transaction callback, which TypeScript does not follow.
    const found = scope as { case_id: string; tenant_id: string; actor_id: string } | null;
    if (found) {
      const agency: Context = {
        userId: found.actor_id,
        tenantId: found.tenant_id,
        role: 'submitter',
        name: 'Delegated issue (demo)',
      };
      await this.db.tx(agency, async (db) => {
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [found.case_id]);
        await this.issueDelegated(db, agency, await this.row(db, found.case_id, true));
        // D2: an approved group joins the border list (ADR-081).
        await this.syncBorderFeed(db, agency, found.case_id);
      });
    }
    return { status: 'RECORDED', synthetic: true, ...(contract ? { contract } : {}) };
  }
}
