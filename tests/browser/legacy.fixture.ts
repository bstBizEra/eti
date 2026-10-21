import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { contentHash, encrypt, insuredHash } from '../../server/domain.js';

const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const tenant = (n: number) => `00000000-0000-4000-8000-${String(100 + n).padStart(12, '0')}`;
export const legacyReference = (project: string) => `ET-LEGACY-${project.toUpperCase()}`;

export async function seedLegacyBrowser(url: string, key: string) {
  const pool = new pg.Pool({ connectionString: url });
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    for (const file of [
      '001_initial',
      '002_object_boundaries',
      '003_reviewer_workspace',
      '004_profiles',
      '005_import_lineage',
      '006_demo_payment_method',
    ]) {
      await db.query(await readFile(`server/migrations/${file}.sql`, 'utf8'));
      await db.query('INSERT INTO schema_migrations(version) VALUES($1)', [
        Number(file.slice(0, 3)),
      ]);
    }
    for (const [n, name, role, kind, organisation] of [
      [2, 'Sone · tour operator', 'submitter', 'operator', 'Mekong Journeys'],
      [3, 'Noy · tourism reviewer', 'tourism', 'agency', 'Tourism review workspace'],
      [4, 'Kham · security reviewer', 'security', 'agency', 'Security review workspace'],
    ] as const) {
      await db.query(
        "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,$3)",
        [user(n), user(n), name],
      );
      await db.query('INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3)', [
        tenant(n),
        organisation,
        kind,
      ]);
      await db.query('INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3)', [
        user(n),
        tenant(n),
        role,
      ]);
    }
    for (const project of ['desktop', 'mobile']) {
      const caseId = randomUUID(),
        snapshotId = randomUUID(),
        reference = legacyReference(project),
        application = {
          kind: 'group',
          destination: `Legacy upgrade ${project}`,
          startDate: '2026-12-01',
          endDate: '2026-12-01',
          travellers: [
            {
              name: 'Legacy Synthetic Traveller',
              nationality: 'LA',
              birthDate: '1990-01-01',
              documentNumber: `TEST-LEGACY-${project.toUpperCase()}`,
            },
          ],
          itinerary: [
            {
              date: '2026-12-01',
              route: 'Vientiane to Luang Prabang',
              meals: 'Lunch',
              stay: 'Guesthouse',
              shopping: 'None',
            },
          ],
          companyLicence: { number: 'TEST-COMPANY', expiresOn: '2027-01-01' },
          guideLicence: { number: 'TEST-GUIDE', expiresOn: '2027-01-01' },
          vehicleLicence: { number: 'TEST-CAR', expiresOn: '2027-01-01', capacity: 10 },
        } as const,
        snapshot = {
          application,
          reference,
          version: 1,
          profile: { tenantId: tenant(2), kind: 'company', ownerId: tenant(2), version: 0 },
        };
      await db.query(
        "INSERT INTO cases(id,tenant_id,owner_id,reference,kind,status,payload) VALUES($1,$2,$3,$4,'group','DRAFT',$5)",
        [
          caseId,
          tenant(2),
          user(2),
          reference,
          encrypt(application, `${tenant(2)}:${caseId}`, key),
        ],
      );
      await db.query(
        'INSERT INTO snapshots(id,case_id,tenant_id,version,payload,snapshot_hash,insured_hash) VALUES($1,$2,$3,1,$4,$5,$6)',
        [
          snapshotId,
          caseId,
          tenant(2),
          encrypt(snapshot, `${tenant(2)}:${snapshotId}`, key),
          contentHash(snapshot),
          insuredHash(application.travellers),
        ],
      );
      await db.query("UPDATE cases SET status='SUBMITTED',current_snapshot=$1 WHERE id=$2", [
        snapshotId,
        caseId,
      ]);
      for (const [reviewer, stage] of [
        [3, 'tourism'],
        [4, 'security'],
      ] as const)
        await db.query(
          'INSERT INTO review_grants(snapshot_id,tenant_id,reviewer_id,stage,active,reviewer_tenant_id) VALUES($1,$2,$3,$4,true,$5)',
          [snapshotId, tenant(2), user(reviewer), stage, tenant(reviewer)],
        );
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
    await pool.end();
  }
}
