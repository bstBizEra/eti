# eTravel Insurance — Live Demo Run Sheet (26 Nov 2026, 14:00 Vientiane)

Synthetic local demonstration on this laptop. **No real insurance coverage, payment, insurer bind, ministry approval or TeleTour permit is created.** Every quote, payment, bind and QR status in this walkthrough is simulated (ADR-011 issuance guard stays on).

## 1. Start (allow 3 minutes, do it by 13:45)

Open PowerShell in `D:\bst_AgentsWorkspace\Projects\etravel_eti`. `npm`/`git` are not on this machine's PATH, so put the bundled Node first:

```powershell
$R="C:\Users\Administrator\.cache\codex-runtimes\codex-primary-runtime\dependencies"; $env:Path="$R\node\bin;$R\native\git\cmd;$env:Path"; $env:PG_BIN="D:\bst_AgentsWorkspace\Tools\postgresql-17.11\bin"
```

1. Database (keeps existing records): `node node_modules/tsx/dist/cli.mjs scripts/database.ts setup`
   - If it says `ECONNREFUSED 127.0.0.1:55438`, start PostgreSQL first:
     `& "$env:PG_BIN\pg_ctl.exe" -D .local\postgres -l .local\postgres.log -o "-h 127.0.0.1 -p 55438" -w start` then rerun setup.
2. App (leave this window open): `node scripts/dev.mjs`
3. Check: web <http://127.0.0.1:5180> shows "Welcome to eTravel"; API <http://127.0.0.1:4180/api/v1/health/ready> returns `{"status":"ok"}`.

Stop: `Ctrl+C` in the dev window; database: `& "$env:PG_BIN\pg_ctl.exe" -D .local\postgres -m fast -w stop`.

Use Chrome at 100–125% zoom. Sign in by picking an account from **Choose a demonstration account**; switch later with the account selector top-right. **Go to Overview before switching account** (switching while on a QR verification page shows a not-found message for the new account).

## 2. Staged data (already loaded)

| Account | Case (find by trip name; references change after a reset) | Stage |
|---|---|---|
| Mali · traveller | Luang Prabang (individual) | Demo complete, workflow record downloadable |
| Sone · tour operator | Vientiane – Vang Vieng tour (4 travellers) | Paid (simulated); TeleTour submitted, **awaiting tourism review** |
| Sone · tour operator | Luang Prabang heritage tour (6 travellers) | Tourism + security approved, demo bound, **QR per traveller** |
| Sone · tour operator | Southern Laos – Champasak tour (3 travellers) | Tourism approved, **awaiting security review** |

Roster file for the live import: `docs/demo/demo-roster.xlsx` (8 synthetic travellers, 4-column template).

## 3. Script (about 18 minutes)

### 0. Opening (1 min) — screenshot 01
Problem today: travel insurance, tour contracts and ministry checks run on paper and separate channels. eTravel gives one shared trip record, with **separate, independent statuses** for insurance, payment, insurer response and TeleTour review. Point at the yellow banner: synthetic demo.

### A. Individual traveller buys cover (4 min) — screenshots 02–07
1. Pick **Mali · traveller** → Overview (02).
2. **Start an application** → Destination: Province **ວຽງຈັນ · Vientiane**, District **ວັງວຽງ · Vangvieng** (no free-text destination; the trip is named "Vangvieng, Vientiane") → Planned entry · Border of Access: pick the first checkpoint (03) → **Continue to cover & travellers**.
3. Gold is pre-selected (common package). **Add traveller** → Full name, Date of birth `1990-01-01`, Travel document number `DEMO-LIVE-001` → **Save draft** → green "passes the application checks" (04).
4. Tick **I have checked the traveller details** → **Submit frozen version** ("the submitted version is immutable").
5. **Get demonstration quote** → tick **I confirm the listed travellers** → **Accept demonstration terms** (05).
6. Choose **Lao QR** → **Create demonstration payment** (06) → **Simulate successful payment** → **Run demonstration bind** → **Demo complete** (07). Optional: **Download workflow record** (JSON marked `noCoverage: true`).
- Talking point: payment success alone does not issue cover; the selected insurer's bind is a separate authority. Traveller QR cards are produced for group trips (next section); the individual flow ends with the workflow record.

### B. Tour agency group (5 min) — screenshots 09–11b
1. Switch to **Sone · tour operator** (09).
2. **Start an application** (Overview) → "Create a group trip" → **Continue to cover & travellers**.
3. Destination: Province **ຈຳປາສັກ · Champasak**, District **ປາກຊ່ອງ · Pakxong** (Bolaven Plateau) → **Import a CSV or XLSX manifest** → choose `docs/demo/demo-roster.xlsx` → **Preview manifest** → "8 valid rows · 0 errors" (10) → **Replace draft manifest with these rows** → **Save draft** (10b).
   - Point out: rows are validated in the browser; error rows are listed and downloadable without exposing document numbers.
4. Open the staged **Vientiane – Vang Vieng tour** → shows "paid" and TeleTour version 1 under review (11b). Sidebar **Tele Tour Contract** shows the frozen plan: itinerary, guide/company/vehicle licences, entry/exit borders (11).
- Talking point: one roster feeds both insurance and TeleTour; a changed roster creates a new snapshot and needs a fresh review.

### C. Ministry officer review (4 min) — screenshots 12–15
1. Overview → switch to **Noy · tourism reviewer** → Tourism review desk (12). Type the Vang Vieng case reference (from Sone's list) or pick it from the queue → **Find assigned case** → open it.
2. Officer sees itinerary, licences and borders, **not raw ID numbers** (13). Under Outcome, nothing is pre-selected: choose **Approve demonstration** (each card states what it does) → Reason `Itinerary and licences checked` → **Review decision** → the check step repeats outcome, consequence and reason → **Record decision for version 1**. (To show a return instead: choose **Request correction**. **Change decision** goes back without losing the reason.)
3. Overview → switch to **Kham · security reviewer** → Security review desk (14) → same case → **Approve demonstration** → Reason → **Review decision** → **Record decision for version 1**. Security cannot decide before tourism.
   - Talking point: an officer can never approve by accident; there is no default outcome and every decision is confirmed against its consequence before it becomes permanent.
   - Shortcut if short on time: use the staged **Champasak** case, already tourism-approved, for the security step.
4. Switch to **Sone** → open Vang Vieng → **Run demonstration bind** → **Demo complete** + one QR per traveller (15).
- Talking point: ministry approval, payment and insurer bind are independent; none can be skipped or inferred. Point at the **Where each part stands** panel on the case: insurance, payment, insurer and TeleTour each show their own status, source and next step.

### D. Insurer portal (1.5 min) — screenshot 16
Overview → switch to **Insurer A · demo portal** → Insurer pre-review queue: only cases assigned to Insurer A, summary only (no traveller identity data). Switch to Insurer B to show isolation (its queue does not show A's cases).

### E. QR verification (1.5 min) — screenshots 08, 19, 20
As **Sone**, open **Luang Prabang heritage tour** (or the case just bound) → click a traveller QR link → Traveller verification: Insurance status "demo confirmed" and TeleTour status "Demo approved", shown separately, with "No real coverage or permit" (08).

### F. Lao + phone (1 min) — screenshots 17–20
Click **ພາສາລາວ** (Toggle Lao navigation preview) top-right → navigation in Lao (17); click again to return. Phone: Chrome DevTools (`F12` → device toolbar, iPhone) or show screenshots 18–20.

### Close (1 min)
Recap value, then the boundary statement below.

## 4. Talking points by audience

- **MoCT (tourism):** one assigned review desk per case; immutable decisions; stale approvals never reused after a roster/itinerary change; licence evidence in one place.
- **MoPS (security):** roster visibility without raw document numbers; staged review after tourism; per-traveller QR to check status at borders/checkpoints.
- **MoF (insurance policy framework):** one centrally governed package (Gold/Platinum) with common terms across participating insurers; rates shown are proposed demonstration rates only.
- **Insurers:** scoped pre-review queue; insurer bind remains the insurer's authority; eTravel is the intended ePolicy issuer/publisher once delegation is evidenced.
- **Agencies:** bulk XLSX roster import, one roster for insurance + TeleTour, clear statuses, fewer trips to offices.
- **Travellers:** mobile-first purchase in minutes, Lao QR payment option, one QR showing insurance and permit status.

## 5. Honest boundary statement (read aloud)

> "Everything you saw is a local demonstration with synthetic data. No real insurance policy, payment, insurer confirmation, ministry approval or TeleTour permit was created. Live issuance needs confirmed ministry authority, an approved package and rate version, insurer delegation, and real payment and insurer integrations — those are the next decisions we are asking for."

## 6. Recovery plan

| Symptom | Action |
|---|---|
| Page blank / "Loading…" stuck | Reload the browser tab (F5). |
| "Your session has expired" | Reload, pick the account again (happens after a data reset). |
| Web or API not responding | `Ctrl+C` the dev window, rerun `node scripts/dev.mjs` (after the PATH line). |
| `ECONNREFUSED 127.0.0.1:55438` | Start PostgreSQL with the `pg_ctl ... start` command in §1. |
| Staged cases used up / messy | `powershell -ExecutionPolicy Bypass -File docs\demo\reset-demo.ps1` (dev servers running). It backs up the current DB to `.local\backups\` first, restores the empty baseline, and reseeds §2. Then reload and sign in again. |
| Anything else | Switch to the screenshots in `docs/demo/screenshots/` (numbered in script order) and narrate. |

Tools in `docs/demo/`: `demo-seed.mjs` (staged cases), `reset-demo.ps1`, `capture-screenshots.mjs` (re-walks all journeys and recaptures screenshots; run a reset afterwards), `make-demo-roster.mjs` (rebuilds the XLSX).

## 7. Known quirks (not blockers)

- A paid group still awaiting review shows the header badge "Ready for a quote"; the payment and TeleTour panels below show the real stage.
- Individual trips have no traveller QR card by design (QR cards are group-only); use a group case to show QR verification.
- Browser console shows a 404 for `favicon.ico` and a 401 for `/api/v1/me` before sign-in; both harmless.
- Lao is a partial navigation preview, not a full translation.