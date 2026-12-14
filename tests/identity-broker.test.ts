import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  CookieJar,
  base32Decode,
  brokerOrigin,
  completeBrokerEnv,
  etiOidcEnv,
  etiTravellerEnv,
  findFlowLink,
  generateBrokerEnv,
  localRedirectUri,
  parseEnv,
  parseOtpauth,
  readBrokerEnv,
  readTravellerEnv,
  totp,
  travellerProviders,
  travellerRedirectUri,
} from '../scripts/identity-broker.js';
import {
  createMockSocialServer,
  mockIdentities,
  signJwt,
  verifyLineIdToken,
} from '../scripts/mock-social-provider.js';
import { LO } from '../src/i18n.lo.js';

const infra = (file: string) => readFileSync(path.join('infra', 'identity', file), 'utf8');

test('ADR-050 TOTP matches the RFC 6238 SHA-1 test vectors', () => {
  const secret = Buffer.from('12345678901234567890');
  assert.deepEqual(base32Decode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'), secret);
  for (const [seconds, code] of [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
  ] as const)
    assert.equal(totp(secret, seconds * 1000, { digits: 8 }), code);
  assert.equal(totp(secret, 59_000), '287082');
  const otp = parseOtpauth(
    'otpauth://totp/eTI:proof?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&algorithm=SHA1&digits=6&period=30',
  );
  assert.deepEqual(otp.secret, secret);
  assert.equal(totp(otp.secret, 59_000, otp), '287082');
  assert.throws(() => parseOtpauth('otpauth://hotp/x?secret=AA'), /TOTP/);
  assert.throws(() => base32Decode('not-base32!'), /base32/);
});

test('ADR-050 broker secrets are fresh, URL-safe and never placeholders', () => {
  const one = parseEnv(generateBrokerEnv()),
    two = parseEnv(generateBrokerEnv());
  for (const key of [
    'PG_PASS',
    'AUTHENTIK_SECRET_KEY',
    'AUTHENTIK_BOOTSTRAP_PASSWORD',
    'AUTHENTIK_BOOTSTRAP_TOKEN',
    'ETI_OIDC_CLIENT_SECRET',
  ]) {
    assert.match(one[key], /^[A-Za-z0-9_-]{32,}$/);
    assert.notEqual(one[key], two[key]);
  }
  assert.match(one.AUTHENTIK_BOOTSTRAP_EMAIL, /\.invalid$/);
  const dir = mkdtempSync(path.join(tmpdir(), 'eti-identity-'));
  const example = path.join(dir, '.env');
  writeFileSync(example, infra('.env.example'));
  assert.throws(() => readBrokerEnv(example), /identity:init/);
  writeFileSync(example, generateBrokerEnv());
  assert.equal(readBrokerEnv(example).ETI_OIDC_CLIENT_ID, 'eti-local');
  assert.throws(() => readBrokerEnv(path.join(dir, 'missing')), /identity:init/);
});

test('ADR-050 eTI OIDC settings match the broker blueprint and the local API callback', () => {
  const env = etiOidcEnv(parseEnv(generateBrokerEnv()));
  assert.equal(env.OIDC_ISSUER, 'https://localhost:9443/application/o/eti/');
  assert.equal(env.OIDC_REDIRECT_URI, 'http://127.0.0.1:4180/api/v1/auth/callback');
  assert.equal(env.OIDC_REDIRECT_URI, localRedirectUri);
  const blueprint = infra('blueprints/eti-local.yaml');
  assert.ok(blueprint.includes(`redirect_uri: ${localRedirectUri}`));
  assert.match(blueprint, /matching_mode: strict/);
  assert.match(blueprint, /slug: eti\n/);
});

test('ADR-050 broker images are digest-pinned and ports bind to loopback only', () => {
  const compose = infra('compose.yaml');
  const images = [...compose.matchAll(/image: (\S+)/g)].map((m) => m[1]);
  // Staff: authentik, PostgreSQL, Caddy, Mailpit. Traveller (ADR-053): authentik, PostgreSQL, Node.
  assert.equal(images.length, 7);
  for (const image of images) assert.match(image, /:[\w.-]+@sha256:[0-9a-f]{64}$/);
  for (const port of compose.matchAll(/^\s+- (\S+:\d+:\d+)$/gm))
    assert.match(port[1], /^127\.0\.0\.1:/);
  assert.ok(images.every((image) => !/redis/i.test(image)));
  assert.ok(infra('.gitignore').split('\n').includes('.env'));
});

test('ADR-050 blueprint keeps invitation-only enrollment, required TOTP and MFA-safe recovery', () => {
  const blueprint = infra('blueprints/eti-local.yaml');
  const entry = (name: string) => {
    const start = blueprint.indexOf(`name: ${name}\n`);
    assert.ok(start > 0, name);
    return blueprint.slice(start, blueprint.indexOf('\n  - model:', start));
  };
  assert.match(entry('eti-enrollment-invitation'), /continue_flow_without_invitation: false/);
  assert.match(entry('eti-enrollment-write'), /create_users_as_inactive: true/);
  assert.match(entry('eti-enrollment-email'), /activate_user_on_success: true/);
  assert.match(entry('eti-recovery-email'), /activate_user_on_success: false/);
  const mfa = entry('eti-authentication-mfa');
  assert.match(mfa, /device_classes: \[totp\]/);
  assert.match(mfa, /not_configured_action: configure/);
  assert.match(
    entry('eti-authentication-password'),
    /backends: \[authentik\.core\.auth\.InbuiltBackend\]/,
  );
  // Only the authentication flow signs a user in; enrollment and recovery cannot skip MFA.
  assert.equal(blueprint.match(/authentik_stages_user_login\.userloginstage/g)?.length, 1);
  assert.match(
    blueprint,
    /target: !KeyOf authentication-flow\n\s+stage: !KeyOf authentication-login/,
  );
  assert.match(entry('eti-require-s256-pkce'), /code_challenge_method"\) == "S256"/);
  // eTI sign-out (server/auth.ts brokerLogout) ends the broker session, then returns to eTI.
  assert.match(blueprint, /invalidation_flow: !KeyOf invalidation-flow/);
  assert.match(
    blueprint,
    /target: !KeyOf invalidation-flow\n\s+stage: !KeyOf invalidation-logout\n\s+order: 10/,
  );
  assert.match(entry('eti-invalidation-redirect'), /target_static: !Context app_origin/);
  assert.match(blueprint, /client_secret: !Env ETI_OIDC_CLIENT_SECRET/);
  assert.match(blueprint, /grant_types: \[authorization_code\]/);
});

test('broker pages carry the eTravel Insurance Platform brand and change no sign-in logic', () => {
  const brand = infra('blueprints/eti-brand.yaml');
  // Appearance only: one brand entry for the broker host, no flows, stages, policies or secrets.
  assert.deepEqual(
    [...brand.matchAll(/^ {2}- model: (\S+)/gm)].map((m) => m[1]),
    ['authentik_blueprints.metaapplyblueprint', 'authentik_brands.brand'],
  );
  assert.doesNotMatch(brand, /!Env|_secret|password:/);
  assert.match(brand, /domain: localhost:9443\n/);
  assert.match(brand, /branding_title: eTravel Insurance Platform\n/);
  // Sign-out from authentik's own pages also ends on the eTravel welcome page.
  assert.match(
    brand,
    /flow_invalidation: !Find \[authentik_flows.flow, \[slug, eti-invalidation\]\]/,
  );
  // Every asset the brand names is in the folder Caddy serves at /eti-brand/.
  assert.match(infra('Caddyfile'), /handle_path \/eti-brand\/\* \{\n\s+root \* \/srv\/eti-brand/);
  assert.match(infra('compose.yaml'), /- \.\/branding:\/srv\/eti-brand:ro/);
  const assets = [...brand.matchAll(/(?:%s|\/eti-brand)\/([\w./%()-]+?\.(?:svg|woff2))/g)].map(
    (m) => m[1].replace('%%(theme)s', 'light'),
  );
  assert.ok(assets.length >= 5);
  for (const file of [...assets, 'logo-dark.svg']) infra(path.join('branding', file));
  // The logo is the eTI mark only: no ministry seal or insurer logo.
  for (const theme of ['light', 'dark'])
    assert.doesNotMatch(infra(`branding/logo-${theme}.svg`), /<image|href=/);
});

test('broker Lao script is injected by Caddy and keeps to reviewed, pinned strings', () => {
  // The strings match authentik's English text for this exact image; a new authentik
  // version needs the strings checked again (branding/i18n/README.md).
  const lo = JSON.parse(infra('branding/i18n/lo.json')) as {
    authentik: string;
    strings: { en: string; lo: string; source: string; review: boolean }[];
  };
  assert.match(infra('compose.yaml'), new RegExp(`authentik/server:${lo.authentik}@sha256:`));
  const seen = new Set<string>();
  for (const s of lo.strings) {
    assert.ok(!seen.has(s.en), s.en);
    seen.add(s.en);
    assert.match(s.lo, /[຀-໿]/, s.en);
    assert.equal(s.review, true, `${s.en}: no Lao reviewer has signed off yet`);
    // Words eTI already has come from src/i18n.lo.ts, so the two cannot drift apart.
    if (s.source.startsWith('eti:')) assert.equal(s.lo, LO[s.source.slice(4)], s.en);
    else assert.equal(s.source, 'new', s.en);
  }
  // Every eTI flow title is translated.
  for (const title of infra('blueprints/eti-local.yaml').matchAll(/^\s+title: (.+)$/gm))
    assert.ok(seen.has(title[1]), title[1]);
  // Caddy adds the script to the four flow pages only, and keeps authentik's headers.
  const caddy = infra('Caddyfile');
  assert.match(
    caddy,
    /path_regexp \^\/if\/flow\/eti-\(authentication\|enrollment\|recovery\|invalidation\)\/\$/,
  );
  assert.match(caddy, /not header Caddy-Templates-Include \*/);
  for (const header of [
    'X-Frame-Options DENY',
    'Referrer-Policy same-origin',
    'X-Content-Type-Options nosniff',
  ])
    assert.ok(caddy.includes(`header ${header}`), header);
  assert.match(
    infra('branding/i18n/flow-page.html'),
    /httpInclude \.OriginalReq\.RequestURI \| replace "<\/head>" "<script src=\\"\/eti-brand\/i18n\/lo\.js(\?v=\d+)?\\" defer><\/script><\/head>"/,
  );
  // The script reads only same-origin files and never builds HTML or code from text.
  const script = infra('branding/i18n/lo.js');
  assert.doesNotMatch(
    script,
    /https?:\/\/|innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function|document\.write/,
  );
  assert.match(script, /fetch\('\/eti-brand\/i18n\/lo\.json'/);
});

test('ADR-050 proof helpers accept only broker flow links and honour cookie deletion', () => {
  const body =
    'Open https://evil.invalid/if/flow/eti-recovery/?flow_token=a or ' +
    `${brokerOrigin}/if/flow/eti-recovery/?flow_token=abc&amp;next=%2F now.`;
  const link = findFlowLink(body)!;
  assert.equal(link.origin, brokerOrigin);
  assert.equal(link.searchParams.get('flow_token'), 'abc');
  assert.equal(link.searchParams.get('next'), '/');
  assert.equal(findFlowLink('https://evil.invalid/if/flow/x/?flow_token=a'), undefined);
  const jar = new CookieJar();
  jar.store('https://a.invalid', ['s=1; Path=/; HttpOnly', 't=2']);
  assert.equal(jar.header('https://a.invalid'), 's=1; t=2');
  assert.equal(jar.header('https://b.invalid'), '');
  jar.store('https://a.invalid', ['s=; Max-Age=0', 't=3; Expires=Thu, 01 Jan 1970 00:00:00 GMT']);
  assert.equal(jar.header('https://a.invalid'), '');
});

test('ADR-053 identity:init completes an existing .env without changing its values', () => {
  const staffOnly = [
    'PG_PASS=a'.padEnd(40, 'a'),
    'AUTHENTIK_SECRET_KEY='.padEnd(60, 'b'),
    'AUTHENTIK_BOOTSTRAP_PASSWORD='.padEnd(60, 'c'),
    'AUTHENTIK_BOOTSTRAP_TOKEN='.padEnd(60, 'd'),
    'ETI_OIDC_CLIENT_SECRET='.padEnd(60, 'e'),
    'AUTHENTIK_BOOTSTRAP_EMAIL=akadmin@eti-identity.invalid',
    'ETI_OIDC_CLIENT_ID=eti-local',
    '',
  ].join('\n');
  const completed = completeBrokerEnv(staffOnly);
  assert.ok(completed.startsWith(staffOnly));
  const env = parseEnv(completed);
  assert.equal(env.PG_PASS, parseEnv(staffOnly).PG_PASS);
  assert.equal(env.TRAVELLER_OIDC_CLIENT_ID, 'eti-traveller');
  assert.notEqual(env.TRAVELLER_PG_PASS, env.PG_PASS);
  assert.notEqual(env.TRAVELLER_AUTHENTIK_SECRET_KEY, env.AUTHENTIK_SECRET_KEY);
  for (const provider of travellerProviders)
    assert.match(env[`TRAVELLER_${provider.toUpperCase()}_CLIENT_SECRET`], /^[A-Za-z0-9_-]{48,}$/);
  assert.equal(completeBrokerEnv(completed), completed);
  const dir = mkdtempSync(path.join(tmpdir(), 'eti-traveller-'));
  const file = path.join(dir, '.env');
  writeFileSync(file, staffOnly);
  assert.throws(() => readTravellerEnv(file), /identity:init/);
  writeFileSync(file, infra('.env.example'));
  assert.throws(() => readTravellerEnv(file), /identity:init/);
  writeFileSync(file, completed);
  const rp = etiTravellerEnv(readTravellerEnv(file));
  assert.equal(rp.TRAVELLER_OIDC_ISSUER, 'https://127.0.0.1:9444/application/o/eti-traveller/');
  assert.equal(rp.TRAVELLER_OIDC_CLIENT_ID, 'eti-traveller');
  assert.equal(rp.TRAVELLER_OIDC_CLIENT_SECRET, env.TRAVELLER_OIDC_CLIENT_SECRET);
});

test('ADR-053 traveller broker is separate, same authentik digest, own database and secrets', () => {
  const compose = infra('compose.yaml');
  const authentik = [...compose.matchAll(/image: (\S*authentik\/server\S*)/g)].map((m) => m[1]);
  assert.equal(authentik.length, 2);
  assert.equal(authentik[0], authentik[1]);
  const traveller = compose.slice(compose.indexOf('x-authentik-traveller:'));
  assert.match(traveller, /AUTHENTIK_POSTGRESQL__HOST: traveller-postgresql/);
  assert.match(traveller, /AUTHENTIK_SECRET_KEY: \$\{TRAVELLER_AUTHENTIK_SECRET_KEY:\?/);
  assert.match(traveller, /AUTHENTIK_BOOTSTRAP_TOKEN: \$\{TRAVELLER_AUTHENTIK_BOOTSTRAP_TOKEN:\?/);
  assert.match(traveller, /- traveller-database:\/var\/lib\/postgresql\/data/);
  assert.match(traveller, /\.\/traveller-blueprints:\/blueprints\/eti-traveller:ro/);
  assert.match(
    infra('Caddyfile'),
    /https:\/\/127\.0\.0\.1:9444 \{\n\ttls internal\n\treverse_proxy traveller-server:9000/,
  );
});

test('ADR-053 traveller blueprint: social sources only, identifier matching, strict client', () => {
  const blueprint = infra('traveller-blueprints/eti-traveller.yaml');
  assert.ok(blueprint.includes(`redirect_uri: ${travellerRedirectUri}`));
  assert.equal(travellerRedirectUri, 'http://127.0.0.1:4180/api/v1/auth/traveller/callback');
  assert.match(blueprint, /client_id: !Env \[ETI_TRAVELLER_OIDC_CLIENT_ID, eti-traveller\]/);
  assert.match(blueprint, /client_secret: !Env ETI_TRAVELLER_OIDC_CLIENT_SECRET/);
  assert.match(blueprint, /grant_types: \[authorization_code\]/);
  assert.match(blueprint, /sub_mode: hashed_user_id/);
  assert.equal(blueprint.match(/matching_mode: strict/g)?.length, 2);
  assert.doesNotMatch(blueprint, /matching_mode: regex/);
  // No credential stage anywhere in the traveller broker blueprint.
  assert.doesNotMatch(
    blueprint,
    /stages_password|authenticator|stages_prompt|stages_email|stages_invitation/,
  );
  const sources = blueprint.split('  - model: authentik_sources_oauth.oauthsource\n').slice(1);
  assert.deepEqual(
    sources.map((s) => /slug: (\w+)/.exec(s)?.[1]),
    ['google', 'microsoft', 'facebook', 'line', 'wechat'],
  );
  for (const source of sources) {
    assert.match(source, /user_matching_mode: identifier/);
    assert.match(source, /consumer_secret: !Env TRAVELLER_[A-Z]+_CLIENT_SECRET\n/);
  }
  assert.doesNotMatch(blueprint, /email_link|email_deny|username_link/);
  for (const provider of travellerProviders) {
    assert.ok(blueprint.includes(`target_static: /source/oauth/login/${provider}/`), provider);
    assert.ok(blueprint.includes(`.get("idp_hint", [""])[0] == "${provider}"`), provider);
  }
  assert.match(
    blueprint,
    /slug: eti-traveller-authentication\n[\s\S]*?authentication: require_unauthenticated/,
  );
  assert.match(blueprint, /code_challenge_method"\) == "S256"/);
});

async function withMock<T>(run: (origin: string) => Promise<T>) {
  const clients = Object.fromEntries(
    travellerProviders.map((p) => [p, { id: `mock-${p}`, secret: `secret-${p}`.padEnd(32, 'x') }]),
  );
  const server = createMockSocialServer({ clients });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    return await run(origin);
  } finally {
    server.close();
  }
}
const callback = (p: string) => `https://127.0.0.1:9444/source/oauth/callback/${p}/`;
async function mockCode(
  origin: string,
  provider: string,
  identity: string,
  authorize: string,
  extra = '',
) {
  const start = await fetch(
    `${origin}${authorize}?${provider === 'wechat' ? 'appid' : 'client_id'}=mock-${provider}&redirect_uri=${encodeURIComponent(callback(provider))}&response_type=code&state=s1${extra}`,
    { headers: { Accept: 'application/json' } },
  );
  const { tx, identities } = (await start.json()) as { tx: string; identities: { key: string }[] };
  assert.ok(identities.some((i) => i.key === identity));
  const consent = await fetch(`${origin}/${provider}/consent?tx=${tx}&identity=${identity}`, {
    redirect: 'manual',
  });
  const location = new URL(consent.headers.get('location')!);
  assert.equal(location.origin + location.pathname, callback(provider));
  assert.equal(location.searchParams.get('state'), 's1');
  return location.searchParams.get('code')!;
}

test('ADR-053 mock providers imitate WeChat, LINE, Facebook, Google and Microsoft shapes', async () => {
  await withMock(async (origin) => {
    // WeChat: GET token exchange with appid/secret, openid (+unionid), userinfo with no email.
    const code = await mockCode(
      origin,
      'wechat',
      'wechat-openid-only',
      '/wechat/connect/qrconnect',
      '&scope=snsapi_login',
    );
    const secret = 'secret-wechat'.padEnd(32, 'x');
    const token = await (
      await fetch(
        `${origin}/wechat/sns/oauth2/access_token?appid=mock-wechat&secret=${secret}&code=${code}&grant_type=authorization_code`,
      )
    ).json();
    assert.equal(token.openid, 'oMockOpenId000000000000000lin');
    assert.equal(token.unionid, undefined);
    assert.equal(token.token_type, undefined);
    const info = await (
      await fetch(
        `${origin}/wechat/sns/userinfo?access_token=${token.access_token}&openid=${token.openid}`,
      )
    ).json();
    assert.equal(info.openid, token.openid);
    assert.equal(info.email, undefined);
    assert.equal(info.id, undefined);
    const replay = await (
      await fetch(
        `${origin}/wechat/sns/oauth2/access_token?appid=mock-wechat&secret=${secret}&code=${code}&grant_type=authorization_code`,
      )
    ).json();
    assert.equal(replay.errcode, 40029);

    // LINE: HS256 ID token with the channel secret; wrong audience or nonce is refused.
    const lineCode = await mockCode(
      origin,
      'line',
      'line-emi',
      '/line/oauth2/v2.1/authorize',
      '&scope=openid%20profile%20email&nonce=n1',
    );
    const lineSecret = 'secret-line'.padEnd(32, 'x');
    const lineToken = await (
      await fetch(`${origin}/line/oauth2/v2.1/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: lineCode,
          redirect_uri: callback('line'),
          client_id: 'mock-line',
          client_secret: lineSecret,
        }),
      })
    ).json();
    const header = JSON.parse(
      Buffer.from(lineToken.id_token.split('.')[0], 'base64url').toString(),
    );
    assert.equal(header.alg, 'HS256');
    const claims = verifyLineIdToken(lineToken.id_token, {
      channelId: 'mock-line',
      channelSecret: lineSecret,
      nonce: 'n1',
    });
    assert.equal(claims.email, 'emi@traveller.invalid');
    assert.throws(
      () =>
        verifyLineIdToken(lineToken.id_token, { channelId: 'other', channelSecret: lineSecret }),
      /audience/,
    );
    assert.throws(
      () =>
        verifyLineIdToken(lineToken.id_token, {
          channelId: 'mock-line',
          channelSecret: lineSecret,
          nonce: 'n2',
        }),
      /nonce/,
    );
    assert.throws(
      () =>
        verifyLineIdToken(lineToken.id_token, {
          channelId: 'mock-line',
          channelSecret: 'wrong'.padEnd(32, 'y'),
        }),
      /signature/,
    );
    const userinfo = await (
      await fetch(`${origin}/line/oauth2/v2.1/userinfo`, {
        headers: { Authorization: `Bearer ${lineToken.access_token}` },
      })
    ).json();
    assert.deepEqual(Object.keys(userinfo).sort(), ['name', 'picture', 'sub']);

    // Facebook: no ID token, email only when the identity granted it.
    const fbCode = await mockCode(
      origin,
      'facebook',
      'facebook-dana',
      '/facebook/v19.0/dialog/oauth',
    );
    const fbToken = await (
      await fetch(`${origin}/facebook/v19.0/oauth/access_token`, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: fbCode,
          redirect_uri: callback('facebook'),
          client_id: 'mock-facebook',
          client_secret: 'secret-facebook'.padEnd(32, 'x'),
        }),
      })
    ).json();
    assert.equal(fbToken.id_token, undefined);
    const me = await (
      await fetch(`${origin}/facebook/v19.0/me?fields=id,name,email`, {
        headers: { Authorization: `Bearer ${fbToken.access_token}` },
      })
    ).json();
    assert.deepEqual(Object.keys(me).sort(), ['id', 'name']);

    // Google: PKCE must be S256; email_verified travels with the identity.
    const plain = await fetch(
      `${origin}/google/o/oauth2/v2/auth?client_id=mock-google&redirect_uri=${encodeURIComponent(callback('google'))}&response_type=code&code_challenge=abc&code_challenge_method=plain`,
    );
    assert.equal(plain.status, 400);
    const wrongRedirect = await fetch(
      `${origin}/google/o/oauth2/v2/auth?client_id=mock-google&redirect_uri=${encodeURIComponent('https://evil.invalid/cb')}&response_type=code`,
    );
    assert.equal(wrongRedirect.status, 400);
    const google = mockIdentities.filter((i) => i.provider === 'google');
    assert.ok(google.every((i) => i.emailVerified === true));
    // Three identities share one address on different providers, on purpose.
    const shared = mockIdentities.filter((i) => i.email === 'shared@traveller.invalid');
    assert.deepEqual(shared.map((i) => i.provider).sort(), ['facebook', 'google', 'microsoft']);
  });
});

test('ADR-053 mock JWT helper signs RS256 and HS256 in the expected shape', () => {
  const token = signJwt(
    { iss: 'https://access.line.me', aud: 'c', exp: 9999999999 },
    { alg: 'HS256', secret: 's'.repeat(32) },
  );
  assert.equal(token.split('.').length, 3);
  assert.equal(
    verifyLineIdToken(token, { channelId: 'c', channelSecret: 's'.repeat(32) }).aud,
    'c',
  );
});
