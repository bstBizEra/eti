# eTravel traveller app (Expo / React Native)

Status: milestone M2 (ADR-079, ADR-080, ADR-089, ADR-099), 13 December 2026: one-time-code
sign-in, my trips, buying individual cover (synthetic payment), the encrypted offline ePolicy
wallet with QR, Help, SOS and hospitals. Synthetic demonstration only: nothing this
app shows is insurance coverage (ADR-011).

Native Android/iOS app for **travellers only**: sign-in, my trips, ePolicy wallet with offline QR,
buy individual cover, claims, hospitals and SOS. Officer, agency, insurer, border, hospital and
ministry portals stay on the web (`src/`). Claims are a later milestone.

## M1 features

- **Sign-in** (`src/app/sign-in.tsx`, `src/signIn.ts`): email or phone one-time code on
  `POST /api/v1/auth/native/otp/start` and `/verify`. The tabs redirect to sign-in without an
  unexpired token (`src/auth.tsx`); a 401 or expiry sends the traveller back. Server answers show
  in plain words (wrong or expired code, rate limit, flag off, unavailable, offline). When the API
  returns a development code (non-production API with the development sender), the screen shows
  it labelled "synthetic, not sent" with the ADR-016 note; otherwise nothing is shown.
- **My trips** (Trips tab, `src/trips.ts`): `GET /api/v1/cases`, the list the web traveller app
  uses. Pull to refresh, loading, empty and error states. A trip opens a detail (reference,
  destination, dates, travellers, status and progress steps) from the list already loaded; the
  detail fetches no extra personal data. Simulated payment and insurer steps are shown as
  "Demonstration only", never "Done". Read-only: no buying or paying.
- **Offline wallet** (Wallet tab, `src/walletCache.ts`): `GET /api/v1/wallet`, the cards the web
  offline wallet (ADR-028) shows, saved as one JSON file in the app's document directory
  (`expo-file-system`), encrypted since M2 (see below). Only the fields the card shows are kept (names, trip dates, statuses,
  package and insurer names, the QR token and its printed short reference); never the session
  token, document numbers or birth dates. The file is deleted on every sign-in and sign-out. It
  survives a 401 or the 30-day session expiry (owner decision, 10 Dec 2026): the sign-in screen
  then offers "Open saved ePolicies (offline)", and each card is dropped once its trip has ended
  on the Vientiane calendar. With no network the tab shows the saved copy with an "Offline" notice and
  "Last updated <time>". The QR (`react-native-qrcode-svg` + `react-native-svg`) encodes the web
  verify link `<webUrl>/#verify/<token>`, as the web wallet does; the short reference uses
  `shared/qrRef.ts` with SHA-256 from `expo-crypto`. Every card says "Demonstration · no
  coverage"; a delegated demo issue (`bindAuthority: delegated_demo`) shows the web's delegated
  wording, otherwise the simulator wording.
- **Dates** (`src/dates.ts`): English or Lao month names written out (Intl has no Lao data) on the
  Vientiane clock (UTC+7).
- **Notifications** (`src/app/inbox.tsx`, `src/notifications.ts`): the account's in-app inbox
  (`GET /api/v1/notifications`, mark one or all read, older pages), opened from Trips (with the
  unread count) or by tapping a phone notification. Titles use the web's English text, checked by
  `tests/notifications.test.ts`; unknown kinds show "Update", and only a system reference is shown.
- **Phone notifications** (Profile, `src/push.ts`, ADR-096): off until the traveller turns them on;
  then the app asks permission, gets an Expo push token and registers it
  (`POST /api/v1/notifications/devices`). Turning off or signing out removes it. A push says only
  that there is an update on a reference. Needs `EXPO_PUBLIC_EAS_PROJECT_ID` (an EAS project,
  PENDING); without it the switch says notifications are not available on this build. Remote
  push does not work in Expo Go on Android: use a development build once the EAS project exists.

## M2 features (ADR-099)

- **Buy cover** (`src/app/buy.tsx`, `src/buy.ts`): "Insure a trip" on Trips, or "Continue" on an
  unpaid individual trip. The web's four steps on the same API: trip (free-text destination,
  dates), travellers with the attestation and submit, a demonstration quote (no insurer
  pre-selected, the suggested package preselected) with terms acceptance, then the synthetic
  payment attempt (LaoQR or card) and the demonstration simulator. "Demonstration payment · no
  money moves" on every payment screen; no money moves and no cover is issued (ADR-007/047,
  ADR-011). A paid trip shows in the Wallet.
- **Help** (Help & SOS tab, `src/contacts.ts`, `src/app/help-centre.tsx`): support contacts
  from `GET /api/v1/settings/contacts` (nothing shown until Settings approves them; saved for
  offline), tap-to-call and mailto; the web's help-centre answers (`src/traveller/helpContent.ts`).
- **SOS** (`src/app/sos.tsx`, `src/sos.ts`): the web's SOS. "Not a monitored emergency service",
  emergency numbers as tap-to-call buttons, the group tour-operator note, and "Share my location
  by SMS" (hold about 2 seconds or confirm, one foreground location read with `expo-location`,
  the web's message text from `src/traveller/sosDevice.ts`, sent by the traveller from their
  messages app). No live alert: `sos.live_alert` is off, so nothing is sent to anyone.
- **S9 security** (13 Dec retest): a release build refuses a non-https API URL (`src/api.ts`;
  http only in `__DEV__`). The wallet file is AES-256-GCM under a random key kept in
  expo-secure-store (`src/walletCipher.ts`); a plaintext file from an earlier build is encrypted
  on first read; sign-in and sign-out delete the file and the key.

## Stack

- Expo SDK 59 (`expo@59.0.x`, beta until early January 2027), React Native 0.89, React 19.3, TypeScript strict.
- Expo Router (file-based routes in `src/app/`), tabs: Trips, Wallet, Help & SOS, Profile.
- Noto Sans Lao bundled from `@expo-google-fonts/noto-sans-lao` (regular and bold only), so Lao
  renders offline.
- Standalone npm project: its own `package.json` and `package-lock.json`. The repo root is not an
  npm workspace and its lockfile does not include this app.

## Shared with the web and API

| From                         | Used for                                                             |
| ---------------------------- | -------------------------------------------------------------------- |
| `shared/money.ts`            | Kip formatting (`formatLak`), sample card fixture (`demoPolicy.ts`)  |
| `shared/qrRef.ts`            | Printed short reference under the wallet QR (`shortRefFromHash`)     |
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
  synthetic API from `npm run dev` at the repo root). A release build accepts only an
  `https://` URL; plain http works only in a development build (`__DEV__`). On a phone use the computer's LAN address, for
  example `EXPO_PUBLIC_API_URL=http://192.168.1.20:4180 npx expo start`. The value reaches the app
  as `extra.apiUrl` (`app.config.ts`, read in `src/api.ts`).
- **Web origin for QR links**: `EXPO_PUBLIC_WEB_URL` (default `http://localhost:5180`) becomes
  `extra.webUrl`; the wallet QR encodes `<webUrl>/#verify/<token>`.
- **Sign in locally**: the one-time-code flag (`traveller.signin`) must be on in the local API.
  Codes come only from the development sender: the API returns the code in the start response (never in
  production) and the sign-in screen shows it. No message is sent (ADR-016 PENDING).
- **Expo Go**: `expo-file-system`, `expo-crypto`, `expo-secure-store` and `react-native-svg` are
  part of Expo Go, so Expo Go still works.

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
- **EAS project**: none linked; no `eas.json`, no project id, no secrets in the repo. Phone notifications
  also need it, plus FCM (Android) and APNs (iOS) credentials in EAS (ADR-096).
- **Native sign-in (ADR-080, proposed; owner acceptance PENDING)**: the API client signs in with
  the one-time code on `/api/v1/auth/native/otp/start` and `/verify` and sends the returned token
  as `Authorization: Bearer` (no cookie, no CSRF token). The token is kept only in
  `expo-secure-store` (`src/session.ts`; iOS Keychain this-device-only, Android excluded from Auto
  Backup), lasts 30 days from sign-in, is deleted on any 401 and revoked by `signOut()`. Still
  PENDING: social sign-in through the traveller broker (PKCE, app redirect URI),
  refresh/rotation, push tokens, and a real code gateway (ADR-016) outside local development.
  `expo-secure-store` is part of Expo Go, so Expo Go still works.
- **Offline wallet after the session ends**: DECIDED by the owner on 10 Dec 2026: the saved
  wallet stays readable without a session until each trip ends; sign-out deletes it at once.
- **Wallet file and device backup**: Android sets `allowBackup: false`; iOS keeps the file in
  Caches, which is not backed up (ADR-089). Since M2 the file is ciphertext and its key stays in
  the keystore, so a copied file is unreadable on its own.
- **Real ePolicy**: `ePolicyStatus` is always `NOT_ISSUED` in the synthetic runtime; the wallet
  shows demonstration cards only (ADR-011). Real issuance needs the evidence AGENTS.md lists.
- **Not verified on a device**: M1 is checked by type check, jest unit tests and the headless
  Android export; no emulator, simulator or phone run was done in this environment.
- **Lao wording**: drafts, pending review by a Lao speaker, as on the web (including the Lao
  month abbreviations in `src/dates.ts`).
- Feature flags and settings will come from the API (release rings, ADR-046), never from the bundle.
