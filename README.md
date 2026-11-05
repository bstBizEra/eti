# eTravel Insurance Platform

Standalone customer and officer web application for individual travel and group tours. Built with React, NestJS and PostgreSQL. The local environment uses synthetic accounts and explicit payment/insurer simulation. It creates no real insurance coverage or official ministry decisions.

Target operating model: a Lao government travel service led by the Ministry of Culture and Tourism and Ministry of Public Security, using a Ministry of Finance governed central insurance package with common coverage terms. eTravel intends to issue the ePolicy after authoritative bind; the traveller's selected insurer bears the risk. The governing instruments, approved terms and issuance delegation remain pending (see [ADR-011](docs/Decision_Register.md)).

Local demonstration: register an individual or agency account, complete a synthetic KYC exercise and profile, then enter a trip and up to 10,000 travellers manually or through a bounded CSV/XLSX import. Choose a proposed Gold or Platinum package and placeholder insurer, select a simulated payment method, and run a synthetic insurer bind. An eligible case can create a watermarked sample insurance PDF and verification QR. These outputs provide no coverage.

Group demonstration: start with insurance or a separate versioned TeleTour plan using one shared roster. TeleTour can finish with **no insurance purchase**. Tourism and security officers decide in either order on the same submitted snapshot, then each records a separate local endorsement. Both endorsements allow one watermarked joint Telex sample PDF. A group insurance sample additionally requires matching joint Telex, simulated payment and bind. None of these actions establishes an official authorization or ministry delegation.

## Run locally

Requires Node.js 24 and PostgreSQL 17 binaries. Windows setup detects the Laragon PostgreSQL installation; set `PG_BIN` for another installation.

```powershell
npm ci
npm run db:setup
npm run dev
```

Open [http://127.0.0.1:5180](http://127.0.0.1:5180). Choose a labelled demonstration account or use the local registration exercise. Mali is an individual purchaser, Sone a tour operator, Noy a tourism reviewer and Kham a security reviewer; the insurer accounts show only their scoped synthetic work. Use the workspace selector when an account has several contexts. New local registrations are session-only and cannot be reopened after sign-out or the eight-hour session expiry; seeded demonstration accounts remain available for repeat visits. The isolated database listens only on `127.0.0.1:55438`; setup generates local credentials and an encryption key in ignored `.env`. Re-running setup preserves records. Stop the web/API process and run `npm run db:stop` after the demonstration.

## Verify

```powershell
npm run verify
npx playwright install chromium
npm run test:browser
npm run db:restore-drill
npm run db:restore-drill:synthetic
npm run format:check
npm run bench:local -- 30 60
```

API tests use disposable local databases and synthetic fixtures. Browser checks cover registration/KYC, individual payment and sample insurance, Telex-only parallel review and joint sample, imports, amendments, authorization boundaries, workspace switching and sign-out on desktop and phone viewports, including automated accessibility checks. The synthetic restore drill seeds a disposable source and verifies migration and owner isolation after restoring it; the original restore command checks the quiescent isolated local source. Both remove only their own temporary restore database and fail if source table data changes during the drill. The optional benchmark takes requests per second (1–90) and duration in seconds (1–900), uses another disposable database and reports only a local synthetic read/draft-write mix; it does not prove the full TRD load target. A hard process kill can leave a disposable database behind, so inspect any `etravel_check_*` database before removing it. Lao navigation is a labelled preview; forms remain English. CI provisions a disposable PostgreSQL service. Tests do not establish partner certification or production acceptance.

## Implementation

- `server/`: identity, sessions, tenant/object authorization, encrypted applications, review, quotes and demonstration fulfilment.
- `server/migrations/`: versioned database migrations, RLS and immutable records.
- `src/`: responsive customer and officer experience, with locally served Inter and Lao fonts.
- `shared/`: validated application contracts and clearly synthetic catalogue.
- `tests/`: domain, PostgreSQL/API and browser scenarios.
- [Engineering plan and production gaps](docs/ENGINEERING.md), [local UI audit](docs/audit.md), [decisions](docs/Decision_Register.md), [product reference register](docs/Document_Register.md).

## Production deployment

Build with `npm run build`, migrate with `node dist/server/migrate.js` using a separate migration identity, then start `node dist/server/main.js`. A Dockerfile packages the same commands; image execution requires a container runtime.

Production startup requires `NODE_ENV=production`, HTTPS `APP_ORIGIN`, a non-privileged `DATABASE_URL` with `sslmode=verify-full`, a stable 32-byte base64 encryption key, `DEV_LOGIN=false`, and configured `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI`. The issuer must use HTTPS; the callback must be at `APP_ORIGIN/api/v1/auth/callback`. Provision memberships server-side; signing in never self-assigns an operator or agency role. Runtime credentials must be granted `etravel_runtime`, without superuser, bypass-RLS or ownership privileges.

Hosting, partner products, ministry authority, payment settlement, insurer binding, private document storage/scanning, retention and operational acceptance remain unconfigured. Production has no synthetic catalogue or simulation endpoints. Complete the remaining requirements in `docs/ENGINEERING.md` before launch.
