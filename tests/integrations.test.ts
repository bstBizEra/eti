import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../server/config.js';
import {
  contractVariable,
  integrationNames,
  Integrations,
  liveAdapters,
  loadIntegrationSettings,
} from '../server/integrations.js';

// Integration modes (ADR-047): a feature flag makes a feature visible; only deployment
// configuration naming a signed contract AND a live adapter in code can make it live. Only the
// notify.* and otp.* channels have a live adapter (ADR-098), and only with every provider
// setting; every other live request is refused at startup. Adapter contract tests are in
// tests/notify-providers.test.ts. The read-only operations view
// and its authorization negatives are in tests/admin.test.ts (console pattern, ADR-033).

const none = { live: [], contracts: [] };
const modes = (integrations: Integrations) =>
  Object.fromEntries(integrationNames.map((name) => [name, integrations.mode(name)]));

test('ADR-047: by default nothing is live; synthetic where a demo adapter exists, else off', () => {
  assert.deepEqual(loadIntegrationSettings({}), none);
  assert.deepEqual(modes(new Integrations({ production: false, integrations: none })), {
    'payment.collect': 'synthetic',
    'payment.refund': 'synthetic',
    'payment.settlement': 'synthetic',
    'otp.sms': 'synthetic',
    'otp.email': 'synthetic',
    'notify.email': 'synthetic',
    'notify.sms': 'synthetic',
    'notify.push': 'synthetic',
    'storage.objects': 'synthetic',
    'storage.scanner': 'off',
    maps: 'synthetic',
    'insurer.bind': 'synthetic',
    'sos.paging': 'off',
  });
  // Production keeps today's behaviour: no OTP sender, no storage, demo guard on payment/bind.
  assert.deepEqual(modes(new Integrations({ production: true, integrations: none })), {
    'payment.collect': 'off',
    'payment.refund': 'synthetic',
    'payment.settlement': 'synthetic',
    'otp.sms': 'off',
    'otp.email': 'off',
    'notify.email': 'off',
    'notify.sms': 'off',
    'notify.push': 'off',
    'storage.objects': 'off',
    'storage.scanner': 'off',
    maps: 'synthetic',
    'insurer.bind': 'off',
    'sos.paging': 'off',
  });
  assert.deepEqual(
    integrationNames.filter((name) => liveAdapters[name]),
    ['otp.sms', 'otp.email', 'notify.email', 'notify.sms', 'notify.push'],
  );
});

test('ADR-047: live without a contract reference, without an adapter, or unknown is refused', () => {
  assert.throws(
    () => loadIntegrationSettings({ ETRAVEL_LIVE_INTEGRATIONS: 'payment.collect' }),
    /requires PAYMENT_COLLECT_CONTRACT_REF naming the signed contract/,
  );
  assert.throws(
    () =>
      loadIntegrationSettings({
        ETRAVEL_LIVE_INTEGRATIONS: 'otp.sms',
        OTP_SMS_CONTRACT_REF: ' ',
      }),
    /requires OTP_SMS_CONTRACT_REF/,
  );
  for (const name of integrationNames.filter((n) => !liveAdapters[n]))
    assert.throws(
      () =>
        loadIntegrationSettings({
          ETRAVEL_LIVE_INTEGRATIONS: name,
          [contractVariable(name)]: 'CONTRACT-2026-001',
        }),
      new RegExp(`"${name.replace('.', '\\.')}" has no live adapter in this build`),
    );
  assert.throws(
    () => loadIntegrationSettings({ ETRAVEL_LIVE_INTEGRATIONS: 'maps,payment.bank' }),
    /unknown integration "payment\.bank"/,
  );
  // A hand-built Config that skips validation still cannot resolve a live mode.
  assert.throws(
    () =>
      new Integrations({
        production: true,
        integrations: { live: ['payment.collect'], contracts: ['payment.collect'] },
      }),
    /not available in this build/,
  );
  // A contract reference alone changes nothing and is reported only as present.
  const settings = loadIntegrationSettings({ PAYMENT_COLLECT_CONTRACT_REF: 'SECRET-REF-42' });
  assert.deepEqual(settings, { live: [], contracts: ['payment.collect'] });
  const view = new Integrations({ production: false, integrations: settings }).view();
  assert.equal(view.anyLive, false);
  const payment = view.items.find((item) => item.name === 'payment.collect')!;
  assert.equal(payment.mode, 'synthetic');
  assert.equal(payment.contractReference, 'present');
  assert.ok(!JSON.stringify(view).includes('SECRET-REF-42'));
});

test('ADR-047: loadConfig refuses live requests; the production smoke environment still starts', () => {
  const names = [
    'NODE_ENV',
    'DEV_LOGIN',
    'DATABASE_URL',
    'APP_ORIGIN',
    'OIDC_ISSUER',
    'OIDC_CLIENT_ID',
    'OIDC_CLIENT_SECRET',
    'OIDC_REDIRECT_URI',
    'ETRAVEL_LIVE_INTEGRATIONS',
    'PAYMENT_COLLECT_CONTRACT_REF',
  ];
  const prior = names.map((name) => process.env[name]);
  try {
    const url = new URL(loadConfig().databaseUrl);
    url.searchParams.set('sslmode', 'verify-full');
    // The same variables scripts/ci-production-smoke.sh passes: no integration settings.
    Object.assign(process.env, {
      NODE_ENV: 'production',
      DEV_LOGIN: 'false',
      DATABASE_URL: url.href,
      APP_ORIGIN: 'https://eti.invalid',
      OIDC_ISSUER: 'https://oidc.invalid',
      OIDC_CLIENT_ID: 'synthetic',
      OIDC_CLIENT_SECRET: 'synthetic-ci-only',
      OIDC_REDIRECT_URI: 'https://eti.invalid/api/v1/auth/callback',
    });
    delete process.env.ETRAVEL_LIVE_INTEGRATIONS;
    delete process.env.PAYMENT_COLLECT_CONTRACT_REF;
    const config = loadConfig();
    assert.deepEqual(config.integrations, none);
    assert.equal(new Integrations(config).view().anyLive, false);
    process.env.ETRAVEL_LIVE_INTEGRATIONS = 'payment.collect';
    assert.throws(() => loadConfig(), /requires PAYMENT_COLLECT_CONTRACT_REF/);
    process.env.PAYMENT_COLLECT_CONTRACT_REF = 'BANK-CONTRACT-001';
    assert.throws(() => loadConfig(), /no live adapter in this build/);
  } finally {
    names.forEach((name, index) => {
      if (prior[index] === undefined) delete process.env[name];
      else process.env[name] = prior[index];
    });
  }
});
