import { providerEnv, providerProblems, type ProviderChannel } from './notifyProviders.js';

/**
 * External integration registry (ADR-047): "visible" is not "live".
 *
 * A feature flag (ADR-021) only decides whether a screen or route is shown. Whether money,
 * SMS, storage or a partner call is real is decided here, per integration, and only by
 * deployment configuration:
 *
 * - `synthetic`: a demonstration adapter is wired; nothing leaves the platform and every
 *   response stays labelled synthetic.
 * - `off`: no adapter is wired; the routes that need one refuse (503) or keep their item
 *   pending, as they did before this registry existed.
 * - `live`: a real counterparty. Requested with `ETRAVEL_LIVE_INTEGRATIONS=<name>,...` plus
 *   `<NAME>_CONTRACT_REF` (for example `PAYMENT_COLLECT_CONTRACT_REF`) naming the signed
 *   contract, AND it needs a live adapter in this build with all of its provider settings
 *   (ADR-098: only the notify.* and otp.* channels have one). Startup refuses anything else.
 *
 * Contract references are never returned to clients: the read-only view says only whether
 * one is present.
 */
export const integrationModes = ['synthetic', 'live', 'off'] as const;
export type IntegrationMode = (typeof integrationModes)[number];
type DefaultMode = Exclude<IntegrationMode, 'live'>;

type IntegrationSpec = {
  /** What the integration does, in operations language. */
  purpose: string;
  /** Decision records a live adapter waits on. */
  adr: string;
  /** Mode outside production (development, test, demonstration). */
  development: DefaultMode;
  /** Mode in production (NODE_ENV=production) while no live adapter is configured. */
  production: DefaultMode;
  /** What is wired today, for the operations view. */
  current: string;
};

export const integrationSpecs = {
  'payment.collect': {
    purpose: 'Collect premium by card or LaoQR',
    adr: 'ADR-007, ADR-027',
    development: 'synthetic',
    // The demonstration guard refuses every purchase and payment route in production.
    production: 'off',
    current:
      'Demonstration simulator, or the EASYPOS test gateway for LaoQR (ADR-106); no real money',
  },
  'payment.refund': {
    purpose: 'Return money for a cancelled policy',
    adr: 'ADR-007, ADR-027, ADR-040',
    development: 'synthetic',
    production: 'synthetic',
    current: 'Money track recorded by staff only; no money moves',
  },
  'payment.settlement': {
    purpose: 'Settlement, reconciliation and partner statements',
    adr: 'ADR-007, ADR-027, ADR-044',
    development: 'synthetic',
    production: 'synthetic',
    current: 'CSV statement import and draft statements; no money moves',
  },
  'otp.sms': {
    purpose: 'Send one-time sign-in codes by SMS',
    adr: 'ADR-016, ADR-025',
    development: 'synthetic',
    production: 'off',
    current:
      'Development sender (sends nothing) outside production; live: SMS API adapter, needs NOTIFY_SMS_* and a contract',
  },
  'otp.email': {
    purpose: 'Send one-time sign-in codes by email',
    adr: 'ADR-016, ADR-025',
    development: 'synthetic',
    production: 'off',
    current:
      'Development sender (sends nothing) outside production; live: email API adapter, needs NOTIFY_EMAIL_* and a contract',
  },
  'notify.email': {
    purpose: 'Email a short notice that an in-app notification is waiting',
    adr: 'ADR-096, ADR-016',
    development: 'synthetic',
    // Off until the Wave 2 email account and a reviewed live adapter exist; the worker
    // settles every queued email SKIPPED, so switching on never sends a backlog.
    production: 'off',
    current:
      'Synthetic adapter (sends nothing) outside production; off in production; live: email API adapter, needs NOTIFY_EMAIL_* and a contract',
  },
  'notify.sms': {
    purpose: 'Text a short notice that an in-app notification is waiting',
    adr: 'ADR-096, ADR-016',
    development: 'synthetic',
    production: 'off',
    current:
      'Synthetic adapter (sends nothing) outside production; off in production; live: SMS API adapter, needs NOTIFY_SMS_* and a contract',
  },
  'notify.push': {
    purpose: 'Push a short notice to the traveller app',
    adr: 'ADR-096',
    development: 'synthetic',
    production: 'off',
    current:
      'Synthetic adapter (sends nothing) outside production; off in production; live: Expo push adapter, needs NOTIFY_PUSH_* and a contract',
  },
  'storage.objects': {
    purpose: 'Store uploaded files',
    adr: 'ADR-023, ADR-002, ADR-008',
    development: 'synthetic',
    production: 'off',
    current: 'Encrypted local directory for development and tests; none in production',
  },
  'storage.scanner': {
    purpose: 'Malware-scan uploads before download',
    adr: 'ADR-023',
    development: 'off',
    production: 'off',
    current: 'No scanner; every upload stays PENDING',
  },
  maps: {
    purpose: 'Map tiles and directions in the hospital finder',
    adr: 'ADR-029',
    development: 'synthetic',
    production: 'synthetic',
    current: 'Provider-agnostic stub; directory rows only',
  },
  'insurer.bind': {
    purpose: 'Bind cover with the selected insurer',
    adr: 'ADR-006, ADR-011',
    development: 'synthetic',
    // The demonstration guard refuses bind in production.
    production: 'off',
    current: 'Simulated bind decision; no insurer API',
  },
  'sos.paging': {
    purpose: 'Page a staffed emergency desk for SOS alerts',
    adr: 'ADR-043, ADR-030',
    development: 'off',
    production: 'off',
    current: 'Drills only; live alerts off and nobody is paged',
  },
} as const satisfies Record<string, IntegrationSpec>;
export type IntegrationName = keyof typeof integrationSpecs;
export const integrationNames = Object.keys(integrationSpecs) as IntegrationName[];

/**
 * What a live adapter in this build needs before it may be switched on: the provider
 * settings it reads from the environment (ADR-098). `problems` names missing or invalid
 * variables, never their values.
 */
export type LiveAdapterSpec = {
  channel: ProviderChannel;
  env: readonly string[];
  problems(env: NodeJS.ProcessEnv): string[];
};
const providerAdapter = (channel: ProviderChannel): LiveAdapterSpec => ({
  channel,
  env: [...providerEnv[channel].required, ...providerEnv[channel].optional],
  problems: (env) => providerProblems(channel, env, env.NODE_ENV === 'production'),
});

/**
 * Live adapters implemented in this build. Only the notification and one-time-code channels
 * have one (ADR-098: generic HTTPS email and SMS APIs, Expo push); the OTP channels reuse the
 * email and SMS provider settings. Every other entry is `null`, so startup refuses live mode
 * for it and its synthetic labels (`synthetic: true`, `noRealPayment`, `noMoneyMoves`,
 * `liveAlerts: false`) stay true. A live entry is accepted only with its contract reference
 * AND every provider variable present and valid.
 */
export const liveAdapters: Record<IntegrationName, LiveAdapterSpec | null> = {
  'payment.collect': null,
  'payment.refund': null,
  'payment.settlement': null,
  'otp.sms': providerAdapter('sms'),
  'otp.email': providerAdapter('email'),
  'notify.email': providerAdapter('email'),
  'notify.sms': providerAdapter('sms'),
  'notify.push': providerAdapter('push'),
  'storage.objects': null,
  'storage.scanner': null,
  maps: null,
  'insurer.bind': null,
  'sos.paging': null,
};

export const liveIntegrationsVariable = 'ETRAVEL_LIVE_INTEGRATIONS';
/** `payment.collect` → `PAYMENT_COLLECT_CONTRACT_REF`. */
export function contractVariable(name: IntegrationName) {
  return `${name.toUpperCase().replace(/\./g, '_')}_CONTRACT_REF`;
}
const contractPattern = /^[A-Za-z0-9][A-Za-z0-9._/:-]{2,119}$/;

/** What deployment configuration asked for, after validation. Part of Config. */
export type IntegrationSettings = {
  /** Integrations configured live (only those with a live adapter and its settings). */
  live: readonly IntegrationName[];
  /** Integrations whose contract reference variable is set (the value is not kept). */
  contracts: readonly IntegrationName[];
};

/**
 * Validates the integration settings in `env`. Throws, so the server refuses to start, when
 * a live request names an unknown integration, lacks a contract reference, names an
 * integration without a live adapter in this build, or lacks that adapter's provider settings.
 */
export function loadIntegrationSettings(env: NodeJS.ProcessEnv): IntegrationSettings {
  const requested = (env[liveIntegrationsVariable] ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  const contracts = integrationNames.filter((name) => !!env[contractVariable(name)]?.trim());
  // Unknown names first, so a typo is reported even next to a valid name.
  for (const name of requested)
    if (!(integrationNames as string[]).includes(name))
      throw new Error(
        `${liveIntegrationsVariable} names unknown integration "${name}". Known: ${integrationNames.join(', ')}.`,
      );
  for (const name of requested) {
    const known = name as IntegrationName;
    const reference = env[contractVariable(known)]?.trim() ?? '';
    if (!contractPattern.test(reference))
      throw new Error(
        `Live integration "${known}" requires ${contractVariable(known)} naming the signed contract (${integrationSpecs[known].adr}).`,
      );
    const adapter = liveAdapters[known];
    if (!adapter)
      throw new Error(
        `Live integration "${known}" has no live adapter in this build; it stays ${integrationSpecs[known].production} until one is implemented and reviewed (${integrationSpecs[known].adr}).`,
      );
    const problems = adapter.problems(env);
    if (problems.length)
      throw new Error(
        `Live integration "${known}" is missing provider settings: ${problems.join('; ')} (ADR-098).`,
      );
  }
  return { live: [...new Set(requested)] as IntegrationName[], contracts };
}

export type IntegrationState = {
  name: IntegrationName;
  mode: IntegrationMode;
  purpose: string;
  adr: string;
  current: string;
  /** Present or absent only; the reference itself never leaves the server. */
  contractReference: 'present' | 'absent';
  liveAdapter: boolean;
};

/** What staging in partner test mode simulates (ADR-108); everything else keeps production's mode. */
const partnerTestSynthetic: readonly IntegrationName[] = ['payment.collect', 'insurer.bind'];

/** Resolved modes for one running server. */
export class Integrations {
  private readonly modes: Record<IntegrationName, IntegrationMode>;
  constructor(
    private readonly config: {
      production: boolean;
      partnerTest?: boolean;
      integrations: IntegrationSettings;
    },
  ) {
    this.modes = Object.fromEntries(
      integrationNames.map((name) => {
        if (config.integrations.live.includes(name)) {
          // Defence in depth for a hand-built Config that skipped loadIntegrationSettings.
          if (!liveAdapters[name] || !config.integrations.contracts.includes(name))
            throw new Error(`Live integration "${name}" is not available in this build.`);
          return [name, 'live'];
        }
        const spec = integrationSpecs[name];
        // Partner test on staging (ADR-108) simulates purchase and bind only.
        const simulated =
          !config.production ||
          (config.partnerTest === true && partnerTestSynthetic.includes(name));
        return [name, simulated ? spec.development : spec.production];
      }),
    ) as Record<IntegrationName, IntegrationMode>;
  }
  mode(name: IntegrationName): IntegrationMode {
    return this.modes[name];
  }
  synthetic(name: IntegrationName) {
    return this.modes[name] === 'synthetic';
  }
  /** Read-only operations view: no secrets, contract references as present/absent. */
  view() {
    const items: IntegrationState[] = integrationNames.map((name) => ({
      name,
      mode: this.modes[name],
      purpose: integrationSpecs[name].purpose,
      adr: integrationSpecs[name].adr,
      current: integrationSpecs[name].current,
      contractReference: this.config.integrations.contracts.includes(name) ? 'present' : 'absent',
      liveAdapter: liveAdapters[name] !== null,
    }));
    return { items, anyLive: items.some((item) => item.mode === 'live') };
  }
}
