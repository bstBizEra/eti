import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { Request, Response } from 'express';
import type pg from 'pg';

/**
 * Provider-neutral observability (ADR-048): one JSON line per event on stdout and an
 * in-process Prometheus text endpoint. No vendor SDK; any log shipper or Prometheus-
 * compatible scraper can consume both. Alert routing and on-call wait on hosting (ADR-002).
 *
 * Logs carry an allow-list of field names only. Any other field is written as
 * "[REDACTED]", and allowed string values are still scrubbed for e-mail addresses, phone
 * numbers, passport/MRZ text, long digit runs and bearer/JWT tokens. Request bodies, query
 * strings, cookies and headers are never passed to the logger.
 */

export const logLevels = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 } as const;
export type LogLevel = keyof typeof logLevels;
type Fields = Record<string, unknown>;

/** Field names that may appear in a log line. Everything else is redacted. */
export const safeLogFields = new Set([
  'method',
  'route',
  'path',
  'status',
  'durationMs',
  'role',
  'actor',
  'code',
  'errorClass',
  'port',
  'mode',
  'version',
  'gitSha',
  'reason',
  'signal',
  'metricsEnabled',
  // Background jobs (ADR-096, ADR-098): job name, channel modes and counts only.
  'job',
  'channel',
  'emailMode',
  'smsMode',
  'pushMode',
  'claimed',
  'sent',
  'retried',
  'failed',
  'skipped',
  'exhausted',
  'checked',
  'pruned',
  'alerted',
]);

const redacted = '[REDACTED]';
// Order matters: tokens and e-mails before the generic digit patterns.
const scrubbers: [RegExp, string][] = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ' + redacted],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(\.[A-Za-z0-9_-]*)?/g, redacted],
  [/[^\s@/?#&=]+@[^\s@/?#&=]+\.[^\s@/?#&=]+/g, redacted],
  // ICAO 9303 MRZ lines and fragments use '<' fillers.
  [/[A-Z0-9<]*<<[A-Z0-9<]*/g, redacted],
  // Passport-like document numbers: one or two letters followed by 6-9 digits.
  [/\b[A-Z]{1,2}\d{6,9}\b/g, redacted],
  [/\+?\d[\d\s-]{6,}\d/g, redacted],
  [/[A-Za-z0-9_-]{32,}/g, redacted],
];

/** Removes personal data and secrets from one string and bounds its length. */
export function scrub(value: string) {
  let out = value.slice(0, 300);
  // Percent-encoded data (paths, forwarded values) is decoded first so it is caught too.
  if (out.includes('%'))
    try {
      out = decodeURIComponent(out);
    } catch {
      out = out.replace(/%[0-9A-Fa-f]{2}/g, '%');
    }
  for (const [pattern, replacement] of scrubbers) out = out.replace(pattern, replacement);
  return out;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && uuidPattern.test(value);

type Sink = (line: string) => void;
const state: { level: LogLevel; write: Sink } = {
  level: parseLevel(process.env.LOG_LEVEL),
  write: (line) => process.stdout.write(line + '\n'),
};
function parseLevel(value: string | undefined): LogLevel {
  if (value && value in logLevels) return value as LogLevel;
  // Tests stay quiet unless a test captures lines on purpose.
  return process.env.NODE_ENV === 'test' ? 'silent' : 'info';
}

/** Replaces the level and sink (tests); returns a function that restores the previous ones. */
export function configureLogging(options: { level?: LogLevel; write?: Sink }) {
  const previous = { ...state };
  if (options.level) state.level = options.level;
  if (options.write) state.write = options.write;
  return () => Object.assign(state, previous);
}

function safeValue(key: string, value: unknown) {
  if (!safeLogFields.has(key)) return redacted;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean' || value === null) return value;
  // The actor is a keyed pseudonym (16 hex) made in code; the digit scrubbers would mangle
  // one that happens to start with a run of digits, so it is checked by shape instead.
  if (key === 'actor')
    return typeof value === 'string' && /^[0-9a-f]{16}$/.test(value) ? value : redacted;
  if (typeof value === 'string') return scrub(value);
  return redacted;
}

/** Writes one JSON line: time, level, event, requestId, then allow-listed fields. */
export function log(level: Exclude<LogLevel, 'silent'>, event: string, fields: Fields = {}) {
  if (logLevels[level] < logLevels[state.level]) return;
  const line: Fields = {
    time: new Date().toISOString(),
    level,
    event: /^[a-z][a-z0-9_.]{0,63}$/.test(event) ? event : 'invalid_event',
  };
  const { requestId, ...rest } = fields;
  if (requestId !== undefined) line.requestId = isUuid(requestId) ? requestId : redacted;
  for (const [key, value] of Object.entries(rest))
    if (value !== undefined && !(key in line)) line[key] = safeValue(key, value);
  try {
    state.write(JSON.stringify(line));
  } catch {
    // Logging must never take a request down.
  }
}

/** Error class for logs: a constructor name only, never the message (it may hold data). */
export function errorClass(error: unknown) {
  const name = (error as { constructor?: { name?: unknown } })?.constructor?.name;
  return typeof name === 'string' && /^[A-Za-z_$][\w$]{0,63}$/.test(name) ? name : typeof error;
}
/** Postgres SQLSTATE or an application error code; free text is dropped. */
export function errorCode(error: unknown) {
  const code = (error as { code?: unknown })?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code) ? code : 'UNKNOWN';
}

// ---------------------------------------------------------------------------------------
// Metrics: counters and histograms in process, rendered in Prometheus text format 0.0.4.

type Labels = Record<string, string>;
const maxSeries = 500;
const overflowKey = '__overflow__';

function labelText(labels: Labels) {
  const parts = Object.entries(labels).map(
    ([k, v]) => `${k}="${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`,
  );
  return parts.length ? `{${parts.join(',')}}` : '';
}
function seriesKey(names: readonly string[], labels: Labels) {
  return JSON.stringify(names.map((n) => labels[n] ?? ''));
}

export class Counter {
  private readonly series = new Map<string, { labels: Labels; value: number }>();
  constructor(
    readonly name: string,
    readonly help: string,
    readonly labelNames: readonly string[] = [],
  ) {}
  inc(labels: Labels = {}, by = 1) {
    let key = seriesKey(this.labelNames, labels);
    if (!this.series.has(key) && this.series.size >= maxSeries) {
      key = overflowKey;
      labels = Object.fromEntries(this.labelNames.map((n) => [n, 'other']));
    }
    const s = this.series.get(key) ?? { labels: { ...labels }, value: 0 };
    s.value += by;
    this.series.set(key, s);
  }
  value(labels: Labels = {}) {
    return this.series.get(seriesKey(this.labelNames, labels))?.value ?? 0;
  }
  render() {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} counter`];
    for (const s of this.series.values())
      lines.push(`${this.name}${labelText(s.labels)} ${s.value}`);
    return lines.join('\n');
  }
}

export class Histogram {
  private readonly series = new Map<
    string,
    { labels: Labels; buckets: number[]; sum: number; count: number }
  >();
  constructor(
    readonly name: string,
    readonly help: string,
    readonly labelNames: readonly string[],
    readonly bounds: readonly number[],
  ) {}
  observe(labels: Labels, value: number) {
    if (!Number.isFinite(value) || value < 0) return;
    let key = seriesKey(this.labelNames, labels);
    if (!this.series.has(key) && this.series.size >= maxSeries) {
      key = overflowKey;
      labels = Object.fromEntries(this.labelNames.map((n) => [n, 'other']));
    }
    const s = this.series.get(key) ?? {
      labels: { ...labels },
      buckets: this.bounds.map(() => 0),
      sum: 0,
      count: 0,
    };
    this.bounds.forEach((bound, i) => {
      if (value <= bound) s.buckets[i]++;
    });
    s.sum += value;
    s.count++;
    this.series.set(key, s);
  }
  render() {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} histogram`];
    for (const s of this.series.values()) {
      this.bounds.forEach((bound, i) =>
        lines.push(
          `${this.name}_bucket${labelText({ ...s.labels, le: String(bound) })} ${s.buckets[i]}`,
        ),
      );
      lines.push(`${this.name}_bucket${labelText({ ...s.labels, le: '+Inf' })} ${s.count}`);
      lines.push(`${this.name}_sum${labelText(s.labels)} ${s.sum}`);
      lines.push(`${this.name}_count${labelText(s.labels)} ${s.count}`);
    }
    return lines.join('\n');
  }
}

function gauge(name: string, help: string, values: [Labels, number][]) {
  const lines = [`# HELP ${name} ${help}`, `# TYPE ${name} gauge`];
  for (const [labels, value] of values) lines.push(`${name}${labelText(labels)} ${value}`);
  return lines.join('\n');
}

/**
 * Process-wide metrics. Domain counters are incremented at their code points (payments,
 * OTP, uploads, SOS, flags). Every label value comes from a closed set or a route template.
 */
export const metrics = {
  httpRequests: new Counter('http_requests_total', 'HTTP requests by route template.', [
    'method',
    'route',
    'status_class',
  ]),
  httpDuration: new Histogram(
    'http_request_duration_seconds',
    'HTTP request duration by route template.',
    ['method', 'route'],
    [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  ),
  paymentAttemptsStarted: new Counter(
    'etravel_payment_attempts_started_total',
    'Payment attempts created (demonstration provider until ADR-007).',
  ),
  paymentCallbacks: new Counter(
    'etravel_payment_callbacks_total',
    'Payment attempt outcomes recorded, by outcome (simulator until ADR-007).',
    ['outcome'],
  ),
  paymentCallbackLag: new Histogram(
    'etravel_payment_callback_lag_seconds',
    'Seconds from attempt creation to its recorded outcome.',
    [],
    [1, 5, 15, 30, 60, 120, 300, 600, 1800],
  ),
  otpSends: new Counter('etravel_otp_sends_total', 'One-time codes handed to a sender.', [
    'channel',
  ]),
  uploadsReceived: new Counter(
    'etravel_uploads_received_total',
    'Uploads stored; every upload enters malware scan state PENDING (ADR-023).',
  ),
  sosAlerts: new Counter(
    'etravel_sos_alerts_total',
    'Traveller SOS alert requests, by result (live alerts are off, ADR-043).',
    ['result'],
  ),
  sosDrills: new Counter('etravel_sos_drills_opened_total', 'SOS desk drill cases opened.'),
  flagErrors: new Counter(
    'etravel_flag_resolution_errors_total',
    'Feature flag lookups that failed with an error.',
  ),
  // Background jobs (ADR-096, ADR-098). Counted in the job's own process; see ENGINEERING.md.
  notifyDeliveries: new Counter(
    'etravel_notify_deliveries_total',
    'External notification deliveries settled, by channel and status.',
    ['channel', 'status'],
  ),
  pushDevicesPruned: new Counter(
    'etravel_push_devices_pruned_total',
    'Push devices revoked because a push receipt reported them gone.',
  ),
  jobFailures: new Counter(
    'etravel_job_failures_total',
    'Background job runs that failed, and deliveries that ran out of retries, by job.',
    ['job'],
  ),
};

const startedAt = Date.now();
let loop: ReturnType<typeof monitorEventLoopDelay> | undefined;
function eventLoop() {
  if (!loop) {
    loop = monitorEventLoopDelay({ resolution: 20 });
    loop.enable();
  }
  return loop;
}

let buildCache: { version: string; gitSha: string } | undefined;
/** Version from package.json in the working directory (the image copies it) and GIT_SHA. */
export function buildInfo() {
  if (!buildCache) {
    let version = 'unknown';
    try {
      const parsed = JSON.parse(readFileSync(resolve('package.json'), 'utf8')).version;
      if (typeof parsed === 'string' && /^[0-9A-Za-z.+-]{1,40}$/.test(parsed)) version = parsed;
    } catch {
      // A missing package.json leaves the version unknown.
    }
    const sha = process.env.GIT_SHA ?? '';
    buildCache = { version, gitSha: /^[0-9a-f]{7,40}$/i.test(sha) ? sha.toLowerCase() : 'unknown' };
  }
  return buildCache;
}

/** Prometheus exposition for every metric plus process, event loop and pool gauges. */
export function renderMetrics(pool?: pg.Pool) {
  const memory = process.memoryUsage();
  const lag = eventLoop();
  const build = buildInfo();
  const parts = [
    ...Object.values(metrics).map((m) => m.render()),
    gauge('etravel_build_info', 'Build version and commit.', [
      [{ version: build.version, git_sha: build.gitSha }, 1],
    ]),
    gauge('process_uptime_seconds', 'Seconds since the process started.', [
      [{}, (Date.now() - startedAt) / 1000],
    ]),
    gauge('process_resident_memory_bytes', 'Resident set size.', [[{}, memory.rss]]),
    gauge('nodejs_heap_used_bytes', 'V8 heap used.', [[{}, memory.heapUsed]]),
    gauge('nodejs_eventloop_lag_seconds', 'Event loop delay since the last scrape.', [
      [{ quantile: '0.5' }, lag.percentile(50) / 1e9],
      [{ quantile: '0.99' }, lag.percentile(99) / 1e9],
      [{ quantile: 'max' }, lag.max / 1e9],
    ]),
  ];
  lag.reset();
  if (pool)
    parts.push(
      gauge('db_pool_connections', 'PostgreSQL pool connections by state.', [
        [{ state: 'total' }, pool.totalCount],
        [{ state: 'idle' }, pool.idleCount],
        [{ state: 'waiting' }, pool.waitingCount],
      ]),
    );
  return parts.join('\n') + '\n';
}

// ---------------------------------------------------------------------------------------
// Request context, access log and the metrics endpoint.

type Seen = { role: string; userId: string };
const seen = new WeakMap<object, Seen>();
/**
 * Records the authenticated role and user for the access line. The user id itself is never
 * written: the access line carries a keyed pseudonym of it (ADR-048).
 */
export function noteActor(req: object, role: string, userId: string) {
  seen.set(req, { role, userId });
}

/** Route template for labels: the matched Express route, else a fixed placeholder. */
export function routeTemplate(req: Request, res: Response, path = req.path) {
  const fixed = res.locals?.routeTemplate;
  if (typeof fixed === 'string') return fixed;
  const template = (req.route as { path?: unknown } | undefined)?.path;
  // Nest's not-found handler is a wildcard route (`/api/v1*path`): treat it as unmatched.
  if (typeof template === 'string' && !template.includes('*'))
    return (req.baseUrl ?? '') + template;
  if (!path.startsWith('/api/')) return 'web';
  return 'unmatched';
}

/** Request id, access log line and HTTP metrics for every request. */
export function requestObserver(pseudonym?: (userId: string) => string) {
  eventLoop();
  return (req: Request, res: Response, next: () => void) => {
    const incoming = req.headers['x-request-id'];
    const requestId = isUuid(incoming) ? incoming.toLowerCase() : randomUUID();
    res.setHeader('x-request-id', requestId);
    const start = process.hrtime.bigint(),
      path = req.path; // routing may rewrite req.url later; this never holds the query
    res.once('finish', () => {
      const seconds = Number(process.hrtime.bigint() - start) / 1e9;
      const route = routeTemplate(req, res, path);
      const method = /^[A-Z]{1,10}$/.test(req.method) ? req.method : 'OTHER';
      metrics.httpRequests.inc({
        method,
        route,
        status_class: `${Math.floor(res.statusCode / 100)}xx`,
      });
      metrics.httpDuration.observe({ method, route }, seconds);
      const who = seen.get(req);
      log(res.statusCode >= 500 ? 'error' : 'info', 'http.request', {
        requestId,
        method,
        route,
        // Only an unmatched request needs its path; it never includes the query string.
        path: route === 'unmatched' ? path : undefined,
        status: res.statusCode,
        durationMs: Math.round(seconds * 1000),
        role: who?.role,
        actor: who && pseudonym ? pseudonym(who.userId).slice(0, 16) : undefined,
      });
    });
    next();
  };
}

/** Constant-time comparison of a bearer token against the configured token. */
export function bearerMatches(header: unknown, token: string) {
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const a = createHash('sha256').update(header.slice(7)).digest(),
    b = createHash('sha256').update(token).digest();
  return timingSafeEqual(a, b);
}

/** METRICS_TOKEN must be at least 32 characters; anything shorter disables the endpoint. */
export function metricsToken(value: string | undefined) {
  return value && value.length >= 32 ? value : undefined;
}

/**
 * GET /api/v1/metrics. Disabled (passes through to the normal 404) unless a token is
 * configured; then `Authorization: Bearer <token>` is required.
 */
export function metricsEndpoint(token: string | undefined, pool?: pg.Pool) {
  return (req: Request, res: Response, next: () => void) => {
    if (!token || req.path !== '/api/v1/metrics' || req.method !== 'GET') return next();
    res.locals.routeTemplate = '/api/v1/metrics';
    if (!bearerMatches(req.headers.authorization, token)) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Not authorised.' } });
      return;
    }
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.status(200).send(renderMetrics(pool));
  };
}

let handlersInstalled = false;
/**
 * Logs uncaught exceptions and unhandled rejections (class and code only), then exits
 * with status 1 as Node does by default, so the host restarts the process.
 */
export function installProcessHandlers() {
  if (handlersInstalled) return;
  handlersInstalled = true;
  const fatal = (event: string) => (error: unknown) => {
    log('error', event, { errorClass: errorClass(error), code: errorCode(error) });
    process.exit(1);
  };
  process.on('uncaughtException', fatal('process.uncaught_exception'));
  process.on('unhandledRejection', fatal('process.unhandled_rejection'));
}
