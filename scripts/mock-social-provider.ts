/**
 * Mock social sign-in providers for the LOCAL traveller broker proof (ADR-053). Synthetic only:
 * every identity uses a reserved *.invalid address and no real provider is contacted.
 *
 * It imitates the response shapes the traveller broker meets with the real providers:
 * - google: OIDC; userinfo and RS256 ID token carry email and email_verified.
 * - microsoft: Entra ID authorize/token and a Microsoft Graph-like /v1.0/me (id, mail, UPN).
 * - facebook: OAuth 2.0 with no ID token; /me returns id and name, email only when granted.
 * - line: LINE Login v2.1; HS256 ID token signed with the channel secret, /userinfo and /verify.
 * - wechat: Website login (qrconnect, GET token exchange with appid/secret); userinfo returns
 *   openid, sometimes unionid, and never an email.
 *
 * Runs with plain Node 24 (type stripping) inside compose (`mock-social`, profile traveller) or
 * with `npx tsx scripts/mock-social-provider.ts`. Keep it dependency-free and erasable-only TS.
 */
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomBytes,
  sign,
  timingSafeEqual,
} from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const mockProviders = ['google', 'microsoft', 'facebook', 'line', 'wechat'] as const;
export type MockProvider = (typeof mockProviders)[number];

export type MockIdentity = {
  key: string;
  provider: MockProvider;
  label: string;
  /** Upstream identifier: Google/LINE sub, Entra object id, Facebook app-scoped id, WeChat openid. */
  id: string;
  name: string;
  email?: string;
  emailVerified?: boolean;
  /** WeChat only: present when the app belongs to an Open Platform account. */
  unionid?: string;
};

/** Synthetic identities. Three share one address on different providers on purpose. */
export const mockIdentities: MockIdentity[] = [
  {
    key: 'google-alice',
    provider: 'google',
    label: 'Alice (Google, verified email)',
    id: '110000000000000000001',
    name: 'Alice Example',
    email: 'alice@traveller.invalid',
    emailVerified: true,
  },
  {
    key: 'google-shared',
    provider: 'google',
    label: 'Sam (Google, shared address)',
    id: '110000000000000000002',
    name: 'Sam Shared',
    email: 'shared@traveller.invalid',
    emailVerified: true,
  },
  {
    key: 'microsoft-bob',
    provider: 'microsoft',
    label: 'Bob (Microsoft)',
    id: '00000000-0000-4000-8000-0000000000b1',
    name: 'Bob Example',
    email: 'bob@traveller.invalid',
  },
  {
    key: 'microsoft-shared',
    provider: 'microsoft',
    label: 'Sam (Microsoft, shared address)',
    id: '00000000-0000-4000-8000-0000000000b2',
    name: 'Sam Shared',
    email: 'shared@traveller.invalid',
  },
  {
    key: 'facebook-dana',
    provider: 'facebook',
    label: 'Dana (Facebook, email not granted)',
    id: '100000000000000001',
    name: 'Dana Example',
  },
  {
    key: 'facebook-shared',
    provider: 'facebook',
    label: 'Sam (Facebook, shared address)',
    id: '100000000000000002',
    name: 'Sam Shared',
    email: 'shared@traveller.invalid',
  },
  {
    key: 'line-emi',
    provider: 'line',
    label: 'Emi (LINE, email permission granted)',
    id: 'U0000000000000000000000000000e001',
    name: 'Emi Example',
    email: 'emi@traveller.invalid',
  },
  {
    key: 'line-noemail',
    provider: 'line',
    label: 'Ken (LINE, no email permission)',
    id: 'U0000000000000000000000000000e002',
    name: 'Ken Example',
  },
  {
    key: 'wechat-fei',
    provider: 'wechat',
    label: 'Fei (WeChat, unionid)',
    id: 'oMockOpenId000000000000000fei',
    unionid: 'oMockUnionId00000000000000fei',
    name: 'Fei',
  },
  {
    key: 'wechat-openid-only',
    provider: 'wechat',
    label: 'Lin (WeChat, openid only)',
    id: 'oMockOpenId000000000000000lin',
    name: 'Lin',
  },
];

export const b64url = (data: Buffer | string) => Buffer.from(data).toString('base64url');

export function signJwt(
  payload: Record<string, unknown>,
  key:
    | { alg: 'HS256'; secret: string }
    | { alg: 'RS256'; privateKey: Parameters<typeof sign>[2]; kid: string },
) {
  const header =
    key.alg === 'HS256' ? { alg: 'HS256', typ: 'JWT' } : { alg: 'RS256', typ: 'JWT', kid: key.kid };
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const signature =
    key.alg === 'HS256'
      ? createHmac('sha256', key.secret).update(input).digest()
      : sign('sha256', Buffer.from(input), key.privateKey);
  return `${input}.${b64url(signature)}`;
}

/** LINE-style ID token check: HS256 with the channel secret, issuer, audience, expiry, nonce. */
export function verifyLineIdToken(
  token: string,
  {
    channelId,
    channelSecret,
    nonce,
    now = Date.now(),
  }: { channelId: string; channelSecret: string; nonce?: string; now?: number },
) {
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) throw new Error('Malformed ID token.');
  const header = JSON.parse(Buffer.from(h, 'base64url').toString());
  if (header.alg !== 'HS256') throw new Error('Unexpected algorithm.');
  const expected = createHmac('sha256', channelSecret).update(`${h}.${p}`).digest();
  const given = Buffer.from(s, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    throw new Error('Invalid signature.');
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
  if (claims.iss !== 'https://access.line.me') throw new Error('Invalid issuer.');
  if (claims.aud !== channelId) throw new Error('Invalid audience.');
  if (typeof claims.exp !== 'number' || claims.exp * 1000 < now) throw new Error('Expired.');
  if (nonce !== undefined && claims.nonce !== nonce) throw new Error('Invalid nonce.');
  return claims as Record<string, unknown>;
}

const s256 = (verifier: string) => b64url(createHash('sha256').update(verifier).digest());
const same = (a: string, b: string) => {
  const left = Buffer.from(a),
    right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

type Options = {
  /** Origin of the traveller broker; redirect URIs must be its /source/oauth/callback/<slug>/. */
  brokerOrigin?: string;
  /** Browser-facing origin of this mock, used in discovery documents. */
  publicOrigin?: string;
  clients?: Partial<Record<MockProvider, { id: string; secret: string }>>;
  identities?: MockIdentity[];
};
type Transaction = {
  provider: MockProvider;
  clientId: string;
  redirectUri: string;
  state?: string;
  nonce?: string;
  scope: string;
  codeChallenge?: string;
  created: number;
};

/** Builds the mock server; listen() is left to the caller. */
export function createMockSocialServer(options: Options = {}): Server {
  const brokerOrigin = options.brokerOrigin ?? 'https://127.0.0.1:9444';
  const publicOrigin = options.publicOrigin ?? 'http://127.0.0.1:9480';
  const identities = options.identities ?? mockIdentities;
  const clients = Object.fromEntries(
    mockProviders.map((p) => [
      p,
      options.clients?.[p] ?? {
        id: process.env[`TRAVELLER_${p.toUpperCase()}_CLIENT_ID`] || `mock-${p}`,
        secret: process.env[`TRAVELLER_${p.toUpperCase()}_CLIENT_SECRET`] ?? '',
      },
    ]),
  ) as Record<MockProvider, { id: string; secret: string }>;
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = b64url(randomBytes(8));
  const jwks = {
    keys: [{ ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' }],
  };
  const transactions = new Map<string, Transaction>();
  const codes = new Map<string, { tx: Transaction; identity: MockIdentity; expires: number }>();
  const tokens = new Map<
    string,
    { provider: MockProvider; identity: MockIdentity; expires: number }
  >();
  const random = () => b64url(randomBytes(24));

  const send = (
    res: ServerResponse,
    status: number,
    body: unknown,
    headers: Record<string, string> = {},
  ) => {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': typeof body === 'string' ? 'text/html; charset=utf-8' : 'application/json',
      'Cache-Control': 'no-store',
      ...headers,
    });
    res.end(text);
  };
  const oauthError = (res: ServerResponse, error: string, status = 400) =>
    send(res, status, { error, error_description: `Mock provider: ${error}.` });
  const readBody = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString();
    return new URLSearchParams(
      (req.headers['content-type'] ?? '').includes('application/json')
        ? Object.entries(JSON.parse(raw || '{}')).map(([k, v]) => [k, String(v)])
        : raw,
    );
  };

  function authorize(provider: MockProvider, url: URL, req: IncomingMessage, res: ServerResponse) {
    const q = url.searchParams;
    // WeChat names the client "appid"; the generic broker source sends client_id.
    const clientId = q.get('client_id') ?? (provider === 'wechat' ? q.get('appid') : null);
    const redirectUri = q.get('redirect_uri') ?? '';
    if (clientId !== clients[provider].id) return oauthError(res, 'unauthorized_client');
    if (redirectUri !== `${brokerOrigin}/source/oauth/callback/${provider}/`)
      return oauthError(res, 'invalid_redirect_uri');
    if (q.get('response_type') !== 'code') return oauthError(res, 'unsupported_response_type');
    const method = q.get('code_challenge_method');
    if (q.get('code_challenge') && method !== 'S256')
      return oauthError(res, 'invalid_request: only S256 PKCE');
    const tx = random();
    transactions.set(tx, {
      provider,
      clientId,
      redirectUri,
      state: q.get('state') ?? undefined,
      nonce: q.get('nonce') ?? undefined,
      scope: q.get('scope') ?? '',
      codeChallenge: q.get('code_challenge') ?? undefined,
      created: Date.now(),
    });
    const choices = identities.filter((i) => i.provider === provider);
    if ((req.headers.accept ?? '').includes('application/json'))
      return send(res, 200, {
        provider,
        tx,
        consent: `${publicOrigin}/${provider}/consent?tx=${tx}`,
        identities: choices.map(({ key, label }) => ({ key, label })),
      });
    const links = choices
      .map(
        (i) =>
          `<li><a href="/${provider}/consent?tx=${tx}&amp;identity=${i.key}">${i.label}</a></li>`,
      )
      .join('');
    return send(
      res,
      200,
      `<!doctype html><title>Mock ${provider} sign-in</title><h1>Mock ${provider} (local, synthetic)</h1><ul>${links}<li><a href="/${provider}/consent?tx=${tx}&amp;identity=cancel">Cancel</a></li></ul>`,
    );
  }

  function consent(provider: MockProvider, url: URL, res: ServerResponse) {
    const tx = transactions.get(url.searchParams.get('tx') ?? '');
    transactions.delete(url.searchParams.get('tx') ?? '');
    if (!tx || tx.provider !== provider || Date.now() - tx.created > 300_000)
      return oauthError(res, 'invalid_transaction');
    const back = new URL(tx.redirectUri);
    if (tx.state) back.searchParams.set('state', tx.state);
    const identity = identities.find(
      (i) => i.provider === provider && i.key === url.searchParams.get('identity'),
    );
    if (!identity) back.searchParams.set('error', 'access_denied');
    else {
      const code = random();
      codes.set(code, { tx, identity, expires: Date.now() + 60_000 });
      back.searchParams.set('code', code);
    }
    return send(res, 302, '', { Location: back.href });
  }

  /** Client authentication: HTTP Basic, form body, or WeChat's appid/secret query. */
  function clientOf(provider: MockProvider, req: IncomingMessage, params: URLSearchParams) {
    let id = params.get('client_id') ?? params.get('appid') ?? '';
    let secret = params.get('client_secret') ?? params.get('secret') ?? '';
    const basic = /^Basic (.+)$/i.exec(req.headers.authorization ?? '');
    if (basic) {
      const decoded = Buffer.from(basic[1], 'base64').toString();
      const colon = decoded.indexOf(':');
      id = decodeURIComponent(decoded.slice(0, colon));
      secret = decodeURIComponent(decoded.slice(colon + 1));
    }
    const client = clients[provider];
    return !!client.secret && id === client.id && same(secret, client.secret);
  }

  async function token(
    provider: MockProvider,
    url: URL,
    req: IncomingMessage,
    res: ServerResponse,
  ) {
    const params = req.method === 'POST' ? await readBody(req) : url.searchParams;
    for (const [k, v] of url.searchParams) if (!params.has(k)) params.set(k, v);
    // WeChat answers errors with HTTP 200 and errcode/errmsg.
    const fail = (error: string) =>
      provider === 'wechat'
        ? send(res, 200, { errcode: 40029, errmsg: error })
        : oauthError(res, error);
    if (!clientOf(provider, req, params)) return fail('invalid_client');
    if (params.get('grant_type') !== 'authorization_code') return fail('unsupported_grant_type');
    const entry = codes.get(params.get('code') ?? '');
    codes.delete(params.get('code') ?? '');
    if (!entry || entry.expires < Date.now() || entry.tx.provider !== provider)
      return fail('invalid_grant');
    if (provider !== 'wechat' && params.get('redirect_uri') !== entry.tx.redirectUri)
      return fail('invalid_grant: redirect_uri');
    if (
      entry.tx.codeChallenge &&
      s256(params.get('code_verifier') ?? '') !== entry.tx.codeChallenge
    )
      return fail('invalid_grant: code_verifier');
    const accessToken = random();
    const { identity, tx } = entry;
    tokens.set(accessToken, { provider, identity, expires: Date.now() + 600_000 });
    const now = Math.floor(Date.now() / 1000);
    switch (provider) {
      case 'google':
        return send(res, 200, {
          access_token: accessToken,
          token_type: 'Bearer',
          expires_in: 3599,
          scope: tx.scope,
          id_token: signJwt(
            {
              iss: publicOrigin + '/google',
              aud: tx.clientId,
              sub: identity.id,
              email: identity.email,
              email_verified: identity.emailVerified === true,
              name: identity.name,
              iat: now,
              exp: now + 3600,
              ...(tx.nonce ? { nonce: tx.nonce } : {}),
            },
            { alg: 'RS256', privateKey, kid },
          ),
        });
      case 'microsoft':
        return send(res, 200, {
          token_type: 'Bearer',
          scope: tx.scope,
          expires_in: 3599,
          access_token: accessToken,
          id_token: signJwt(
            {
              iss: publicOrigin + '/microsoft/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0',
              aud: tx.clientId,
              sub: b64url(
                createHash('sha256')
                  .update(tx.clientId + identity.id)
                  .digest(),
              ),
              oid: identity.id,
              tid: '9188040d-6c67-4c5b-b112-36a304b66dad',
              name: identity.name,
              preferred_username: identity.email,
              iat: now,
              exp: now + 3600,
              ...(tx.nonce ? { nonce: tx.nonce } : {}),
            },
            { alg: 'RS256', privateKey, kid },
          ),
        });
      case 'facebook':
        // No ID token in the classic Facebook Login code flow.
        return send(res, 200, {
          access_token: accessToken,
          token_type: 'bearer',
          expires_in: 5183944,
        });
      case 'line': {
        const scopes = tx.scope.split(/[ +]/);
        return send(res, 200, {
          access_token: accessToken,
          token_type: 'Bearer',
          refresh_token: random(),
          expires_in: 2592000,
          scope: tx.scope,
          id_token: signJwt(
            {
              iss: 'https://access.line.me',
              sub: identity.id,
              aud: tx.clientId,
              exp: now + 3600,
              iat: now,
              amr: ['linesso'],
              name: identity.name,
              picture: 'https://profile.line-scdn.invalid/mock',
              ...(tx.nonce ? { nonce: tx.nonce } : {}),
              ...(scopes.includes('email') && identity.email ? { email: identity.email } : {}),
            },
            { alg: 'HS256', secret: clients.line.secret },
          ),
        });
      }
      case 'wechat':
        return send(res, 200, {
          access_token: accessToken,
          // Broker adapter only: the generic OAuth source needs token_type; real WeChat (GET with
          // appid/secret) sends none.
          ...(req.method === 'POST' ? { token_type: 'Bearer' } : {}),
          expires_in: 7200,
          refresh_token: random(),
          openid: identity.id,
          scope: 'snsapi_login',
          ...(identity.unionid ? { unionid: identity.unionid } : {}),
        });
    }
  }

  function profile(provider: MockProvider, url: URL, req: IncomingMessage, res: ServerResponse) {
    const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const presented = bearer ?? url.searchParams.get('access_token') ?? '';
    const entry = tokens.get(presented);
    if (!entry || entry.expires < Date.now() || entry.provider !== provider)
      return provider === 'wechat'
        ? send(res, 200, { errcode: 40001, errmsg: 'invalid credential' })
        : send(res, 401, { error: 'invalid_token' });
    const i = entry.identity;
    switch (provider) {
      case 'google':
        return send(res, 200, {
          sub: i.id,
          name: i.name,
          given_name: i.name.split(' ')[0],
          picture: 'https://lh3.googleusercontent.invalid/mock',
          email: i.email,
          email_verified: i.emailVerified === true,
        });
      case 'microsoft':
        return send(res, 200, {
          '@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#users/$entity',
          id: i.id,
          displayName: i.name,
          mail: i.email ?? null,
          userPrincipalName: i.email ?? `${i.id}@mock.onmicrosoft.invalid`,
        });
      case 'facebook': {
        const fields = (url.searchParams.get('fields') ?? 'id,name').split(',');
        return send(res, 200, {
          id: i.id,
          ...(fields.includes('name') ? { name: i.name } : {}),
          ...(fields.includes('email') && i.email ? { email: i.email } : {}),
        });
      }
      case 'line':
        return send(res, 200, {
          sub: i.id,
          name: i.name,
          picture: 'https://profile.line-scdn.invalid/mock',
        });
      case 'wechat': {
        const openid = url.searchParams.get('openid');
        if (!bearer && openid !== i.id)
          return send(res, 200, { errcode: 40003, errmsg: 'invalid openid' });
        return send(res, 200, {
          openid: i.id,
          nickname: i.name,
          sex: 0,
          province: '',
          city: '',
          country: '',
          headimgurl: '',
          privilege: [],
          ...(i.unionid ? { unionid: i.unionid } : {}),
          // Broker adapter only: the generic OAuth source reads `sub` or `id`, so the mock adds
          // `id` with the built-in WeChat source rule (unionid, else openid). Real WeChat does not.
          ...(bearer ? { id: i.unionid ?? i.id } : {}),
        });
      }
    }
  }

  const routes: [
    RegExp,
    MockProvider,
    'authorize' | 'token' | 'profile' | 'consent' | 'jwks' | 'verify' | 'discovery',
  ][] = [
    [/^\/google\/o\/oauth2\/v2\/auth$/, 'google', 'authorize'],
    [/^\/google\/token$/, 'google', 'token'],
    [/^\/google\/v1\/userinfo$/, 'google', 'profile'],
    [/^\/google\/oauth2\/v3\/certs$/, 'google', 'jwks'],
    [/^\/google\/\.well-known\/openid-configuration$/, 'google', 'discovery'],
    [/^\/microsoft\/common\/oauth2\/v2\.0\/authorize$/, 'microsoft', 'authorize'],
    [/^\/microsoft\/common\/oauth2\/v2\.0\/token$/, 'microsoft', 'token'],
    [/^\/microsoft\/common\/discovery\/v2\.0\/keys$/, 'microsoft', 'jwks'],
    [/^\/microsoft\/v1\.0\/me$/, 'microsoft', 'profile'],
    [/^\/facebook\/v19\.0\/dialog\/oauth$/, 'facebook', 'authorize'],
    [/^\/facebook\/v19\.0\/oauth\/access_token$/, 'facebook', 'token'],
    [/^\/facebook\/v19\.0\/me$/, 'facebook', 'profile'],
    [/^\/line\/oauth2\/v2\.1\/authorize$/, 'line', 'authorize'],
    [/^\/line\/oauth2\/v2\.1\/token$/, 'line', 'token'],
    [/^\/line\/oauth2\/v2\.1\/userinfo$/, 'line', 'profile'],
    [/^\/line\/oauth2\/v2\.1\/verify$/, 'line', 'verify'],
    [/^\/wechat\/connect\/qrconnect$/, 'wechat', 'authorize'],
    [/^\/wechat\/sns\/oauth2\/access_token$/, 'wechat', 'token'],
    [/^\/wechat\/sns\/userinfo$/, 'wechat', 'profile'],
  ];

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', publicOrigin);
      if (url.pathname === '/health') return send(res, 200, { status: 'ok' });
      const consentMatch = /^\/(google|microsoft|facebook|line|wechat)\/consent$/.exec(
        url.pathname,
      );
      if (consentMatch) return consent(consentMatch[1] as MockProvider, url, res);
      const route = routes.find(([pattern]) => pattern.test(url.pathname));
      if (!route) return send(res, 404, { error: 'not_found' });
      const [, provider, kind] = route;
      switch (kind) {
        case 'authorize':
          return authorize(provider, url, req, res);
        case 'token':
          return await token(provider, url, req, res);
        case 'profile':
          return profile(provider, url, req, res);
        case 'jwks':
          return send(res, 200, jwks);
        case 'discovery':
          return send(res, 200, {
            issuer: publicOrigin + '/google',
            authorization_endpoint: publicOrigin + '/google/o/oauth2/v2/auth',
            token_endpoint: publicOrigin + '/google/token',
            userinfo_endpoint: publicOrigin + '/google/v1/userinfo',
            jwks_uri: publicOrigin + '/google/oauth2/v3/certs',
            code_challenge_methods_supported: ['S256'],
            id_token_signing_alg_values_supported: ['RS256'],
          });
        case 'verify': {
          const body = await readBody(req);
          try {
            return send(
              res,
              200,
              verifyLineIdToken(body.get('id_token') ?? '', {
                channelId: body.get('client_id') ?? '',
                channelSecret: body.get('client_id') === clients.line.id ? clients.line.secret : '',
                nonce: body.get('nonce') ?? undefined,
              }),
            );
          } catch (error) {
            return send(res, 400, {
              error: 'invalid_request',
              error_description: (error as Error).message,
            });
          }
        }
      }
    } catch {
      if (!res.headersSent) send(res, 500, { error: 'server_error' });
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  for (const p of mockProviders)
    if (!process.env[`TRAVELLER_${p.toUpperCase()}_CLIENT_SECRET`])
      throw new Error(
        `TRAVELLER_${p.toUpperCase()}_CLIENT_SECRET is not set: run npm run identity:init.`,
      );
  const port = Number(process.env.MOCK_SOCIAL_PORT ?? 9480);
  const host = process.env.MOCK_SOCIAL_HOST ?? '127.0.0.1';
  createMockSocialServer({
    brokerOrigin: process.env.MOCK_SOCIAL_BROKER_ORIGIN,
    publicOrigin: process.env.MOCK_SOCIAL_PUBLIC_ORIGIN,
  }).listen(port, host, () => console.log(`Mock social providers (synthetic) on ${host}:${port}`));
}
