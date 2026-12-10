# eTravel traveller app (Expo / React Native)

Status: milestone M0 skeleton (ADR-079) plus M1 sign-in groundwork (bearer API client, ADR-080),
10 December 2026. Synthetic demonstration only: nothing this app shows is insurance coverage
(ADR-011).

Native Android/iOS app for **travellers only**: sign-in, my trips, ePolicy wallet with offline QR,
buy individual cover, claims, hospitals and SOS. Officer, agency, insurer, border, hospital and
ministry portals stay on the web (`src/`). This milestone has the structure and placeholders, not
the features.

## Stack

- Expo SDK 58 (`expo@58.1.x`), React Native 0.88, React 19.3, TypeScript strict.
- Expo Router (file-based routes in `src/app/`), tabs: Trips, Wallet, Help & SOS, Profile.
- Noto Sans Lao bundled from `@expo-google-fonts/noto-sans-lao` (regular and bold only), so Lao
  renders offline.
- Standalone npm project: its own `package.json` and `package-lock.json`. The repo root is not an
  npm workspace and its lockfile does not include this app.

## Shared with the web and API

| From                         | Used for                                                             |
| ---------------------------- | -------------------------------------------------------------------- |
| `shared/money.ts`            | Kip formatting (`formatLak`) on the sample ePolicy card              |
| `shared/qrRef.ts`            | Printed short reference (`parseShortRef`, `formatShortRef`)          |
| `shared/emergencyNumbers.ts` | Help & SOS numbers, `tel:` links and "Pending Ministry confirmation" |
| `src/i18n.lo.ts`             | Lao drafts, keyed by the English text as on the web                  |

`metro.config.js` adds `../shared` and `../src` to Metro's `watchFolders` and resolves packages
from `mobile/node_modules` (CI installs only `mobile/`). Import only pure modules from `../shared`:
modules that import `zod` or Node-only packages need those packages added here first and a check
that they bundle for React Native. Colours follow the `DESIGN.md` tokens (`src/theme.ts`).

## Run

Node.js 24. From `mobile/`:

```sh
npm ci
npx expo start            # QR for Expo Go on a phone, or press a / i for an emulator/simulator
```

- **Expo Go**: works for this skeleton (no custom native code). Scan the QR on the same network.
- **Development build**: needed once native modules outside Expo Go are added (`npx expo run:android`
  / `npx expo run:ios` locally; no EAS project is linked yet).
- **API**: set `EXPO_PUBLIC_API_URL` before `npx expo start` (default `http://localhost:4180`, the
  synthetic API from `npm run dev` at the repo root). On a phone use the computer's LAN address, for
  example `EXPO_PUBLIC_API_URL=http://192.168.1.20:4180 npx expo start`. The value reaches the app
  as `extra.apiUrl` (`app.config.ts`, read in `src/api.ts`).

## Checks

```sh
npm run typecheck         # tsc --noEmit, strict
npm test                  # jest-expo unit tests (src/__tests__)
npm run export:android    # headless Android JS bundle into dist/ (no native build)
npm run doctor            # expo-doctor; two of its checks need the Expo API online
```

CI runs `npm ci`, typecheck, test, the Android export and `npm audit --omit=dev --audit-level=high`
in the `mobile` job of `.github/workflows/ci.yml`.

## PENDING (owner)

- **Store accounts and publisher**: Apple Developer and Google Play accounts, legal publisher name.
- **Bundle id / package name**: `la.etravel.traveller.dev` is a placeholder; the final id depends on
  the publisher and the domain the owner chooses.
- **EAS project**: none linked; no `eas.json`, no project id, no secrets in the repo.
- **Native sign-in (ADR-080, proposed; owner acceptance PENDING)**: the API client signs in with
  the one-time code on `/api/v1/auth/native/otp/start` and `/verify` and sends the returned token
  as `Authorization: Bearer` (no cookie, no CSRF token). The token is kept only in
  `expo-secure-store` (`src/session.ts`; iOS Keychain this-device-only, Android excluded from Auto
  Backup), lasts 30 days from sign-in, is deleted on any 401 and revoked by `signOut()`. No sign-in
  screen yet. Still PENDING: social sign-in through the traveller broker (PKCE, app redirect URI),
  refresh/rotation, push tokens, and a real code gateway (ADR-016) outside local development.
  `expo-secure-store` is part of Expo Go, so Expo Go still works.
- **Lao wording**: drafts, pending review by a Lao speaker, as on the web.
- Feature flags and settings will come from the API (release rings, ADR-046), never from the bundle.
