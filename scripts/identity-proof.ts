/**
 * End-to-end proof of eTI staff/partner sign-in through the LOCAL authentik broker (ADR-050).
 * Run with the broker up (infra/identity/compose.yaml) as `npm run identity:proof`, which wraps
 * this file in scripts/check.ts (disposable, seeded eTI database). Headless: it drives the broker's
 * flow executor API and eTI's real /api/v1/auth/login and /api/v1/auth/callback (server/auth.ts),
 * so the authorization code, state, nonce, S256 PKCE and RS256 ID-token checks are eTI's own.
 * Synthetic identities only (*.invalid); evidence is written under .local/identity-proof/.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { loadConfig } from '../server/config.js';
import { Database } from '../server/database.js';
import {
  CookieJar,
  brokerCaPath,
  brokerOrigin,
  etiOidcEnv,
  findFlowLink,
  mailpitOrigin,
  parseOtpauth,
  readBrokerEnv,
  totp,
  type OtpParams,
} from './identity-broker.js';

const etiOrigin = 'http://127.0.0.1:4180';
const operationsTenant = '00000000-0000-4000-8000-000000002900';
const operationsAdmin = '00000000-0000-4000-8000-000000002901';

if (process.env.NODE_ENV === 'production') throw new Error('The identity proof is local only.');
if (!existsSync(brokerCaPath))
  throw new Error('Broker CA not found: start infra/identity/compose.yaml first.');
if (!process.env.NODE_EXTRA_CA_CERTS)
  throw new Error('Run through npm run identity:proof so Node trusts the local broker CA.');
const brokerEnv = readBrokerEnv();
const oidcEnv = etiOidcEnv(brokerEnv);
const adminToken = brokerEnv.AUTHENTIK_BOOTSTRAP_TOKEN;

type Result = { check: string; status: 'PASS' | 'FAIL'; detail?: string };
const results: Result[] = [];
const record = (check: string, ok: boolean, detail?: string) => {
  results.push({ check, status: ok ? 'PASS' : 'FAIL', ...(detail ? { detail } : {}) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${check}${detail ? ` (${detail})` : ''}`);
};

type Reply = { status: number; location?: string; body: string; json?: any };
async function send(
  jar: CookieJar,
  url: URL | string,
  init: { method?: string; json?: unknown; headers?: Record<string, string> } = {},
): Promise<Reply> {
  const target = new URL(url);
  const headers: Record<string, string> = { Accept: 'application/json', ...init.headers };
  const cookie = jar.header(target.origin);
  if (cookie) headers.Cookie = cookie;
  if (init.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    if (target.origin === brokerOrigin) {
      headers.Origin = brokerOrigin;
      headers.Referer = brokerOrigin + '/';
      const csrf = jar.get(brokerOrigin, 'authentik_csrf');
      if (csrf) headers['X-authentik-CSRF'] = csrf;
    }
  }
  const response = await fetch(target, {
    method: init.method ?? (init.json === undefined ? 'GET' : 'POST'),
    headers,
    body: init.json === undefined ? undefined : JSON.stringify(init.json),
    redirect: 'manual',
    signal: AbortSignal.timeout(30000),
  });
  jar.store(target.origin, response.headers.getSetCookie());
  const body = await response.text();
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    json = undefined;
  }
  const location = response.headers.get('location') ?? undefined;
  return {
    status: response.status,
    location: location ? new URL(location, target).href : undefined,
    body,
    json,
  };
}

const admin = (path: string, init: { method?: string; json?: unknown } = {}) =>
  send(new CookieJar(), brokerOrigin + '/api/v3' + path, {
    ...init,
    headers: { Authorization: `Bearer ${adminToken}` },
  });

type Persona = {
  username: string;
  email: string;
  name: string;
  password: string;
  otp?: OtpParams;
  lastStep: number;
};
type Challenge = { component: string; [key: string]: any };
type Answer = Record<string, unknown> | undefined;
type FlowEnd =
  | { kind: 'redirect'; to: string; trace: string[] }
  | { kind: 'stopped'; challenge: Challenge; trace: string[] };

/** Runs one broker flow through its executor API until it redirects or the handler stops. */
async function runFlow(
  jar: CookieJar,
  slug: string,
  query: string,
  answer: (challenge: Challenge, seen: number) => Promise<Answer>,
): Promise<FlowEnd> {
  const executor = `${brokerOrigin}/api/v3/flows/executor/${slug}/?query=${encodeURIComponent(query)}`;
  const trace: string[] = [];
  const counts = new Map<string, number>();
  let reply = await send(jar, executor);
  for (let step = 0; step < 30; step++) {
    while (reply.status === 302 && reply.location) reply = await send(jar, reply.location);
    const challenge = reply.json as Challenge | undefined;
    if (!challenge?.component) throw new Error(`Flow ${slug} returned HTTP ${reply.status}.`);
    const seen = (counts.get(challenge.component) ?? 0) + 1;
    counts.set(challenge.component, seen);
    trace.push(challenge.component + (challenge.response_errors ? '!' : ''));
    if (challenge.component === 'xak-flow-redirect')
      return { kind: 'redirect', to: new URL(challenge.to, brokerOrigin).href, trace };
    const body = await answer(challenge, seen);
    if (!body) return { kind: 'stopped', challenge, trace };
    reply = await send(jar, executor, { json: { component: challenge.component, ...body } });
  }
  throw new Error(`Flow ${slug} did not finish in 30 steps.`);
}

/** A fresh TOTP code for a time step the broker has not accepted yet (codes are single use). */
async function nextCode(persona: Persona) {
  const otp = persona.otp!;
  for (;;) {
    const step = Math.floor(Date.now() / 1000 / otp.period);
    if (step > persona.lastStep) {
      persona.lastStep = step;
      return totp(otp.secret, Date.now(), otp);
    }
    await sleep(500);
  }
}

/** Answers sign-in challenges for a persona; optionally sends one wrong TOTP code first. */
function signInAnswers(persona: Persona, options: { wrongCodeFirst?: boolean } = {}) {
  let wrongSent = false;
  const codeAnswer = async () => {
    if (options.wrongCodeFirst && !wrongSent) {
      wrongSent = true;
      const current = Number(totp(persona.otp!.secret, Date.now(), persona.otp));
      return { code: String((current + 500000) % 1000000).padStart(6, '0') };
    }
    // The broker throttles a device after a failed code (django-otp backoff): wait it out.
    if (wrongSent) await sleep(3000);
    return { code: await nextCode(persona) };
  };
  return async (challenge: Challenge, seen: number): Promise<Answer> => {
    switch (challenge.component) {
      case 'ak-stage-identification':
        return seen === 1 ? { uid_field: persona.username } : undefined;
      case 'ak-stage-password':
        return seen === 1 ? { password: persona.password } : undefined;
      case 'ak-stage-authenticator-totp':
        persona.otp ??= parseOtpauth(challenge.config_url);
        return seen <= 2 ? codeAnswer() : undefined;
      case 'ak-stage-authenticator-validate':
        return seen <= 2 && persona.otp ? codeAnswer() : undefined;
      default:
        return undefined;
    }
  };
}

/** Mailed links open a confirmation step first (protects against mail-scanner prefetch). */
const confirmThen =
  (next: (challenge: Challenge, seen: number) => Promise<Answer> = async () => undefined) =>
  async (challenge: Challenge, seen: number): Promise<Answer> =>
    challenge.component === 'ak-stage-consent' && seen === 1
      ? { token: challenge.token }
      : next(challenge, seen);

/**
 * A replayed mailed link must not resume the original flow: it may only be denied or start the
 * flow afresh (identification / invitation), never reach a prompt or email stage again.
 */
const replayCompletes = (end: FlowEnd) =>
  end.trace.some((t) => t.startsWith('ak-stage-prompt') || t.startsWith('ak-stage-email')) ||
  (end.kind === 'stopped' &&
    !['ak-stage-access-denied', 'ak-stage-consent', 'ak-stage-identification'].includes(
      end.challenge.component,
    ));

type Login = {
  reachedCallback: boolean;
  callbackStatus?: number;
  callbackUrl?: string;
  trace: string[];
  stoppedAt?: Challenge;
  sawWrongCodeRejected: boolean;
};
/** eTI /auth/login → broker authorize → flows → eTI /auth/callback. */
async function etiLogin(
  jar: CookieJar,
  persona: Persona,
  options: { wrongCodeFirst?: boolean } = {},
) {
  const trace: string[] = [];
  let url = etiOrigin + '/api/v1/auth/login';
  const answers = signInAnswers(persona, options);
  for (let hop = 0; hop < 20; hop++) {
    const reply = await send(jar, url);
    if (url.startsWith(etiOrigin + '/api/v1/auth/callback'))
      return {
        reachedCallback: true,
        callbackStatus: reply.status,
        callbackUrl: url,
        trace,
        sawWrongCodeRejected: trace.some((t) => t.endsWith('!')),
      } satisfies Login;
    if (reply.status < 300 || reply.status >= 400 || !reply.location)
      throw new Error(`Unexpected HTTP ${reply.status} at ${new URL(url).pathname}`);
    const next = new URL(reply.location);
    const flow = /^\/if\/flow\/([a-z0-9-]+)\/$/.exec(next.pathname);
    if (next.origin === brokerOrigin && flow) {
      const end = await runFlow(jar, flow[1], next.search.slice(1), answers);
      trace.push(`${flow[1]}: ${end.trace.join(' > ')}`);
      if (end.kind === 'stopped')
        return {
          reachedCallback: false,
          trace,
          stoppedAt: end.challenge,
          sawWrongCodeRejected: trace.some((t) => t.includes('!')),
        } satisfies Login;
      url = end.to;
    } else url = next.href;
  }
  throw new Error('Too many redirects during sign-in.');
}

async function mailTo(address: string, after: number) {
  for (let i = 0; i < 40; i++) {
    const search = await send(
      new CookieJar(),
      `${mailpitOrigin}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`,
    );
    const message = (search.json?.messages ?? []).find(
      (m: { Created: string }) => Date.parse(m.Created) >= after - 1000,
    );
    if (message) {
      const full = await send(new CookieJar(), `${mailpitOrigin}/api/v1/message/${message.ID}`);
      return full.json as { Subject: string; Text: string; HTML: string };
    }
    await sleep(500);
  }
  return undefined;
}

async function brokerUser(username: string) {
  const reply = await admin(`/core/users/?username=${encodeURIComponent(username)}`);
  return reply.json?.results?.[0] as { pk: number; is_active: boolean } | undefined;
}

async function startEti(): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], {
    env: {
      ...process.env,
      ...oidcEnv,
      PORT: '4180',
      APP_ORIGIN: 'http://127.0.0.1:5180',
      NODE_ENV: 'test',
      DEV_LOGIN: 'false',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
    windowsHide: true,
  });
  for (let i = 0; i < 120; i++) {
    try {
      const live = await fetch(etiOrigin + '/api/v1/health/live');
      if (live.ok) return child;
    } catch {
      /* not listening yet */
    }
    if (child.exitCode !== null) break;
    await sleep(500);
  }
  child.kill();
  throw new Error('eTI API did not start on port 4180 (is another server using it?).');
}

const suffix = randomBytes(4).toString('hex');
const persona: Persona = {
  username: `proof-staff-${suffix}`,
  email: `proof-staff-${suffix}@eti-identity.invalid`,
  name: `Proof Staff ${suffix}`,
  password: randomBytes(18).toString('base64url'),
  lastStep: 0,
};
const evidence: Record<string, unknown> = {
  startedAt: new Date().toISOString(),
  broker: { issuer: oidcEnv.OIDC_ISSUER, redirectUri: oidcEnv.OIDC_REDIRECT_URI },
  persona: { username: persona.username, email: persona.email },
};
const ownerPool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const database = new Database(loadConfig());
let eti: ChildProcess | undefined;

try {
  // 1. Discovery: issuer, S256 and RS256 as eTI expects.
  const discovery = await send(
    new CookieJar(),
    oidcEnv.OIDC_ISSUER + '.well-known/openid-configuration',
  );
  const meta = discovery.json ?? {};
  evidence.discovery = {
    issuer: meta.issuer,
    code_challenge_methods_supported: meta.code_challenge_methods_supported,
    id_token_signing_alg_values_supported: meta.id_token_signing_alg_values_supported,
  };
  record(
    'broker discovery over trusted local HTTPS: issuer, S256 PKCE, RS256 ID tokens',
    meta.issuer === oidcEnv.OIDC_ISSUER &&
      meta.code_challenge_methods_supported?.includes('S256') &&
      meta.id_token_signing_alg_values_supported?.includes('RS256'),
  );

  eti = await startEti();

  // 2. Enrollment is invitation-only.
  const enrollmentFlow = (await admin('/flows/instances/?slug=eti-enrollment')).json?.results?.[0];
  const uninvited = await runFlow(new CookieJar(), 'eti-enrollment', '', async () => undefined);
  record(
    'enrollment without an invitation is denied',
    uninvited.kind === 'stopped' && uninvited.challenge.component === 'ak-stage-access-denied',
    uninvited.trace.join(' > '),
  );
  const invitation = await admin('/stages/invitation/invitations/', {
    json: {
      name: `eti-proof-${suffix}`,
      flow: enrollmentFlow?.pk,
      single_use: true,
      expires: new Date(Date.now() + 3600_000).toISOString(),
      fixed_data: { email: persona.email },
    },
  });
  const itoken = invitation.json?.pk as string | undefined;
  if (!itoken) throw new Error(`Invitation was not created (HTTP ${invitation.status}).`);

  // 3. Enrol with the invitation; the account stays inactive until the emailed link is opened.
  const mailAfter = Date.now();
  const enrollJar = new CookieJar();
  const enrolled = await runFlow(
    enrollJar,
    'eti-enrollment',
    `itoken=${itoken}`,
    async (c, seen) => {
      if (c.component !== 'ak-stage-prompt' || seen > 2) return undefined;
      const keys = (c.fields as { field_key: string }[]).map((f) => f.field_key);
      const values: Record<string, string> = {
        username: persona.username,
        password: persona.password,
        password_repeat: persona.password,
        name: persona.name,
        email: persona.email,
      };
      return Object.fromEntries(keys.map((k) => [k, values[k] ?? '']));
    },
  );
  const pending = await brokerUser(persona.username);
  record(
    'invited user is created inactive and asked to verify the address',
    enrolled.kind === 'stopped' &&
      enrolled.challenge.component === 'ak-stage-email' &&
      pending?.is_active === false,
    enrolled.trace.join(' > '),
  );
  const confirm = await mailTo(persona.email, mailAfter);
  const confirmLink = confirm && findFlowLink(confirm.Text + '\n' + confirm.HTML);
  record('verification mail reaches the local mail catcher with a broker link', !!confirmLink);
  const preLinkLogin = await etiLogin(new CookieJar(), persona);
  record(
    'sign-in before email verification does not reach eTI',
    !preLinkLogin.reachedCallback,
    preLinkLogin.trace.join(' | '),
  );
  if (confirmLink) {
    const slug = confirmLink.pathname.split('/')[3];
    const verified = await runFlow(
      new CookieJar(),
      slug,
      confirmLink.search.slice(1),
      confirmThen(),
    );
    evidence.verifyTrace = verified.trace;
  }
  const activated = (await brokerUser(persona.username))?.is_active === true;
  const reusedLink =
    confirmLink &&
    (await runFlow(
      new CookieJar(),
      confirmLink.pathname.split('/')[3],
      confirmLink.search.slice(1),
      confirmThen(),
    ));
  record(
    'opening the link activates the account; the used link does not complete again',
    activated && !!reusedLink && !replayCompletes(reusedLink),
    reusedLink
      ? reusedLink.trace.join(' > ') +
          (reusedLink.kind === 'redirect' ? ` to ${reusedLink.to}` : '')
      : undefined,
  );

  // 4. First eTI sign-in: password, forced TOTP enrolment (one wrong code first), then callback.
  const jar1 = new CookieJar();
  const first = await etiLogin(jar1, persona, { wrongCodeFirst: true });
  evidence.firstLogin = first.trace;
  record(
    'first sign-in requires TOTP enrolment and rejects a wrong code',
    first.reachedCallback &&
      first.trace.some((t) => t.includes('ak-stage-authenticator-totp!')) &&
      !!persona.otp,
    first.trace.join(' | '),
  );
  record(
    'eTI callback (code + S256 PKCE + state + nonce + RS256 ID token) creates an eTI session',
    first.callbackStatus === 302 && !!jar1.get(etiOrigin, 'etravel_session'),
    `callback HTTP ${first.callbackStatus}`,
  );
  const session1 = await send(jar1, etiOrigin + '/api/v1/auth/session');
  const me1 = await send(jar1, etiOrigin + '/api/v1/me');
  const linked = (
    await ownerPool.query('SELECT id,issuer,subject FROM users WHERE issuer=$1', [
      oidcEnv.OIDC_ISSUER,
    ])
  ).rows;
  const etiUserId = linked[0]?.id as string | undefined;
  const memberships = etiUserId
    ? (
        await ownerPool.query('SELECT count(*)::int AS n FROM memberships WHERE user_id=$1', [
          etiUserId,
        ])
      ).rows[0].n
    : -1;
  record(
    'broker user lands in eTI with no workspace (no self-provisioned membership)',
    session1.status === 200 &&
      me1.status === 403 &&
      me1.json?.error?.code === 'NO_MEMBERSHIP' &&
      linked.length === 1 &&
      memberships === 0,
    `session ${session1.status}, /me ${me1.status} ${me1.json?.error?.code ?? ''}, memberships ${memberships}`,
  );
  if (first.callbackUrl) {
    const replay = await send(jar1, first.callbackUrl);
    record(
      'replaying the used callback is refused',
      replay.status === 400 && ['OIDC_STATE', 'OIDC_REPLAY'].includes(replay.json?.error?.code),
      `HTTP ${replay.status} ${replay.json?.error?.code ?? ''}`,
    );
  }

  // 5. An authorization request without S256 PKCE is refused by the broker application policy;
  // the same signed-in browser with an S256 challenge gets a code (positive control).
  const pkceJar = new CookieJar();
  const authorize = async (params: Record<string, string>) => {
    const start = new URL(brokerOrigin + '/application/o/authorize/');
    start.search = new URLSearchParams({
      client_id: oidcEnv.OIDC_CLIENT_ID,
      redirect_uri: oidcEnv.OIDC_REDIRECT_URI,
      response_type: 'code',
      scope: 'openid profile',
      state: randomUUID(),
      nonce: randomUUID(),
      ...params,
    }).toString();
    let url = start.href;
    const trace: string[] = [];
    for (let hop = 0; hop < 10; hop++) {
      const reply = await send(pkceJar, url);
      if (!reply.location) {
        trace.push(`HTTP ${reply.status}`);
        return { code: false, trace };
      }
      const next = new URL(reply.location);
      if (next.origin === etiOrigin) return { code: next.searchParams.has('code'), trace };
      const flow = /^\/if\/flow\/([a-z0-9-]+)\/$/.exec(next.pathname);
      if (!flow) {
        url = next.href;
        continue;
      }
      const end = await runFlow(pkceJar, flow[1], next.search.slice(1), signInAnswers(persona));
      trace.push(`${flow[1]}: ${end.trace.join(' > ')}`);
      if (end.kind !== 'redirect') return { code: false, trace };
      url = end.to;
    }
    return { code: false, trace };
  };
  const plain = await authorize({});
  const s256 = await authorize({
    code_challenge: randomBytes(32).toString('base64url'),
    code_challenge_method: 'S256',
  });
  record(
    'authorization without S256 PKCE gets no code; with S256 the same signed-in user does',
    !plain.code && s256.code && plain.trace.some((t) => t.includes('authenticator-validate')),
    `without: ${plain.trace.join(' | ')}; with: ${s256.trace.join(' | ') || 'direct code'}`,
  );

  if (!etiUserId) throw new Error('No eTI user was linked to the broker identity.');
  // 6. An eTI operations admin grants a workspace. The admin console has no route to grant a
  // membership to an existing broker user yet (ADR-033 linking PENDING), so this uses the same
  // SECURITY DEFINER function and audit row as POST /admin/users, under the runtime role.
  await database.tx({ userId: operationsAdmin, tenantId: operationsTenant }, async (db) => {
    await db.query('SELECT operations_invite_member($1,$2)', [etiUserId, 'staff']);
    await db.query(
      'INSERT INTO admin_audit_events(id,tenant_id,actor_id,action,target_user_id) VALUES($1,$2,$3,$4,$5)',
      [randomUUID(), operationsTenant, operationsAdmin, 'member.invited', etiUserId],
    );
  });
  const me1b = await send(jar1, etiOrigin + '/api/v1/me');
  record(
    'after an admin grant the same session opens only the granted workspace',
    me1b.status === 200 &&
      Array.isArray(me1b.json?.memberships) &&
      me1b.json.memberships.length === 1 &&
      me1b.json.memberships[0].id === operationsTenant &&
      me1b.json.memberships[0].role === 'staff',
    `/me ${me1b.status}`,
  );

  // 7. Repeat sign-in (new browser): password + TOTP validation, same eTI user.
  const jar2 = new CookieJar();
  const second = await etiLogin(jar2, persona);
  const me2 = await send(jar2, etiOrigin + '/api/v1/me');
  const after2 = (
    await ownerPool.query('SELECT id FROM users WHERE issuer=$1', [oidcEnv.OIDC_ISSUER])
  ).rows;
  evidence.secondLogin = second.trace;
  record(
    'repeat sign-in asks for a TOTP code and maps to the same eTI user UUID',
    second.reachedCallback &&
      second.trace.some((t) => t.includes('ak-stage-authenticator-validate')) &&
      !second.trace.some((t) => t.includes('ak-stage-authenticator-totp')) &&
      after2.length === 1 &&
      after2[0].id === etiUserId &&
      me2.status === 200,
    second.trace.join(' | '),
  );
  const noCode = await etiLogin(new CookieJar(), { ...persona, otp: undefined, lastStep: 0 }, {});
  // With otp undefined the answer function cannot produce a code and stops at the MFA stage.
  record(
    'a correct password without a TOTP code does not reach eTI',
    !noCode.reachedCallback && noCode.stoppedAt?.component === 'ak-stage-authenticator-validate',
    noCode.trace.join(' | '),
  );

  // 8. Recovery: same public answer for unknown addresses; disabled stays disabled.
  const unknown = await runFlow(new CookieJar(), 'eti-recovery', '', async (c, seen) =>
    c.component === 'ak-stage-identification' && seen === 1
      ? { uid_field: `nobody-${suffix}@eti-identity.invalid` }
      : undefined,
  );
  const unknownMail = await mailTo(`nobody-${suffix}@eti-identity.invalid`, Date.now() - 60000);
  record(
    'recovery gives an unknown address the same public response and sends no mail',
    unknown.kind === 'stopped' && unknown.challenge.component === 'ak-stage-email' && !unknownMail,
    unknown.trace.join(' > '),
  );
  const user = await brokerUser(persona.username);
  await admin(`/core/users/${user!.pk}/`, { method: 'PATCH', json: { is_active: false } });
  const disabledLogin = await etiLogin(new CookieJar(), persona);
  const disabledRecoveryAfter = Date.now();
  await runFlow(new CookieJar(), 'eti-recovery', '', async (c, seen) =>
    c.component === 'ak-stage-identification' && seen === 1
      ? { uid_field: persona.email }
      : undefined,
  );
  const disabledMail = await mailTo(persona.email, disabledRecoveryAfter);
  const disabledLink = disabledMail && findFlowLink(disabledMail.Text + '\n' + disabledMail.HTML);
  const disabledReset =
    disabledLink &&
    (await runFlow(
      new CookieJar(),
      disabledLink.pathname.split('/')[3],
      disabledLink.search.slice(1),
      confirmThen(async (c, seen) =>
        c.component === 'ak-stage-prompt' && seen === 1
          ? { password: persona.password + 'x', password_repeat: persona.password + 'x' }
          : undefined,
      ),
    ));
  evidence.disabledRecoveryTrace = disabledReset ? disabledReset.trace : 'no mail';
  record(
    'a disabled broker account cannot sign in to eTI and recovery does not re-enable it',
    !disabledLogin.reachedCallback && (await brokerUser(persona.username))?.is_active === false,
    `recovery for the disabled account: ${disabledReset ? disabledReset.trace.join(' > ') : 'no mail'}`,
  );
  await admin(`/core/users/${user!.pk}/`, { method: 'PATCH', json: { is_active: true } });
  if (disabledReset && disabledReset.kind === 'redirect') persona.password += 'x';

  const recoveryAfter = Date.now();
  const recovery = await runFlow(new CookieJar(), 'eti-recovery', '', async (c, seen) =>
    c.component === 'ak-stage-identification' && seen === 1
      ? { uid_field: persona.email }
      : undefined,
  );
  const resetMail = await mailTo(persona.email, recoveryAfter);
  const resetLink = resetMail && findFlowLink(resetMail.Text + '\n' + resetMail.HTML);
  const newPassword = randomBytes(18).toString('base64url');
  const reset =
    resetLink &&
    (await runFlow(
      new CookieJar(),
      resetLink.pathname.split('/')[3],
      resetLink.search.slice(1),
      confirmThen(async (c, seen) =>
        c.component === 'ak-stage-prompt' && seen === 1
          ? { password: newPassword, password_repeat: newPassword }
          : undefined,
      ),
    ));
  const resetReplay =
    resetLink &&
    (await runFlow(
      new CookieJar(),
      resetLink.pathname.split('/')[3],
      resetLink.search.slice(1),
      confirmThen(async (c, seen) =>
        c.component === 'ak-stage-prompt' && seen === 1
          ? { password: newPassword + 'y', password_repeat: newPassword + 'y' }
          : undefined,
      ),
    ));
  record(
    'a used recovery link cannot set the password again',
    !!resetReplay && !replayCompletes(resetReplay),
    resetReplay ? resetReplay.trace.join(' > ') : 'no link',
  );
  const oldPassword = persona.password;
  persona.password = newPassword;
  const jar3 = new CookieJar();
  const third = await etiLogin(jar3, persona);
  const oldPasswordLogin = await etiLogin(new CookieJar(), { ...persona, password: oldPassword });
  const after3 = (
    await ownerPool.query('SELECT id FROM users WHERE issuer=$1', [oidcEnv.OIDC_ISSUER])
  ).rows;
  evidence.recoveryTrace = [recovery.trace, reset ? reset.trace : 'no link'];
  record(
    'mailed recovery resets the password without signing in; next eTI sign-in still needs TOTP',
    !!reset &&
      reset.kind === 'redirect' &&
      third.reachedCallback &&
      third.trace.some((t) => t.includes('ak-stage-authenticator-validate')) &&
      !oldPasswordLogin.reachedCallback &&
      after3.length === 1 &&
      after3[0].id === etiUserId,
    third.trace.join(' | '),
  );

  // 9. eTI revocation applies to a live broker-backed session.
  await database.tx({ userId: operationsAdmin, tenantId: operationsTenant }, async (db) => {
    await db.query('SELECT operations_set_member($1,$2,$3)', [etiUserId, 'staff', false]);
  });
  const me3 = await send(jar3, etiOrigin + '/api/v1/me');
  record(
    'revoking the eTI membership removes workspace access from the live session',
    me3.status === 403 && me3.json?.error?.code === 'NO_MEMBERSHIP',
    `/me ${me3.status}`,
  );
} catch (error) {
  record('proof completed without an unexpected error', false, (error as Error).message);
} finally {
  eti?.kill();
  await ownerPool.end();
  await database.onModuleDestroy();
  evidence.finishedAt = new Date().toISOString();
  evidence.results = results;
  mkdirSync('.local/identity-proof', { recursive: true });
  const file = `.local/identity-proof/evidence-${evidence.startedAt!.toString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(file, JSON.stringify(evidence, null, 2) + '\n');
  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log(
    `\n${failed ? 'FAIL' : 'PASS'}: ${results.length - failed}/${results.length} identity checks. Evidence: ${file}`,
  );
  process.exitCode = failed ? 1 : 0;
}
