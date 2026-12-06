/**
 * End-to-end proof of the LOCAL traveller social sign-in broker (ADR-053). Run with the
 * traveller profile up (infra/identity/compose.yaml --profile traveller) as
 * `npm run identity:proof:traveller`. Headless: it drives the broker's flow executor API and the
 * mock providers (scripts/mock-social-provider.ts) like a browser, and a test relying party built
 * on openid-client (the library eTI uses) redeems each code with the eti-traveller client: state,
 * nonce, S256 PKCE and an RS256 ID-token signature check. No eTI database or route is involved;
 * eTI's traveller routes are ADR-054. Synthetic identities only; evidence goes to
 * .local/identity-proof/.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as oidc from 'openid-client';
import {
  CookieJar,
  brokerCaPath,
  etiTravellerEnv,
  mockSocialOrigin,
  readTravellerEnv,
  travellerIssuer,
  travellerOrigin,
  travellerProviders,
  travellerRedirectUri,
  type TravellerProvider,
} from './identity-broker.js';

if (process.env.NODE_ENV === 'production') throw new Error('The identity proof is local only.');
if (!existsSync(brokerCaPath))
  throw new Error('Broker CA not found: start infra/identity/compose.yaml first.');
// Trust Caddy's local CA in this process only: re-run once with NODE_EXTRA_CA_CERTS set.
if (process.env.NODE_EXTRA_CA_CERTS !== brokerCaPath) {
  const child = spawnSync(
    process.execPath,
    [...process.execArgv, fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: 'inherit', env: { ...process.env, NODE_EXTRA_CA_CERTS: brokerCaPath } },
  );
  process.exit(child.status ?? 1);
}

const env = readTravellerEnv();
const rp = etiTravellerEnv(env);
const adminToken = env.TRAVELLER_AUTHENTIK_BOOTSTRAP_TOKEN;
const postLogoutRedirectUri = 'http://127.0.0.1:5180/';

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
    if (target.origin === travellerOrigin) {
      headers.Origin = travellerOrigin;
      headers.Referer = travellerOrigin + '/';
      const csrf = jar.get(travellerOrigin, 'authentik_csrf');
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

const admin = async (path: string) =>
  (
    await send(new CookieJar(), travellerOrigin + '/api/v3' + path, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json;

type Challenge = { component: string; [key: string]: any };
type FlowEnd =
  | { kind: 'redirect'; to: string; trace: string[] }
  | { kind: 'stopped'; challenge: Challenge; trace: string[] };

/** Runs a broker flow through its executor API; stops at the first challenge needing input. */
async function runFlow(jar: CookieJar, slug: string, query: string): Promise<FlowEnd> {
  const executor = `${travellerOrigin}/api/v3/flows/executor/${slug}/?query=${encodeURIComponent(query)}`;
  const trace: string[] = [];
  let reply = await send(jar, executor);
  while (reply.status === 302 && reply.location) reply = await send(jar, reply.location);
  const challenge = reply.json as Challenge | undefined;
  if (!challenge?.component) throw new Error(`Flow ${slug} returned HTTP ${reply.status}.`);
  trace.push(`${slug}: ${challenge.component}`);
  if (challenge.component === 'xak-flow-redirect')
    return { kind: 'redirect', to: new URL(challenge.to, travellerOrigin).href, trace };
  return { kind: 'stopped', challenge, trace };
}

let config: oidc.Configuration;
type SignIn = {
  ok: boolean;
  trace: string[];
  claims?: oidc.IDToken;
  idToken?: string;
  chooser?: Challenge;
  stoppedAt?: string;
};

/**
 * One traveller sign-in in a browser represented by `jar`: test RP → broker authorize →
 * (hint redirect or chooser) → mock provider → broker source flow → code → RP token exchange.
 */
async function signIn(
  jar: CookieJar,
  options: {
    hint?: string;
    identity?: string;
    /** Click this source on the chooser (no hint). */
    click?: TravellerProvider;
    params?: Record<string, string>;
    omitPkce?: boolean;
  },
): Promise<SignIn> {
  const verifier = oidc.randomPKCECodeVerifier();
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  const params: Record<string, string> = {
    redirect_uri: travellerRedirectUri,
    scope: 'openid profile email',
    state,
    nonce,
    ...(options.omitPkce
      ? {}
      : {
          code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
          code_challenge_method: 'S256',
        }),
    ...(options.hint ? { idp_hint: options.hint } : {}),
    ...options.params,
  };
  const trace: string[] = [];
  let url = oidc.buildAuthorizationUrl(config, params).href;
  for (let hop = 0; hop < 25; hop++) {
    if (url.startsWith(travellerRedirectUri + '?')) {
      const callback = new URL(url);
      trace.push(`callback: ${callback.searchParams.has('code') ? 'code' : callback.search}`);
      if (!callback.searchParams.has('code')) return { ok: false, trace };
      const tokens = await oidc.authorizationCodeGrant(config, callback, {
        pkceCodeVerifier: verifier,
        expectedState: state,
        expectedNonce: nonce,
      });
      return { ok: true, trace, claims: tokens.claims(), idToken: tokens.id_token };
    }
    const target = new URL(url);
    const reply = await send(jar, target);
    if (target.origin === mockSocialOrigin && reply.status === 200 && reply.json?.tx) {
      trace.push(`mock ${reply.json.provider}: ${options.identity}`);
      url = `${mockSocialOrigin}/${reply.json.provider}/consent?tx=${reply.json.tx}&identity=${options.identity}`;
      continue;
    }
    if (reply.status < 300 || reply.status >= 400 || !reply.location) {
      trace.push(`HTTP ${reply.status} at ${target.origin}${target.pathname}`);
      return { ok: false, trace, stoppedAt: `HTTP ${reply.status}` };
    }
    const next = new URL(reply.location);
    const flow = /^\/if\/flow\/([a-z0-9-]+)\/$/.exec(next.pathname);
    if (next.origin === travellerOrigin && flow) {
      const end = await runFlow(jar, flow[1], next.search.slice(1));
      trace.push(...end.trace);
      if (end.kind === 'redirect') {
        url = end.to;
        continue;
      }
      if (end.challenge.component === 'ak-stage-identification' && options.click) {
        const button = (end.challenge.sources ?? []).find(
          (s: { name: string; challenge: { to: string } }) =>
            s.challenge?.to?.includes(`/source/oauth/login/${options.click}/`),
        );
        if (!button) return { ok: false, trace, chooser: end.challenge };
        url = new URL(button.challenge.to, travellerOrigin).href;
        continue;
      }
      return { ok: false, trace, chooser: end.challenge, stoppedAt: end.challenge.component };
    }
    url = next.href;
  }
  throw new Error('Too many redirects during sign-in.');
}

const evidence: Record<string, unknown> = {
  startedAt: new Date().toISOString(),
  broker: { issuer: rp.TRAVELLER_OIDC_ISSUER, clientId: rp.TRAVELLER_OIDC_CLIENT_ID },
  redirectUri: travellerRedirectUri,
};
const claimSummary = (s: SignIn) =>
  s.claims && {
    sub: s.claims.sub,
    idp: s.claims.idp,
    email: s.claims.email,
    email_verified: s.claims.email_verified,
    name: s.claims.name,
  };

try {
  // 1. Discovery: the issuer eTI will configure, S256 and RS256, and RP-initiated logout.
  config = await oidc.discovery(
    new URL(rp.TRAVELLER_OIDC_ISSUER),
    rp.TRAVELLER_OIDC_CLIENT_ID,
    rp.TRAVELLER_OIDC_CLIENT_SECRET,
    undefined,
    { execute: [oidc.enableNonRepudiationChecks] },
  );
  const meta = config.serverMetadata();
  evidence.discovery = {
    issuer: meta.issuer,
    code_challenge_methods_supported: meta.code_challenge_methods_supported,
    id_token_signing_alg_values_supported: meta.id_token_signing_alg_values_supported,
    end_session_endpoint: meta.end_session_endpoint,
  };
  record(
    'traveller broker discovery over trusted local HTTPS: issuer, S256 PKCE, RS256, end session',
    meta.issuer === travellerIssuer &&
      !!meta.code_challenge_methods_supported?.includes('S256') &&
      !!meta.id_token_signing_alg_values_supported?.includes('RS256') &&
      !!meta.end_session_endpoint,
  );

  // 2. Configuration: five sources, identifier matching, no password stage on the traveller path.
  const sources = (await admin('/sources/oauth/?ordering=slug&page_size=50'))?.results ?? [];
  const sourceView = sources.map(
    (s: { slug: string; provider_type: string; user_matching_mode: string }) =>
      `${s.slug}:${s.provider_type}:${s.user_matching_mode}`,
  );
  evidence.sources = sourceView;
  record(
    'sources google, microsoft, facebook, line, wechat exist and match users by identifier only',
    [...travellerProviders].sort().join() === sources.map((s: { slug: string }) => s.slug).join() &&
      sources.every((s: { user_matching_mode: string }) => s.user_matching_mode === 'identifier'),
    sourceView.join(', '),
  );
  const flowStages: Record<string, string[]> = {};
  for (const slug of [
    'eti-traveller-authentication',
    'eti-traveller-source-enrollment',
    'eti-traveller-source-authentication',
  ]) {
    const flow = (await admin(`/flows/instances/${slug}/`)) as { pk: string } | undefined;
    const bindings = flow
      ? ((await admin(`/flows/bindings/?target=${flow.pk}&ordering=order&page_size=50`))?.results ??
        [])
      : [];
    flowStages[slug] = bindings.map(
      (b: { stage_obj: { component: string; name: string } }) =>
        `${b.stage_obj.name} (${b.stage_obj.component})`,
    );
  }
  const passwordStages = ((await admin('/stages/password/?page_size=100'))?.results ?? []).map(
    (s: { name: string }) => s.name,
  );
  const chooserStage = (await admin('/stages/identification/?name=eti-traveller-chooser'))
    ?.results?.[0];
  evidence.flowStages = flowStages;
  evidence.passwordStagesInBroker = passwordStages;
  const allStages = Object.values(flowStages).flat();
  record(
    'the traveller flows bind no password, TOTP, prompt or email stage; the chooser has no fields',
    Object.values(flowStages).every((s) => s.length > 0) &&
      !allStages.some((s) =>
        /password|authenticator|prompt|stage-email|invitation/.test(s.toLowerCase()),
      ) &&
      !!chooserStage &&
      chooserStage.user_fields.length === 0 &&
      !chooserStage.password_stage &&
      !passwordStages.some((name: string) => name.startsWith('eti-traveller')),
    Object.entries(flowStages)
      .map(([k, v]) => `${k}: ${v.join(' > ')}`)
      .join('; '),
  );

  // 3. Without a hint the traveller sees exactly the five sources, no username or password field.
  const chooser = await signIn(new CookieJar(), {});
  const buttons = (chooser.chooser?.sources ?? []).map((s: { name: string }) => s.name);
  evidence.chooser = { trace: chooser.trace, buttons };
  record(
    'without idp_hint the broker shows only the five social buttons and no credential field',
    chooser.chooser?.component === 'ak-stage-identification' &&
      chooser.chooser.user_fields?.length === 0 &&
      !chooser.chooser.password_fields &&
      [...buttons].sort().join() === 'Facebook,Google,LINE,Microsoft,WeChat',
    `${chooser.trace.join(' | ')}; buttons ${buttons.join(', ')}`,
  );
  const clicked = await signIn(new CookieJar(), { click: 'line', identity: 'line-noemail' });
  record(
    'choosing a source on the chooser signs in through it (LINE button)',
    clicked.ok && clicked.claims?.idp === 'line',
    clicked.trace.join(' | '),
  );

  // 4. Each provider through idp_hint: straight to the provider, an ID token for eti-traveller.
  const first: Record<string, SignIn> = {};
  const firstIdentity: Record<TravellerProvider, string> = {
    google: 'google-alice',
    microsoft: 'microsoft-bob',
    facebook: 'facebook-dana',
    line: 'line-emi',
    wechat: 'wechat-fei',
  };
  for (const provider of travellerProviders) {
    const result = await signIn(new CookieJar(), {
      hint: provider,
      identity: firstIdentity[provider],
    });
    first[provider] = result;
    const direct =
      result.trace[0] === 'eti-traveller-authentication: xak-flow-redirect' &&
      result.trace[1]?.startsWith(`mock ${provider}:`);
    record(
      `idp_hint=${provider} skips the chooser and returns a verified ID token (S256, RS256)`,
      result.ok &&
        direct &&
        result.claims?.iss === travellerIssuer &&
        result.claims?.aud === rp.TRAVELLER_OIDC_CLIENT_ID &&
        result.claims?.idp === provider &&
        typeof result.claims?.sub === 'string',
      result.trace.join(' | '),
    );
  }
  evidence.firstSignIns = Object.fromEntries(
    Object.entries(first).map(([k, v]) => [k, { trace: v.trace, claims: claimSummary(v) }]),
  );

  // 5. Repeat sign-in (new browser) maps to the same subject for every provider.
  const repeats: string[] = [];
  let sameSubjects = true;
  for (const provider of travellerProviders) {
    const again = await signIn(new CookieJar(), {
      hint: provider,
      identity: firstIdentity[provider],
    });
    const same = again.ok && again.claims?.sub === first[provider].claims?.sub;
    sameSubjects &&= same;
    repeats.push(`${provider} ${same ? 'same' : 'DIFFERENT'} (${again.trace.at(-2) ?? ''})`);
  }
  const subjects = new Set(travellerProviders.map((p) => first[p].claims?.sub));
  record(
    'repeat sign-in returns the same subject for each provider; providers give distinct subjects',
    sameSubjects && subjects.size === travellerProviders.length,
    repeats.join(', '),
  );

  // 6. One address on three providers: three broker users, three subjects, nothing linked.
  const shared = await Promise.all(
    (['google', 'microsoft', 'facebook'] as const).map((provider) =>
      signIn(new CookieJar(), { hint: provider, identity: `${provider}-shared` }),
    ),
  );
  const sharedSubs = new Set(shared.map((s) => s.claims?.sub));
  const sharedUsers =
    (await admin('/core/users/?email=shared%40traveller.invalid&page_size=50'))?.results ?? [];
  evidence.sameEmail = {
    claims: shared.map(claimSummary),
    brokerUsers: sharedUsers.map((u: { username: string }) => u.username),
  };
  record(
    'the same email on Google, Microsoft and Facebook gives three different subjects and users',
    shared.every((s) => s.ok && s.claims?.email === 'shared@traveller.invalid') &&
      sharedSubs.size === 3 &&
      sharedUsers.length === 3,
    shared.map((s) => `${s.claims?.idp}:${String(s.claims?.sub).slice(0, 12)}…`).join(', '),
  );
  record(
    'email_verified is true only where the provider asserted it (Google), never by default',
    shared[0].claims?.email_verified === true &&
      shared[1].claims?.email_verified === false &&
      shared[2].claims?.email_verified === false,
    shared.map((s) => `${s.claims?.idp}=${s.claims?.email_verified}`).join(', '),
  );

  // 7. Identities without an email address.
  const lin = await signIn(new CookieJar(), { hint: 'wechat', identity: 'wechat-openid-only' });
  const linAgain = await signIn(new CookieJar(), {
    hint: 'wechat',
    identity: 'wechat-openid-only',
  });
  evidence.noEmail = {
    wechatUnionid: claimSummary(first.wechat),
    wechatOpenidOnly: claimSummary(lin),
    facebook: claimSummary(first.facebook),
  };
  record(
    'WeChat identities (unionid, or openid only) sign in with no email claim and a stable subject',
    first.wechat.ok &&
      lin.ok &&
      first.wechat.claims?.email === undefined &&
      lin.claims?.email === undefined &&
      lin.claims?.sub === linAgain.claims?.sub &&
      lin.claims?.sub !== first.wechat.claims?.sub,
    `fei ${String(first.wechat.claims?.sub).slice(0, 12)}…, lin ${String(lin.claims?.sub).slice(0, 12)}…`,
  );
  record(
    'Facebook without the email permission (no ID token upstream) signs in with no email claim',
    first.facebook.ok && first.facebook.claims?.email === undefined,
  );

  const ken = await signIn(new CookieJar(), { hint: 'line', identity: 'line-noemail' });
  evidence.line = { emi: claimSummary(first.line), ken: claimSummary(ken) };
  record(
    'LINE signs in with and without email permission; its ID-token-only email is not passed on',
    first.line.ok &&
      ken.ok &&
      first.line.claims?.sub !== ken.claims?.sub &&
      first.line.claims?.email === undefined &&
      ken.claims?.email === undefined,
    'the generic source reads LINE /userinfo, which has no email',
  );

  // 8. Non-S256 requests are refused before any provider redirect.
  const plain = await signIn(new CookieJar(), {
    hint: 'google',
    identity: 'google-alice',
    params: { code_challenge: 'x'.repeat(43), code_challenge_method: 'plain' },
    omitPkce: true,
  });
  const none = await signIn(new CookieJar(), {
    hint: 'google',
    identity: 'google-alice',
    omitPkce: true,
  });
  record(
    'authorization with plain PKCE or without PKCE gets no code and never reaches a provider',
    !plain.ok && !none.ok && ![...plain.trace, ...none.trace].some((t) => t.startsWith('mock ')),
    `plain: ${plain.trace.join(' | ')}; none: ${none.trace.join(' | ')}`,
  );

  // 9. Shared device: a live broker session answers for its own user, so eTI must compare the
  // idp claim; ending the broker session (RP-initiated logout) restores the provider choice.
  const device = new CookieJar();
  const alice = await signIn(device, { hint: 'google', identity: 'google-alice' });
  const silent = await signIn(device, { hint: 'facebook', identity: 'facebook-dana' });
  const plainInSession = await signIn(device, {
    hint: 'google',
    params: { code_challenge: 'x'.repeat(43), code_challenge_method: 'plain' },
    omitPkce: true,
  });
  evidence.sharedDevice = {
    alice: claimSummary(alice),
    silent: { trace: silent.trace, claims: claimSummary(silent) },
    plainInSession: plainInSession.trace,
  };
  record(
    'a live broker session answers idp_hint=facebook with its own user (idp=google), no provider',
    alice.ok &&
      silent.ok &&
      silent.claims?.sub === alice.claims?.sub &&
      silent.claims?.idp === 'google' &&
      !silent.trace.some((t) => t.startsWith('mock ')),
    `${silent.trace.join(' | ')}; eTI must refuse idp ${silent.claims?.idp} for a facebook request`,
  );
  record(
    'within a live broker session a request without S256 still gets no code',
    !plainInSession.ok,
    plainInSession.trace.join(' | '),
  );
  const endSession = new URL(config.serverMetadata().end_session_endpoint!);
  endSession.search = new URLSearchParams({
    id_token_hint: alice.idToken ?? '',
    post_logout_redirect_uri: postLogoutRedirectUri,
    state: randomBytes(8).toString('hex'),
  }).toString();
  let logoutUrl = endSession.href;
  const logoutTrace: string[] = [];
  let loggedOutTo: string | undefined;
  for (let hop = 0; hop < 10 && !loggedOutTo; hop++) {
    if (logoutUrl.startsWith(postLogoutRedirectUri)) {
      loggedOutTo = logoutUrl;
      break;
    }
    const reply = await send(device, logoutUrl);
    if (!reply.location) {
      logoutTrace.push(`HTTP ${reply.status}: ${reply.body.replace(/\s+/g, ' ').slice(0, 300)}`);
      break;
    }
    const next = new URL(reply.location);
    const flow = /^\/if\/flow\/([a-z0-9-]+)\/$/.exec(next.pathname);
    if (next.origin === travellerOrigin && flow) {
      const end = await runFlow(device, flow[1], next.search.slice(1));
      logoutTrace.push(...end.trace);
      if (end.kind !== 'redirect') break;
      logoutUrl = end.to;
    } else if (next.href.startsWith(postLogoutRedirectUri)) loggedOutTo = next.href;
    else logoutUrl = next.href;
  }
  const afterLogout = await signIn(device, { hint: 'facebook', identity: 'facebook-dana' });
  evidence.endSession = { trace: logoutTrace, to: loggedOutTo, after: afterLogout.trace };
  record(
    'RP-initiated logout ends the broker session; the next sign-in goes to the chosen provider',
    !!loggedOutTo &&
      afterLogout.ok &&
      afterLogout.claims?.idp === 'facebook' &&
      afterLogout.claims?.sub === first.facebook.claims?.sub,
    `${logoutTrace.join(' | ')} -> ${loggedOutTo}; then ${afterLogout.trace.join(' | ')}`,
  );
} catch (error) {
  record('proof completed without an unexpected error', false, (error as Error).message);
} finally {
  evidence.finishedAt = new Date().toISOString();
  evidence.results = results;
  mkdirSync('.local/identity-proof', { recursive: true });
  const file = `.local/identity-proof/traveller-evidence-${String(evidence.startedAt).replace(/[:.]/g, '-')}.json`;
  writeFileSync(file, JSON.stringify(evidence, null, 2) + '\n');
  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log(
    `\n${failed ? 'FAIL' : 'PASS'}: ${results.length - failed}/${results.length} traveller broker checks. Evidence: ${file}`,
  );
  process.exitCode = failed ? 1 : 0;
}
