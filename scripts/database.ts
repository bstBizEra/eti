import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { config as dotenv } from 'dotenv';
import { migrate } from '../server/migrations.js';
import { seedBorder } from './border-seed.js';
import { seedGovernment } from './gov-seed.js';
import { ruleKinds, syntheticRuleDefaults } from '../shared/rules.js';

const command = process.argv[2];
if (!['setup', 'migrate', 'seed', 'stop'].includes(command))
  throw new Error('Choose setup, migrate, seed or stop.');
if (command === 'seed') {
  const target = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : undefined;
  if (
    process.env.NODE_ENV !== 'test' ||
    !target ||
    !['127.0.0.1', 'localhost'].includes(target.hostname) ||
    !/^\/etravel_check_\d+_[0-9a-f]+$/.test(target.pathname)
  )
    throw new Error('Explicit seed requires NODE_ENV=test and a local disposable database.');
}
const local = resolve('.local');
const data = join(local, 'postgres');
const bin =
  process.env.PG_BIN ??
  (process.platform === 'win32' ? 'C:\\laragon\\bin\\postgresql\\postgresql-17.10\\bin' : '');
const executable = (name: string) =>
  bin ? join(bin, name + (process.platform === 'win32' ? '.exe' : '')) : name;
const run = (name: string, args: string[]) =>
  execFileSync(executable(name), args, { stdio: 'inherit', windowsHide: true });
if (command === 'stop') {
  if (existsSync(join(data, 'postmaster.pid')))
    run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
  process.exit(0);
}
if (command === 'setup') {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Local setup is disabled in production.');
  mkdirSync(local, { recursive: true });
  if (!existsSync('.env')) {
    const password = randomBytes(24).toString('hex');
    writeFileSync(
      '.env',
      `PORT=4180\nAPP_ORIGIN=http://127.0.0.1:5180\nDATABASE_URL=postgresql://etravel_migrator:${password}@127.0.0.1:55438/etravel\nDATA_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}\nDEV_LOGIN=true\n`,
    );
    dotenv({ override: true });
  }
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== '127.0.0.1' || url.port !== '55438' || url.pathname !== '/etravel')
    throw new Error(
      'db:setup only operates on the isolated local database at 127.0.0.1:55438/etravel. Use db:migrate for a separately provisioned database.',
    );
  if (!existsSync(join(data, 'PG_VERSION'))) {
    const passwordFile = join(local, 'initial-password');
    writeFileSync(passwordFile, decodeURIComponent(url.password), { mode: 0o600 });
    try {
      run('initdb', [
        '-D',
        data,
        '-U',
        decodeURIComponent(url.username),
        '--pwfile=' + passwordFile,
        '-A',
        'scram-sha-256',
        '--encoding=UTF8',
        '--locale=C',
      ]);
    } finally {
      unlinkSync(passwordFile);
    }
  }
  if (!existsSync(join(data, 'postmaster.pid')))
    run('pg_ctl', [
      '-D',
      data,
      '-l',
      join(local, 'postgres.log'),
      '-o',
      '-h 127.0.0.1 -p 55438',
      '-w',
      'start',
    ]);
  const admin = new pg.Pool({ connectionString: new URL('postgres', url).href });
  if (!(await admin.query("SELECT 1 FROM pg_database WHERE datname='etravel'")).rowCount)
    await admin.query('CREATE DATABASE etravel');
  await admin.end();
}
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
await migrate(pool);
const client = await pool.connect();
try {
  console.log('Database migrations are applied.');
  if (command === 'setup' || command === 'seed') {
    await client.query('BEGIN');
    const seeds = [
      [
        '00000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000101',
        'customer',
        'Individual workspace',
        'individual',
        'Mali · traveller',
      ],
      [
        '00000000-0000-4000-8000-000000000002',
        '00000000-0000-4000-8000-000000000102',
        'submitter',
        'Mekong Journeys',
        'operator',
        'Sone · tour operator',
      ],
      [
        '00000000-0000-4000-8000-000000000003',
        '00000000-0000-4000-8000-000000000103',
        'tourism',
        'Tourism review workspace',
        'agency',
        'Noy · tourism reviewer',
      ],
      [
        '00000000-0000-4000-8000-000000000004',
        '00000000-0000-4000-8000-000000000104',
        'security',
        'Security review workspace',
        'agency',
        'Kham · security reviewer',
      ],
      [
        '00000000-0000-4000-8000-000000000005',
        '00000000-0000-4000-8000-000000000105',
        'submitter',
        'Independent Tours',
        'operator',
        'Vieng · unrelated operator',
      ],
      [
        '00000000-0000-4000-8000-000000000006',
        '00000000-0000-4000-8000-000000000106',
        'customer',
        'Second individual workspace',
        'individual',
        'Dao · unrelated traveller',
      ],
      [
        '00000000-0000-4000-8000-000000000007',
        '00000000-0000-4000-8000-000000000102',
        'preparer',
        'Mekong Journeys',
        'operator',
        'Phet · tour preparer',
      ],
      ...['A', 'B', 'C', 'D', 'E'].map((letter, index) => [
        `00000000-0000-4000-8000-${String(index + 8).padStart(12, '0')}`,
        `00000000-0000-4000-8000-${String(index + 201).padStart(12, '0')}`,
        'insurer',
        `Demo Insurer ${letter}`,
        'insurer',
        `Insurer ${letter} · demo portal`,
      ]),
    ];
    for (const [user, tenant, role, name, kind, display] of seeds) {
      await client.query(
        "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,$3) ON CONFLICT DO NOTHING",
        [user, user, display],
      );
      await client.query(
        'INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [tenant, name, kind],
      );
      await client.query(
        'INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [user, tenant, role],
      );
    }
    await client.query(
      "INSERT INTO memberships(user_id,tenant_id,role) VALUES('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000102','preparer') ON CONFLICT DO NOTHING",
    );
    // Planned-portal officers (migration 014). They hold a jurisdiction but no case access.
    const officers = [
      [
        '00000000-0000-4000-8000-000000000013',
        '00000000-0000-4000-8000-000000000301',
        'gov_province',
        'Luang Prabang Provincial Tourism',
        'government',
        'Bounmy · province officer',
        'province',
        '6',
        'Louang Phabang',
        'lao-datamaps-6e9a38a-2026-06-05',
      ],
      [
        '00000000-0000-4000-8000-000000000014',
        '00000000-0000-4000-8000-000000000302',
        'border',
        'Boten Checkpoint',
        'government',
        'Khamla · border officer',
        'checkpoint',
        '20',
        'Boten',
        'lao-datamaps-6e9a38a-2026-06-06',
      ],
    ];
    for (const [user, tenant, role, name, kind, display, scope, code, label, version] of officers) {
      await client.query(
        "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,$3) ON CONFLICT DO NOTHING",
        [user, user, display],
      );
      await client.query(
        'INSERT INTO organisations(id,name,kind) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [tenant, name, kind],
      );
      await client.query(
        'INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [user, tenant, role],
      );
      await client.query(
        'INSERT INTO jurisdiction_assignments(id,user_id,tenant_id,scope,code,label,catalog_version) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',
        [randomUUID(), user, tenant, scope, code, label, version],
      );
    }
    // Border officer app (ADR-037): a second checkpoint officer and expected crossings.
    await seedBorder(client);
    // Government oversight dashboard (ADR-058): officers and synthetic monthly counts.
    await seedGovernment(
      client,
      (
        JSON.parse(readFileSync('public/reference/lao-places.json', 'utf8')) as {
          districts: { did: number; pid: number }[];
        }
      ).districts,
    );
    // eTravel operations accounts (roles from migration 014): admin and staff are the only roles
    // that may write the hospital directory (ADR-029). They hold no case access.
    for (const [user, role, display] of [
      ['00000000-0000-4000-8000-000000002901', 'admin', 'Anousone · eTravel admin'],
      ['00000000-0000-4000-8000-000000002902', 'staff', 'Souk · eTravel staff'],
      // Admin console (ADR-033): a second admin for four-eyes approval and a finance member.
      ['00000000-0000-4000-8000-000000002903', 'admin', 'Chanthala · second eTravel admin'],
      ['00000000-0000-4000-8000-000000002904', 'finance', 'Vanh · eTravel finance'],
    ]) {
      await client.query(
        "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,$3) ON CONFLICT DO NOTHING",
        [user, user, display],
      );
      await client.query(
        "INSERT INTO organisations(id,name,kind) VALUES('00000000-0000-4000-8000-000000002900','eTravel operations','operations') ON CONFLICT DO NOTHING",
      );
      await client.query(
        "INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,'00000000-0000-4000-8000-000000002900',$2) ON CONFLICT DO NOTHING",
        [user, role],
      );
    }
    // SOS desk drills (ADR-043): a synthetic responder directory for eTravel operations. Names
    // are invented and marked "(sample)"; no phone numbers, no real service is implied.
    for (const [id, name, kind, area] of [
      [
        '00000000-0000-4000-8000-000000003701',
        'Capital Hospital desk (sample)',
        'hospital',
        'vientiane',
      ],
      [
        '00000000-0000-4000-8000-000000003702',
        'Capital police duty desk (sample)',
        'police',
        'vientiane',
      ],
      [
        '00000000-0000-4000-8000-000000003703',
        'Luang Prabang tourist police (sample)',
        'tourist_police',
        'luang_prabang',
      ],
      [
        '00000000-0000-4000-8000-000000003704',
        'Insurer assistance line (sample)',
        'insurer_assistance',
        'vientiane',
      ],
      [
        '00000000-0000-4000-8000-000000003705',
        'Vang Vieng clinic (sample)',
        'hospital',
        'vang_vieng',
      ],
      [
        '00000000-0000-4000-8000-000000003706',
        'Pakse provincial police (sample)',
        'police',
        'pakse',
      ],
    ])
      await client.query(
        "INSERT INTO sos_responders(id,tenant_id,name,kind,area) VALUES($1,'00000000-0000-4000-8000-000000002900',$2,$3,$4) ON CONFLICT DO NOTHING",
        [id, name, kind, area],
      );
    // Rules as configuration (ADR-039): the seeded operations tenant publishes rules, and
    // version 1 of each kind is a DRAFT of synthetic placeholder values written by staff.
    // Nothing is approved by the seed; an approval needs a second person in the console.
    await client.query(
      "INSERT INTO rules_publisher(tenant_id) VALUES('00000000-0000-4000-8000-000000002900') ON CONFLICT DO NOTHING",
    );
    for (const kind of ruleKinds)
      await client.query(
        "INSERT INTO rule_set_versions(id,tenant_id,kind,version,body,note,created_by) VALUES($1,'00000000-0000-4000-8000-000000002900',$2,1,$3,'Seeded synthetic placeholder draft','00000000-0000-4000-8000-000000002902') ON CONFLICT DO NOTHING",
        [randomUUID(), kind, JSON.stringify(syntheticRuleDefaults[kind])],
      );
    // Claims (ADR-041): two medical reviewers in Demo Insurer A. Insurer A's existing member
    // stays a claims handler (no medical capability); two reviewers allow an appeal to be
    // decided by a different reviewer.
    for (const [user, display] of [
      ['00000000-0000-4000-8000-000000003502', 'Pim · Insurer A medical reviewer'],
      ['00000000-0000-4000-8000-000000003503', 'Seng · Insurer A second medical reviewer'],
    ]) {
      await client.query(
        "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,$3) ON CONFLICT DO NOTHING",
        [user, user, display],
      );
      await client.query(
        "INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,'00000000-0000-4000-8000-000000000201','insurer') ON CONFLICT DO NOTHING",
        [user],
      );
      await client.query(
        "INSERT INTO claim_medical_reviewers(insurer_tenant_id,user_id) VALUES('00000000-0000-4000-8000-000000000201',$1) ON CONFLICT DO NOTHING",
        [user],
      );
    }
    // Guarantee of payment (ADR-042): which demo insurer tenant answers GOP requests for each
    // placeholder brand. Local seed only; no production route exists.
    for (const [index, letter] of ['a', 'b', 'c', 'd', 'e'].entries())
      await client.query(
        'INSERT INTO gop_insurer_routes(insurer_id,insurer_tenant_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [`demo-${letter}`, `00000000-0000-4000-8000-${String(index + 201).padStart(12, '0')}`],
      );
    // Hospital finder sample rows (ADR-029). Clearly synthetic: invented names marked
    // "(sample)", phone numbers with the unassigned 00 area code, rough positions near
    // province centres. They are not real facility, opening-hours or network claims.
    const catalog = 'lao-datamaps-6e9a38a-2026-06-05';
    const facilities: [
      string,
      string,
      string,
      string,
      number,
      number,
      string,
      string | null,
      string,
      boolean,
      number | null,
      number | null,
      string | null,
      boolean,
    ][] = [
      [
        '1',
        'Synthetic Capital Hospital (sample)',
        'ໂຮງໝໍນະຄອນຫຼວງ ຈຳລອງ (ຕົວຢ່າງ)',
        'hospital',
        1,
        101,
        'Sample Road 1, Chanthabuly',
        '+856 00 000 0101',
        'Open every day, 24 hours',
        true,
        17.966,
        102.613,
        '2026-11-20',
        true,
      ],
      [
        '2',
        'Synthetic Riverside Clinic (sample)',
        'ຄລີນິກແຄມນ້ຳ ຈຳລອງ (ຕົວຢ່າງ)',
        'clinic',
        1,
        102,
        'Sample Lane 2, Sikhottabong',
        '+856 00 000 0102',
        'Mon–Sat 08:00–17:00',
        false,
        17.975,
        102.57,
        null,
        true,
      ],
      [
        '3',
        'Synthetic Provincial Hospital (sample)',
        'ໂຮງໝໍແຂວງ ຈຳລອງ (ຕົວຢ່າງ)',
        'hospital',
        6,
        601,
        'Sample Street 3, Luangprabang',
        '+856 00 000 0601',
        'Open every day, 24 hours',
        true,
        19.886,
        102.135,
        '2026-11-28',
        true,
      ],
      [
        '4',
        'Synthetic Old Town Clinic (sample)',
        'ຄລີນິກເມືອງເກົ່າ ຈຳລອງ (ຕົວຢ່າງ)',
        'clinic',
        6,
        601,
        'Sample Street 4, Luangprabang',
        null,
        'Daily 09:00–20:00',
        false,
        null,
        null,
        '2026-10-02',
        true,
      ],
      [
        '5',
        'Synthetic Southern Hospital (sample)',
        'ໂຮງໝໍພາກໃຕ້ ຈຳລອງ (ຕົວຢ່າງ)',
        'hospital',
        16,
        1601,
        'Sample Avenue 5, Pakse',
        '+856 00 000 1601',
        'Open every day, 24 hours',
        true,
        15.12,
        105.8,
        null,
        true,
      ],
      [
        '6',
        'Synthetic Retired Clinic (sample)',
        'ຄລີນິກປິດແລ້ວ ຈຳລອງ (ຕົວຢ່າງ)',
        'clinic',
        6,
        602,
        'Sample Street 6, Xiengngeun',
        null,
        '',
        false,
        null,
        null,
        null,
        false,
      ],
    ];
    // Draft Lao for the sample hours (ADR-086), pending the Lao-language review.
    const hoursLo: Record<string, string> = {
      'Open every day, 24 hours': 'ເປີດທຸກມື້, 24 ຊົ່ວໂມງ',
      'Mon–Sat 08:00–17:00': 'ວັນຈັນ–ວັນເສົາ 08:00–17:00',
      'Daily 09:00–20:00': 'ທຸກມື້ 09:00–20:00',
    };
    for (const [
      n,
      en,
      lo,
      kind,
      province,
      district,
      address,
      phone,
      hours,
      emergency,
      lat,
      lng,
      verified,
      active,
    ] of facilities)
      await client.query(
        `INSERT INTO facilities(id,name_en,name_lo,kind,province_id,district_id,catalog_version,address,phone,
          opening_hours,emergency_24h,latitude,longitude,insurer_networks,source,verified_on,active,
          opening_hours_lo)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'{}','Synthetic sample data (development seed)',$14,$15,$16)
         ON CONFLICT DO NOTHING`,
        [
          `00000000-0000-4000-8000-0000000021${n.padStart(2, '0')}`,
          en,
          lo,
          kind,
          province,
          district,
          catalog,
          address,
          phone,
          hours,
          emergency,
          lat,
          lng,
          verified,
          active,
          hoursLo[String(hours)] ?? '',
        ],
      );
    // Demonstration network (ADR-042 amendment): every placeholder insurer marks the sample
    // Capital Hospital as in network, so the desk there can request a guarantee of payment;
    // the sample Provincial Hospital stays out of network (pay and claim later). Marks are
    // not contracts or direct-billing agreements. Local seed only.
    for (const index of [0, 1, 2, 3, 4])
      await client.query(
        `INSERT INTO insurer_network_facilities(insurer_tenant_id,insurer_id,facility_id,added_by)
         SELECT $1,$2,'00000000-0000-4000-8000-000000002101',m.user_id FROM memberships m
          WHERE m.tenant_id=$1 AND m.role='insurer' ORDER BY m.user_id LIMIT 1
         ON CONFLICT DO NOTHING`,
        [
          `00000000-0000-4000-8000-${String(index + 201).padStart(12, '0')}`,
          `demo-${'abcde'[index]}`,
        ],
      );
    // Hospital/clinic portal v1 (ADR-038): one synthetic front-desk account per sample hospital,
    // each in its own hospital organisation and acting for that one facility only.
    for (const [user, tenant, name, display, facility] of [
      [
        '00000000-0000-4000-8000-000000003201',
        '00000000-0000-4000-8000-000000003200',
        'Synthetic Capital Hospital (sample)',
        'Keo · hospital desk (sample)',
        '00000000-0000-4000-8000-000000002101',
      ],
      [
        '00000000-0000-4000-8000-000000003211',
        '00000000-0000-4000-8000-000000003210',
        'Synthetic Provincial Hospital (sample)',
        'Vanh · hospital desk (sample)',
        '00000000-0000-4000-8000-000000002103',
      ],
    ]) {
      await client.query(
        "INSERT INTO users(id,issuer,subject,name) VALUES($1,'local-development',$2,$3) ON CONFLICT DO NOTHING",
        [user, user, display],
      );
      await client.query(
        "INSERT INTO organisations(id,name,kind) VALUES($1,$2,'hospital') ON CONFLICT DO NOTHING",
        [tenant, name],
      );
      await client.query(
        "INSERT INTO memberships(user_id,tenant_id,role) VALUES($1,$2,'hospital') ON CONFLICT DO NOTHING",
        [user, tenant],
      );
      await client.query(
        'INSERT INTO facility_staff(user_id,tenant_id,facility_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [user, tenant, facility],
      );
    }
    await client.query('COMMIT');
    console.log(
      'Synthetic local accounts are ready. No real policies or payment records were created.',
    );
  }
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}
