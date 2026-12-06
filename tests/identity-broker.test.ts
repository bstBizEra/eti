import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  CookieJar,
  base32Decode,
  brokerOrigin,
  etiOidcEnv,
  findFlowLink,
  generateBrokerEnv,
  localRedirectUri,
  parseEnv,
  parseOtpauth,
  readBrokerEnv,
  totp,
} from '../scripts/identity-broker.js';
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
  assert.equal(images.length, 4);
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
    /httpInclude \.OriginalReq\.RequestURI \| replace "<\/head>" "<script src=\\"\/eti-brand\/i18n\/lo\.js\\" defer><\/script><\/head>"/,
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
