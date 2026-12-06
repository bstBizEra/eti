# Lao on the broker pages

authentik 2026.11.0 has no Lao interface. Until it does, the local broker shows Lao on
the four eTI flow pages (`eti-authentication`, `eti-enrollment`, `eti-recovery`,
`eti-invalidation`) like this:

1. Caddy (`../../Caddyfile`) serves each of those pages through `flow-page.html`, which
   fetches authentik's page and adds one same-origin script, `/eti-brand/i18n/lo.js`.
   authentik's security headers are set again on that response.
2. `lo.js` adds **ລາວ** to authentik's language menu. When Lao is chosen (from the menu,
   from eTI's sign-in link `ui_locales=lo`, or from a browser set to Lao), it keeps
   authentik in English and swaps every text that exactly matches an `en` entry of
   `lo.json` for its `lo` text. Text it does not know stays English. The choice is kept
   in the browser (`localStorage` key `eti.broker.lang`).
3. Sign-in logic, flows, stages and secrets are unchanged. Remove the `@eti_flow_page`
   block from the Caddyfile and English pages return as before.

## Review before real use

Every entry in `lo.json` has `"review": true`: the Lao is a draft and needs a native Lao
speaker to check it. Entries with `"source": "eti:<key>"` reuse eTI's own Lao from
`src/i18n.lo.ts` (the test fails if the two differ); `"source": "new"` was written for
these pages. After review, set `review` to `false` for each checked entry and record
the reviewer in the pull request.

## What stays English

- Names of other languages in the menu, user names, and "Powered by authentik".
- Any authentik text not in `lo.json` (for example rare error messages, or pages outside
  the four eTI flows such as authentik's own user settings).

## When authentik changes

The strings match authentik **2026.11.0** exactly, and `tests/identity-broker.test.ts`
fails when the compose image moves to another version. On an upgrade, walk the four
flows in English, compare the text with `lo.json`, update it, then change the
`authentik` field.

## Upstream (not submitted)

`upstream/` holds the same Lao in authentik's own translation formats, for when Lao is
proposed to authentik:

- `upstream/web/lo.xlf`: 37 web strings as lit-localize XLIFF. Each id was computed with
  lit-localize's id function and confirmed against authentik 2026.11.0's French catalogue.
- `upstream/server/django.po`: 11 server messages (`locale/<lang>/LC_MESSAGES/django.po`).

The remaining entries are eTI's own text (flow titles, prompt labels, the brand) or
strings authentik builds from parts, so they stay in `lo.json`.

authentik's catalogues are managed on Transifex (the `Language-Team` line of its `.po`
files names the authentik team there). To propose Lao: after native review, ask the
authentik maintainers (or the Transifex team) to add Lao, then enter or upload these
strings there. Nothing has been sent; sending is an outside message and needs the
project owner's approval first. Once authentik ships Lao, remove `lo.js`,
`flow-page.html` and the Caddy block, and keep only eTI's own text in the blueprints.
