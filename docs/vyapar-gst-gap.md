# Vyapar vs StorePro — GST and compliance gap

Vyapar side: `vyapar-gst-compliance.md` (static read, app not run). StorePro side: code on `origin/main`
at `8af3f20` (version 1.3.0, migrations 0001–0035), read 2026-12-16. Not tax advice: items marked † are
tax-rule readings for a GST practitioner to confirm.

Status: **Have** = equivalent exists · **Partial** = some of it · **Gap** = missing · **Ahead** = StorePro
does more or stricter.

## 1. Headline

- **StorePro covers the normal shop case.** CGST/SGST/IGST, place of supply, and one Excel workbook for
  the auditor. It also has a purchase tax credit sheet.
- **Vyapar is wider on filing.** GSTR-1 JSON, error review, e-invoice, e-way bill, composition scheme,
  GSTR-4/9/9A, TCS/TDS, Tally export. StorePro has none of these.
- **StorePro is stricter on records.** Sales can't be edited, the audit log can't be switched off or
  deleted, and the place of supply is frozen on the sale.
- **Fix first: 6 problems in StorePro's own GST output** (section 2). They matter more than any missing
  Vyapar feature.

## 2. Problems found in StorePro 1.3.0

**Update 2026-12-17:** problems 1, 2, 3, 4 and 6 are fixed after 1.3.0 (plan: `plans/gst-fixes.md`). Problem 5 (composition
scheme) is open and needs the owner's decision.

Confirmed by running the real functions on small inputs (1–4, 6) or reading the code (5).

| #   | Problem                                                                                                                                           | Evidence                                                                                               | Effect                                                                                          | Fix size |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | -------- |
| 1   | Invoice number can pass 16 characters. With yearly restart, a prefix of 5+ characters is accepted: `SALES26-27-000001` = 17, 8-letter prefix = 20 | `src/shared/invoiceSeries.ts`: prefix max 8, no total length check                                     | GST limit is 16†; Vyapar flags it as an error. Bills can't be renumbered later                  | S        |
| 2   | "Documents issued" mixes all invoice series in one row, e.g. from `INV000001` to `B2B000002`                                                      | `documentSeries` in `gstReport.ts` takes first and last number only; several series came with `M13-07` | Table 13 wrong for any shop with 2+ series                                                      | S        |
| 3   | B2C sheet is not reduced by returns, and no note says so. 2 sales of ₹100 and 1 return: B2C shows ₹200, GSTR-3B 3.1 shows ₹100                    | `groupB2c` gets invoice lines only                                                                     | Small B2C returns should be netted in table 7†; Vyapar does. Copying the sheet over-reports tax | S        |
| 4   | Credit notes sheet has no place of supply, and doesn't separate B2C large from small                                                              | `CreditNoteRow` has no state field                                                                     | Inter-state notes can't be filed from the sheet alone                                           | S        |
| 5   | A composition-scheme shop can't be set up correctly. Any Indian store with a GSTIN charges GST and prints "TAX INVOICE"                           | `taxRegimeOf` in `src/shared/pricing.ts`                                                               | Composition dealers may not charge GST†. Only workaround is leaving the GSTIN off               | M        |
| 6   | A supplier's GSTIN is not checked when saved, and a mistyped one still counts as claimable credit                                                 | `supplierService.ts` has no check; `purchaseTax` tests shape only. Customers are fully checked         | Tax credit claimed on a wrong GSTIN                                                             | S        |

**Also needs a decision:** the plan says IGST is "not for release until a GST practitioner confirms
section 3" (`GST_PHASE_C_PLAN.md`), but 1.3.0 includes it, on by default for buyers with an out-of-state
GSTIN, and the site's download link in the repo points to 1.3.0. No record of that confirmation found.

## 3. Tax on the bill

| Area                                  | Vyapar                                         | StorePro                                                                                              | Status                  |
| ------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------- |
| CGST/SGST vs IGST                     | Auto by firm state vs place of supply          | Auto from buyer GSTIN; cashier can change it on the bill                                              | Have                    |
| Place of supply                       | Field on the transaction; missing = same state | Stored on the sale only when inter-state; blank = store's state; printed state always matches the tax | Have                    |
| Choice kept on held bills / exchanges | Not checked                                    | Not kept; decided again from the customer                                                             | Partial                 |
| Default rates                         | 0, 0.25, 3, 5, 12, 18, 28, 40 %                | 0, 5, 18, 40 %; others can be added                                                                   | Have                    |
| 0.25 % rate                           | Yes                                            | Refused (must split into equal whole basis points)                                                    | Gap (niche: rough gems) |
| Cess                                  | % and per-unit amount                          | % only                                                                                                | Partial                 |
| Tax on MRP                            | Optional                                       | None                                                                                                  | Gap                     |
| Exempt vs nil vs non-GST              | Exempt separate from 0 %                       | One 0 % class                                                                                         | **Gap**                 |
| Composition scheme                    | Blocks tax, right rates and returns            | None (problem 5)                                                                                      | **Gap**                 |
| Bill of Supply                        | Automatic for no-tax bills, if setting on      | Heading can be renamed, but for every A4 invoice at once                                              | Partial                 |
| Reverse charge (purchases)            | Yes                                            | None; 3.1(d) always 0                                                                                 | Gap                     |
| Export / SEZ                          | Only in the e-invoice form; returns show 0     | None                                                                                                  | Gap (both weak)         |
| TCS / TDS                             | Rates, reports; no limits enforced             | None                                                                                                  | Gap (niche)             |
| UTGST label                           | Printed for union territories                  | Prints SGST                                                                                           | Gap (small)             |

## 4. GSTIN, HSN, units, numbering

| Area                                   | Vyapar                                                         | StorePro                                            | Status                                                                             |
| -------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------- |
| GSTIN check                            | Format only, no check-digit test found                         | Format + state + check digit for store and customer | **Ahead** (except suppliers, problem 6; customer CSV import skips the check digit) |
| Online GSTIN lookup                    | Yes, fills address                                             | None (offline app)                                  | Gap                                                                                |
| HSN                                    | Online search + ~22,400 descriptions                           | 4/6/8 digits typed, no lookup                       | Partial                                                                            |
| HSN length by turnover (4 vs 6 digits) | Checked before filing                                          | Not checked                                         | Gap                                                                                |
| SAC (services)                         | Yes, own report                                                | No service code                                     | Gap                                                                                |
| GST unit codes (UQC)                   | Mapped, else "Others"                                          | Store's own unit printed (`pcs`, `pack`, `l`)       | **Gap** (S)                                                                        |
| Number series, yearly restart          | Prefixes on 9 document types; yearly restart via closing books | Yes, invoices only                                  | Have (problem 1)                                                                   |

## 5. Returns and reports

| Return / table                          | Vyapar                                     | StorePro                                                  | Status                       |
| --------------------------------------- | ------------------------------------------ | --------------------------------------------------------- | ---------------------------- |
| GSTR-1 B2B, B2C, B2C large              | Excel + JSON                               | Excel                                                     | Partial (no JSON; problem 3) |
| Credit notes                            | Yes                                        | Yes                                                       | Partial (problem 4)          |
| Nil / exempt (table 8)                  | Yes                                        | 0 % lines sit in B2B/B2C                                  | **Gap**                      |
| HSN B2B / B2C                           | Yes                                        | Yes, net of returns                                       | Have (no UQC)                |
| Documents issued                        | By prefix                                  | One row                                                   | Partial (problem 2)          |
| Exports, advances                       | Sheets present, always empty               | None                                                      | Gap (both)                   |
| GSTR-1 JSON                             | Yes, reverse charge always "N"             | None                                                      | **Gap**                      |
| Error review before filing              | 25+ rules, fix on screen                   | Notes list: missing HSN, bad GSTIN, missing purchase rate | Partial                      |
| GSTR-3B 3.1                             | (a), (c), (d)                              | (a), (c)                                                  | Partial                      |
| GSTR-3B 3.2 (inter-state, unregistered) | Yes                                        | None (in the plan, not built)                             | Gap                          |
| GSTR-3B 4 (tax credit)                  | By type, incl. blocked credit and expenses | Goods receipts only; no blocked credit, no cess           | Partial                      |
| Debit notes (supplier returns)          | Reduce credit                              | No GST on them, so credit is overstated; the notes say so | **Gap**                      |
| Returns without an invoice              | Not checked                                | No tax recorded; noted in the file                        | Partial                      |
| GST on expenses                         | Yes                                        | None                                                      | Gap                          |
| Purchase register                       | GSTR-2                                     | Yes, with bill no. and date                               | Have                         |
| GSTR-4, 9, 9A                           | Excel                                      | None                                                      | Gap                          |
| 2A/2B matching                          | Not found                                  | None                                                      | Gap (both)                   |
| Sales register, line by line            | Elsewhere                                  | In the same workbook                                      | Have                         |

## 6. E-invoice, e-way bill, hand-off, records

| Area                        | Vyapar                                                     | StorePro                                                                 | Status              |
| --------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------- |
| E-invoice (IRN, QR, cancel) | Yes, through its server                                    | None, not even a field to type it                                        | Gap                 |
| E-way bill                  | Yes; or type the number                                    | None, same                                                               | Gap                 |
| Share with accountant       | WhatsApp/email upload; ongoing access via Suvit            | Save the Excel and send it yourself                                      | Partial             |
| Tally export                | Sales, purchases, notes                                    | None                                                                     | Gap                 |
| Audit trail                 | On by default, can be turned off; closing books deletes it | Always on, can't be edited or deleted in the app                         | **Ahead**           |
| Audit log export            | Not found                                                  | None                                                                     | Gap (both)          |
| Closing a period            | Close Books                                                | None: a bill can be voided months later, changing an already filed month | **Gap**             |
| Drug register (Schedule H1) | Pharmacy firms                                             | None                                                                     | Gap (pharmacy only) |

## 7. Recommended order

| #     | Work                                                                                 | Why                                                       | Size (rough) |
| ----- | ------------------------------------------------------------------------------------ | --------------------------------------------------------- | ------------ |
| 1     | Fix problems 1–4 and 6                                                               | Wrong or unusable GST figures today                       | S each       |
| 2     | Practitioner confirms the IGST rule and the workbook                                 | Already in 1.3.0                                          | —            |
| 3     | Nil/exempt table, UQC codes, GSTR-3B 3.2                                             | Completes the workbook                                    | S–M          |
| 4     | GST on supplier returns                                                              | Credit is overstated today                                | M            |
| 5     | Composition mode + automatic Bill of Supply                                          | Many small shops are under it; StorePro is wrong for them | M            |
| 6     | Period lock                                                                          | Stops filed months from changing                          | M            |
| 7     | Typed IRN and e-way bill number                                                      | Already recommended in the sales gap plan (Q4)            | S            |
| 8     | Pre-filing check list (HSN length, number length, gaps)                              | Builds on existing notes                                  | M            |
| 9     | GSTR-1 JSON                                                                          | Only after 1–3, or it files wrong data faster             | M–L          |
| 10    | Tally export                                                                         | If accountants ask                                        | M            |
| Later | E-invoice/e-way bill through a GSP, TCS/TDS, GSTR-9, reverse charge, GST on expenses | Larger sellers or narrow use                              | L            |

Don't copy from Vyapar: empty export/advance tables, reverse charge fixed to "N" in JSON, an audit trail
that can be switched off.

## 8. Limits

- StorePro's app and tests were not run. The GST test file can't load in this checkout (`exceljs` not
  installed). Checks in section 2 ran on an exported copy of 1.3.0.
- "None" for StorePro means not found by searching `src`.
- `vyapar-inventory-gap.md` compares an older StorePro (before 1.3.0): its rows on sale orders, challans,
  reserved stock and Excel/PDF export are out of date.

## 9. Unresolved questions

- Did a practitioner confirm the IGST rule? If not, hold 1.3.0?
- Composition shops: target customers?
- Any shop already using a 5+ character prefix with yearly restart?
- Period lock: block voids, or force a credit note?
- Wholesale in scope? Decides e-way bill, JSON, Tally.
