# Package workbook and telex form: architecture implications

Reviewed 6 November 2026. These are source proposals and draft examples, not approved contract terms, official delegations or live prices.

Sources:

- Package proposal: `D:/Works/LAO UD/Documents/Projects/LUD x VSV and APA Insurance Online_On Going/Project Document/20260611_New Package e-Insurance (Propose 11Jun26).xlsx` (sheets `Gold` and `Platinum`).
- Telex draft: `D:/Works/LAO UD/Documents/Projects/LUD x VSV and APA Insurance Online_On Going/Software Documents/20260324_ຮ່າງເອກະສານອະນຸຍາດນໍາເຂົ້ານັກທ່ອງທ່ຽວ.pdf` (pages 1–2).

## Later project files located during the 6 November review

The two pages of `D:/Works/LAO UD/Documents/Projects/LUD x VSV and APA Insurance Online_On Going/Project Document/1177ຄວກ ວັນທີ 23092026 ປປ_eTravel-Insurance_Central-Pakage.pdf` were visually inspected. It shows a 23 September 2026 reference 1177 response from a Ministry of Finance department, with an apparent stamp/signature on page 2. Its visible headings address a common travel-insurance package and participation of licensed insurers through the platform. **Candidate policy-level evidence only:** authenticity, translation and the exact authority/effect need review by Lao counsel and the issuing department. The document is not an Insure A–E agreement, a signed per-insurer rate and benefits schedule, a merchant approval, or a MoCT/MoPS telex delegation. It provides no basis to publish the June workbook prices.

`D:/Works/LAO UD/Documents/Projects/LUD x VSV and APA Insurance Online_On Going/Project Document/20260922_ແຈ້ງຕອບ ຫ້ອງການກະຊວງ ວທ ລ່າສຸດ.pdf` was also checked visually. Its number/date lines are blank and the final signature area is blank; treat it as a draft, not as an approval. The separate `20260915_eTravel_Insurance_Package.pdf` is a project presentation, not a product schedule. The file named `1357 ແຈ້ງການ ການເກັບຄ່າບໍລິການປະກັນໄພນັກທ່ອງທ່ຽວ_Edited_Final.pdf` shows blank number/date and signature fields on visual inspection, so it is not accepted fee authority. These later files should be entered into the controlled evidence register only after provenance and legal effect are checked.

## Package proposal facts

The workbook proposes these duration bands and prices per insured person. The row labels identify net premium, 10% VAT, registration fee and total premium. Amounts appear to be in LAK by context, but the workbook does not state the currency explicitly beside every value; contract approval must confirm it.

| Category | Duration | Net premium | VAT (10%) | Registration fee | Total per insured |
|---|---:|---:|---:|---:|---:|
| Gold | 1 day | 45,000 | 4,500 | 20,000 | 69,500 |
| Gold | 2–3 days | 100,000 | 10,000 | 20,000 | 130,000 |
| Gold | 4–7 days | 150,000 | 15,000 | 20,000 | 185,000 |
| Gold | 8–14 days | 220,000 | 22,000 | 20,000 | 262,000 |
| Gold | 15–30 days | 399,000 | 39,900 | 20,000 | 458,900 |
| Gold | 31–60 days | 599,000 | 59,900 | 20,000 | 678,900 |
| Platinum | 4–7 days | 175,000 | 17,500 | 20,000 | 212,500 |
| Platinum | 8–14 days | 300,000 | 30,000 | 20,000 | 350,000 |
| Platinum | 15–30 days | 450,000 | 45,000 | 20,000 | 515,000 |
| Platinum | 31–60 days | 660,000 | 66,000 | 20,000 | 746,000 |

Platinum has no 1-day or 2–3-day columns. The app should mark it unavailable for those durations until an approved schedule adds them; it should not extrapolate a rate.

The benefits grid proposes per-person accident death/total permanent disablement of 250 million for ages 16–75 on Gold and 300 million on Platinum; for under 16 or over 75, the row formula halves that amount. Accident medical is 55 million on Gold and 75 million on Platinum. Other rows cover baggage, hospitalization allowance, repatriation, personal liability and passport loss; several Gold 1-day benefits say `Not Included`. Persist a versioned benefit line per category and band, including an explicit inclusion flag and age rule. The printed `Sum Insured` adds both age alternatives together and other independent limits, so it must not become a single payable coverage limit without insurer approval.

The workbook also shows a fixed 22,000 divisor for USD display, fixed allocation lines totaling 20,000, a 4,000 agent allocation, and a remaining amount split APA 60% / LUD 40%. These appear to be a proposed distribution model. They conflict with the contract's unconfigured `XX%` agent commission and should be kept separate from customer premium and from live ledger rules until approved. The fixed exchange rate must not be presented as a live currency conversion.

Two Platinum net-premium formulas reference Gold columns for other bands: Platinum `D14` (15–30 days) is `Gold!D14*3` (Gold 4–7 days), while Platinum `E14` (31–60 days) is `Gold!E14*3` (Gold 8–14 days). The cached results are 450,000 and 660,000. This may reflect intended fixed prices or a column-reference error. Do not "correct" either amount automatically: the product approver must confirm the intended prices and formula basis. The proposal also needs confirmation of age eligibility, premium treatment by age, registration-fee scope (per traveller versus per application), 10% tax treatment and which costs are included in the insurer premium and commission base.

**User's proposal decision, 6 November 2026:** recalculate those two Platinum rows against the matching Gold duration bands. This changes the proposed formulas to `Gold!F14*3` for Platinum 15–30 days and `Gold!G14*3` for Platinum 31–60 days. With the workbook's proposed 10% VAT and 20,000 registration fee, the derived candidate values are:

| Platinum duration | Matching Gold net premium | Recalculated Platinum net premium | Proposed VAT | Proposed registration fee | Recalculated total |
|---|---:|---:|---:|---:|---:|
| 15–30 days | 399,000 | 1,197,000 | 119,700 | 20,000 | 1,336,700 |
| 31–60 days | 599,000 | 1,797,000 | 179,700 | 20,000 | 1,996,700 |

The source workbook still contains its original formulas and cached values; this review records the revised proposal without altering the supplied source. The revised amounts are not approved insurer rates. The category comparison will show the original-versus-recalculated difference to product approvers before any live schedule is published.

## Telex draft fields and flow

The two-page form contains a document code, document name, company, status, travel duration and dates, entry and exit borders, agency contact details, tour guide name/card number/issue and expiry dates, a tourist roster (name, date of birth, nationality, passport number and passport expiry), inspection entries for MoCT and MoPS departments, and approval signature/stamp areas for the heads of the two departments.

Visual verification completed on both rendered pages at 120 dpi. Page 1 includes a purple QR at the upper right, the permit title and ministry certification statement, status beside the document/company line, four summary rows, a two-row tour-guide section, and a 14-row traveller table. Page 2 contains a two-row ministry inspection table with officer/contact/date, two distinct large approval/seal panels, and a footer naming the issuing permit system and ministry contact channels. Those elements are now mapped to the architecture fields and document-generation requirements; the QR target and seals were not independently authenticated.

The displayed `Approved` status and red seal artwork are examples inside this draft. A production document should render status, official identity and electronic endorsement only from a valid approved decision record. The fixed 14-row layout is a page example, not a group-size limit: a larger manifest needs numbered continuation pages with repeated headers and a count that matches the data. The QR should open a controlled verification record for the telex authorization, distinct from the insurance-policy QR.

Represent these as a telex application and immutable submitted manifest with separate guide credential and border-entry/exit fields. The existing trip model captures an entry border but must add an exit border for telex. Passport expiry is required for the telex roster even though the insurance import fields in the original brief did not include it. A linked insurance application can reuse shared traveller fields, but telex-only entry must work without an insurance application, insurer, policy or insurance payment.

The form suggests inspection by both ministries and approval areas for two heads of department. It does not define serial versus parallel routing, the legal effect of each signature, who actually issues the electronic authorization, or substitute authority. These remain decisions in the activation pack; do not infer the workflow solely from the printed layout.

**User's proposal decisions, 6 November 2026:** review in parallel at MoCT and MoPS, then issue jointly by both ministries. The architecture maintains independent decision records on the same submitted version and generates one authorization carrying both attributable endorsements only after both approvals and the separate telex fee gate. Formal route approval, named officials/delegations and electronic endorsement method remain pending.

The sample content is inconsistent: it displays `00` tourists while two sample rows are filled, and says `4 days, 3 nights` for a date range shown as 1–5 January 2026. Treat these as draft placeholders, not validation examples. The production app should calculate and validate group count and travel duration from the approved rule, while preserving the entered dates and audit trail.

## Architecture changes required

1. Product catalog: category availability is a property of an approved category×duration×insurer product version. Store benefits, exclusions, age bands, premium lines, tax/fee treatment, effective dates and source approval. A spreadsheet proposal is an import candidate that must pass validation and sign-off before publication.
2. Quote engine: determine days by the approved clock rule; select one supported band; calculate all per-person charges; explain unavailable categories and show an itemized customer price. Snapshot every applied rule with the accepted quote.
3. Finance: separate customer premium components, taxes/registration charges, agent commission and any ministry/partner distributions. Do not implement workbook allocation rows or `XX%` as live postings without contract approval.
4. Telex: add exit border, guide credentials, passport expiry, document code/name and ministry inspection records. Keep ministry decision records separately attributable and versioned. Generate an authorization document from approved data rather than treating the PDF draft as an authority record.
5. Validation: check passport expiry against the approved travel rule, guide-card validity, duplicate travellers, group-count reconciliation, and date/duration consistency. Route conflicts to an applicant correction state without editing a previous submission snapshot.

## Decisions for product and telex approvers

- Are the workbook rates/benefits intended for all insurers or one specific insurer? Which insurers may offer each category and duration?
- Confirm the user's revised Platinum net premiums of 1,197,000 and 1,797,000, derived from the matching Gold bands, as insurer-approved rates or provide another signed schedule.
- Is registration fee per insured or per policy? Is VAT applied only to net premium? Which currency and rounding rules are authoritative?
- Is agent remuneration a 4,000 fixed amount, `XX%`, both under different agreements, or another rule? Are APA/LUD and government allocations contractually applicable?
- Which coverage limit may be displayed as the headline amount, given mutually exclusive age benefit rows and multiple independent limits?
- Confirm the named MoCT/MoPS delegated approvers and joint signers for the proposed parallel review and joint issuance, the electronic endorsement method, and revocation authority.
- What are the required guide/agency credentials, passport-expiry rule, document list, fee, validity period and exception deadlines?

All decisions above remain placeholders in the activation pack until authorized evidence is supplied.
