# UX Flow and Design System

Version 1.0 · 15 October 2026 · Proposed design baseline.

## Customer mobile and mini app

1. Welcome and OIDC/social sign-in → choose individual or authorised company context.
2. Individual: update profile → enter trip and insured people → compare eligible products/insurers → accept exact quote and terms → pay → track insurer status → download authoritative policy/certificate when issued.
3. Group operator: verify company profile and licence → create tour contract → import CSV/XLSX or enter traveller manifest → guide and vehicle licences/assignments → day-by-day route, meals, shopping and stay → preview validation → submit frozen version → track each ministry review → correct by new version if returned → select quote → pay → track bind and certificates.
4. Every pending or failed external step displays its real status, last update, next action and support reference. A payment screen or QR never says covered. If the mini app host limits upload, identity or payment, launch an approved secure web handoff and return to the same case.

## Officer responsive web

Assigned queue → scoped case snapshot → documents and validation flags → decision with reason/reference → audit trail. Ministry of Culture and Tourism and Ministry of Public Security roles see only their assigned stage and permitted fields. The portal scales from wide desktop table to tablet and phone cards, with filters available without horizontal overflow. No officer can infer another tenant's records by changing an ID.

## Proposed tokens

| Token | Value | Use |
| --- | --- | --- |
| Primary deep teal | `#0B9275` | Primary actions, active navigation, focus context. |
| Brand mint | `#69C6B5` → `#3DB389` | Controlled highlights and brand accent. |
| Charcoal | `#252C34` | Primary text and headings. |
| Surface | `#FFFFFF` | Cards and form background. |
| Canvas | `#F5F8F7` | Page background. |
| Error | `#B42318` | Blocking validation and destructive alerts, subject to contrast testing. |

Use semantic status tokens, never color alone. Minimum target size and contrast follow the QA document's WCAG 2.2 AA assessment target. Use clear Lao and English labels after legal and linguistic review; dates and currency must show local context while server records remain timezone aware. The visual direction is a review baseline; final logo, icon assets, host mini app constraints and translations require owner approval.
