# Vyapar — GST and compliance (reference)

Research only. Static read of Vyapar desktop `app.asar` strings and logic. No StorePro comparison, no design advice, not tax advice. Companion to `vyapar-sales-transaction-types.md` and `vyapar-inventory.md`.

Tags: **OBS** = observed literal (bundle cited) · **INF** = inferred (confidence; alternative) · **UNK** = not found. Not found ≠ does not exist.

## Scope, method, limits

| Item | Detail |
|---|---|
| Target | Vyapar desktop `resources/app.asar`, the copy extracted 2026-12-13 (same corpus as the sales and inventory docs) |
| Method | Decoded bundles searched statically. App not run, no bundle JS executed, no endpoint called |
| Work split | A returns and reports · B e-invoice and e-way bill · C tax engine and settings · D accountant, Tally, audit trail. Each part has its own bundle short-name legend |
| Second check | Spot-checked in the code: tax slabs, composition rates, B2CL limits, intra/inter logic, setting defaults, TDS seeding, SAC report. Other rows rest on one pass |
| Limits | Shows what the code contains, not what the server or portal accepts. Server-side rules, plan gating and remote-config values not visible. Some parts cite scratch files (`D.md`, `D_*.tsv`) not kept in repo |

## Summary

- **Tax engine.** India slabs seeded: 0, 0.25, 3, 5, 12, 18, 28, 40 %. A GST rate is a group of CGST + SGST halves; IGST is a separate code. On state change the app swaps to the code with the same total rate. Missing state → treated as intra-state.
- **GSTIN.** Format (regex) check only offline, no checksum found; online verify fills address. State comes from first 2 digits.
- **Turning GST on.** First-run setup does it for India; the toggle also cascades to HSN, item-wise tax, place of supply.
- **Composition.** Blocks tax on sale-side documents, hides GSTR-1/2/9, shows GSTR-4/9A. 1 % trader/manufacturer, 5 % restaurant, 6 % service.
- **GSTR-1.** The strongest return: 14-sheet Excel, portal JSON, and a pre-filing error review with 25+ named rules and inline fixes. B2CL limit ₹1,00,000 from 2024-08-01, ₹2,50,000 before.
- **Other returns.** GSTR-2, 3B, 4, 9, 9A are Excel/print only. No 2A/2B reconciliation found.
- **Gaps in the returns.** Exports, advances (11A/11B), 3B 3.1(b)/(e) and imports/ISD are hard-coded zero. The JSON always says reverse charge `N`, while the Excel uses the real value.
- **E-invoice.** Through Vyapar's server and a GSP, never direct to the portal. Sale, fixed-asset sale, credit note only. Cancel reason is fixed to "Wrong Entry". An invoice with a live e-invoice can't be edited, deleted or cancelled.
- **E-way bill.** Sale, fixed-asset sale, delivery challan; or type a number by hand. The ₹50,000 check exists only for composition users. No validity, extension or Part-B update found.
- **TCS/TDS.** Off by default. Rates carry new Income-tax section codes; no thresholds (e.g. ₹50 lakh) are enforced as far as found.
- **Accountant hand-off.** One-shot Excel by WhatsApp/email, or ongoing access via partner Suvit. Tally export covers 4 voucher types, no receipts or payments, no cess. Tally import is a one-time migration.
- **Audit trail.** On by default; the user can turn it off after a Companies Act warning. Closing the books deletes trails in that period.
- **Schedule H/H1.** Pharmacy firms only; built from item category plus custom fields, no drug-schedule flag.

## Corrections to earlier docs

| Doc | Was | Now |
|---|---|---|
| sales-transaction-types, inventory | GST/HSN default "1 if India" from `g6w()` | `g6w()` checks partner edition (Alankit/ApnaPay), not country. Default is 0 on standard Vyapar; India first-run setup then sets 1 |

---

## Part A — GST returns and tax reports

Static read of decoded bundles in `dec2/`. App not run. Tags: **OBS** = literal seen (bundle cited), **INF** = inference (confidence + alternative), **UNK** = not found (not proof of absence).

### Bundle legend
| Short | dec2 file (prefix) |
|---|---|
| G1C | components-components_reports_GSTR_GSTR1ReportContainer_tsx |
| G1Ctl | uicontroller-UIControllers_GSTR1ReportController_js |
| G1H | uicontroller-UIControllers_GSTR1ReportHelper_js |
| G1Html | printing-ReportHTMLGenerator_GSTR1ReportHTMLGenerator_js |
| BIZ | bizLogic-BizLogic_AccountInfo_ts-...-db3159 (GSTR1 validation rules) |
| UTIL | utilities-AgGridComponentRenderer-ApiUtility-8eec98 (GSTR1 event-log constants) |
| G2Ctl / G2C | uicontroller-...GSTR2ReportController_js / components-...GSTR2ReportContainer_tsx |
| G3Ctl / G3C / G3Html | ...GSTR3ReportController_js / ...GSTR3ReportContainer_tsx / printing-...GSTR3BReportHTMLGenerator_js |
| G4Ctl / G4C | ...GSTR4ReportController_js / uijsx-...GSTR4ReportComponent_tsx |
| CST | constants-Constants_CompositeSchemeTaxRate_js-Constants_CompositeUserType_js |
| G9Ctl / G9C | ...GSTR9ReportController_js / components-...GSTR9Report_tsx |
| G9ACtl / G9AC | ...GSTR9AReportController_js / components-...GSTR9AReport_tsx |
| HSNC | reports-...HSNWiseSaleSummaryReportConta-1e3f03 |
| HSND | reports-...ItemWIseHSNDetailDialog_jsx |
| HSNHtml | printing-...HSNWiseTransactionReportHTMLGenerator_js |
| CONST | constants-Constants_Accounting_ChartOfAccount_...-d137ef |
| TRCtl / TRRCtl | ...TaxReportController_js / ...TaxRateReportController_js |
| TRHtml / TRRHtml | printing-...TaxReportHTMLGenerator_js / printing-...TaxRateReportHTMLGenerator_js |
| DAL | dbManager-...-d32572 |
| VRC / VRCtl | uijsx-UIComponent_jsx_ViewReportsComponent_tsx / uicontroller-...ViewReportController_js |

### 1. Reports menu: GST section and visibility
- Menu header `GST reports` (id `gstReportSection`), items in order: `GSTR 1`, `GSTR 2`, `GSTR 3 B`, `GSTR 4`, `GSTR 9A`, `GSTR 9`, `Sale Summary By HSN`, `SAC Report`. OBS VRC.
- Separate `Taxes` section: `GST Report` (TaxReport.html), `GST Rate Report` (TaxRateReport.html), `VAT 201 Return Report` (when `shouldShowVatReport`), plus India-only `Form No. 27EQ`, `TCS Receivable`, `TDS Payable`, `TDS Receivable`. OBS VRC.
- Visibility rules (OBS VRCtl):
  - GST off → whole GST section + all GSTR items hidden.
  - GST on + composition scheme → GSTR-1, GSTR-2, GSTR-9 hidden; GSTR-4, GSTR-9A shown.
  - GST on + regular → GSTR-1, GSTR-2, GSTR-9 shown; GSTR-4, GSTR-9A hidden. GSTR-3B shown in both.
  - `Sale Summary By HSN` + `SAC Report` shown only if GST enabled AND HSN/SAC setting enabled.
  - GST section also hidden if user role (URP) can view none of GSTR_1/2/3B/4/9A/9 reports.
  - Tax Report / Tax Rate Report shown if tax enabled OR item-wise tax enabled; non-India relabels to `Tax Report` / `Tax Rate report`. Taxes section hidden if role lacks TAX_REPORT.
- License gating: `REPORT_ID_MAPPING` maps each GSTR page + HSN/SAC reports to feature IDs (GSTR_1_REPORT … SAC_REPORT); if not allowed, a restricted-license icon is appended to the menu item. OBS CONST, VRCtl. Tax/TaxRate not in that mapping (INF, medium).

### 2. GSTR-1
#### 2.1 UI shell (new review-style container) OBS G1C
- Period presets: `This Month`, `Last Month`, `This Quarter`, `Last Quarter`, `Custom`. Custom range must cover whole month(s): message `Period doesn't match a GST return` / text about GSTR-1 being filed for a full month or quarter.
- Default period: `isFilingForLastMonthOn` → if today's day ≤ 11 (`GSTR1_FILING_DUE_DAY_OF_MONTH = 0xb`), default to last month. OBS G1H. INF (high): otherwise this month.
- Firm filter (`All Firms` when multi-firm). Checkboxes: `Consider non-tax as exempted`, `Remove e-invoice txn from report`. Help video, `JSON Export`, `Excel Export`, `Print & Share`, Share-with-CA button.
- Summary table per section (label → kind): OBS G1H generateSectionSummary
  | key | label | kind |
  |---|---|---|
  | b2b | B2B (4A,4B,4C,6B,6C) | amounts |
  | b2cl | B2C (L) (5A,5B) | interStateAmounts |
  | b2cs | B2C (S) (7) | amounts |
  | cdnr | CDNR (9A) | amounts |
  | cdnur | CDNUR (9B) | interStateAmounts |
  | exp | Export (6) | taxableAndIgst; records/values hard-coded 0 |
  | nil | Nil rated, exempted and non-GST outward supplies (8) | taxableOnly |
  | adv11a | Advance Received (11A) | hard-coded 0 |
  | adv11b | Advance Adjusted (11B) | hard-coded 0 |
  | hsnB2b / hsnB2c | HSN (B2B) (12) / HSN (B2C) (12) | amounts |
  | docs | Documents Issued | countOnly (sum of net issued) |
- Summary columns (G1C literals): `Total Taxable Value`, `Total Integrated Value`, `Total Cess` etc. Drill-down into section → Transactions tabs `Sale` / `Sale Return`. OBS G1C.
- Legacy txn table (G1Html / G1Ctl): GSTIN/UIN, Party Name, Transaction Type, Invoice No., Date, Value, Rate, Cess Rate, Taxable value, Integrated Tax, Central Tax, State/UT Tax, Cess, Other (opt.), Additional Cess (opt.), Place of Supply(Name of State). Rows with bad GSTIN highlighted red, title `Incorrect Transaction` / `Invalid GSTIN No.`. Firm block: `1. GSTIN`, `2.a Legal name of the registered person`, `2.b Trade name`, `3.a/3.b Aggregate Turnover…`.

#### 2.2 Classification rules OBS G1H (generateMeta / isB2*Qualified)
- Source txn types: SALE, SALE_FA (fixed-asset sale) = invoices; SALE_RETURN = credit notes; CANCELLED_SALE only in Documents Issued. Purchase types excluded.
- Rows excluded from B2B/B2CL/B2CS/CDN* if tax code is Exempted, or rate = 0, or (no tax code and "consider non-tax as exempt"); those go to Nil section.
- Party GSTIN present → **B2B** (SALE/SALE_FA) or **CDNR** (SALE_RETURN), grouped by GSTIN then invoice no.
- No GSTIN:
  - Intra-state = POS empty, firm state empty, or equal → **B2CS** (includes returns, with negative sign).
  - Inter-state threshold by invoice date: date ≥ `2024-08-01` (`GST_RULE_CUTOFF_DATE`) → limit `INTERSTATE_MAX_LIMIT = 100000`; earlier → `INTRASTATE_MAX_LIMIT = 250000` (names are odd but values literal). Value > limit → **B2CL** (sales) / **CDNUR** (returns); ≤ limit → B2CS.
- Nil section: buckets `nil_amt` (tax code at 0%), `expt_amt` (tax type Exempted, or non-tax when checkbox on), `ngsup_amt` (no tax code). `sply_ty` = INTRB2B / INTRB2C / INTRAB2B / INTRAB2C; all four always emitted. Returns subtract.
- "Remove e-invoice txn" option drops txns with live e-invoice (`getHasLiveEInvoice`). OBS G1H.
- Export, AT, ATADJ: no data computation found; sheets and summary rows are zero/empty. OBS (zeros) G1H, G1Ctl. INF (high): not supported.

#### 2.3 JSON export (GST portal) OBS G1H
- Top level: `gstin` (firm GSTIN), `fp` (MMYYYY), `version: "GST3.2.2"`, `hash: "hash"`; sections only if non-empty: `b2b`, `cdnr`, `nil`, `b2cs`, `b2cl`, `cdnur`, `hsn{hsn_b2b,hsn_b2c}`, `doc_issue`. No `exp`, `at`, `txpd`.
- b2b: `{ctin, inv:[{inum, idt(DD-MM-YYYY), val, pos(state code), inv_typ:'R', rchrg:'N', itms:[{num, itm_det:{rt, txval, iamt, camt, samt, csamt}}]}]}`. `rt` = rate minus cess and state cess; `csamt` = cess + additional cess. Reverse charge always `N` in JSON.
- cdnr: same with `nt_num`, `nt_dt`, `ntty:'C'` (credit only).
- b2cl: `{pos, inv:[{inum, idt, val, itms:[{num, itm_det:{rt, txval, iamt, csamt}}]}]}` (iamt computed taxable×rate/100).
- b2cs: `{sply_ty:'INTER'|'INTRA', typ:'OE', pos, rt, txval, iamt, camt, samt, csamt}`.
- cdnur: `{typ:'B2CL', ntty:'C', nt_num, nt_dt, val, pos, itms}`.
- hsn: `{num, hsn_sc, desc, uqc, qty, rt, txval, iamt, camt, samt, csamt}`; non-numeric/blank HSN dropped; service items → uqc `NA`, qty 0; else UQC from unit map, default `OTH`; `desc` via HSN lookup data.
- doc_issue: `doc_det:[{doc_num, doc_typ:'Invoices for outward supply'|'Credit Note', docs:[{num, from, to, totnum, cancel, net_issue}]}]` grouped by prefix; doc_num 1 = invoices.
- Numbers forced to `.00` by regex on stringify. Save dialog `Save JSON`.
- JSON button gated by Firebase remote config `IS_GSTR1_JSON_ENABLED`. OBS G1Ctl.

#### 2.4 Excel export sheets OBS G1Ctl
| # | Sheet | Columns |
|---|---|---|
| 0 | GSTR1 Report | firm header block + txn table |
| 1 | b2b,sez,de | GSTIN/UIN of Recipient, Receiver Name, Invoice Number, Invoice date, Invoice Value, Place Of Supply, Reverse Charge (Y/N from txn), Applicable % of Tax Rate, Invoice Type (`Regular B2B`), E-Commerce GSTIN, Rate, Taxable Value, Cess Amount |
| 2 | b2cl | Invoice Number, Invoice date, Invoice Value, Place Of Supply, Applicable % of Tax Rate, Rate, Taxable Value, Cess Amount, E-Commerce GSTIN |
| 3 | b2cs | Type, Place Of Supply, Applicable % of Tax Rate, Rate, Taxable Value, Cess Amount (+E-Commerce GSTIN INF) |
| 4 | cdnr | GSTIN/UIN of Recipient, Receiver Name, Note Number, Note Date, Note Type, Place Of Supply, Reverse Charge, Note Supply Type, Note Value, Applicable % of Tax Rate, Rate, Taxable Value, Cess Amount |
| 5 | cdnur | UR Type, Note Number, Note Date, Note Type, Place Of Supply, Note Value, Applicable % of Tax Rate, Rate, Taxable Value, Cess Amount |
| 6 | exp | Export Type, Invoice Number, Invoice date, Invoice Value, Port Code, Shipping Bill Number, Shipping Bill Date, Rate, Taxable Value (header only) |
| 7 | at | Place Of Supply, Applicable % of Tax Rate, Rate, Gross Advance Received, Cess Amount (header only) |
| 8 | atadj | … Gross Advance Adjusted, Cess Amount (header only) |
| 9 | exemp | Description, Nil Rated Supplies, Exempted(other than nil rated/non GST supply), Non-GST Supplies; rows Inter/Intra-State supplies to registered/unregistered persons |
| 10/11 | hsn(b2b) / hsn(b2c) | HSN, Description, UQC, Total Quantity, Total Value, Rate, Taxable Value, Integrated/Central/State-UT Tax Amount, Cess Amount |
| 12 | itemSummary | item-wise HSN data |
| 13 | docs | Nature of Document, Sr. No. From, Sr. No. To, Total Number, Cancelled |
- Each sheet has a "Summary For …" header + totals row (e.g., `Summary For B2B, SEZ, DE (4A, 4B, 6B, 6C)`, `Summary For CDNR(9B)` [sic]).

#### 2.5 Validation / error review OBS BIZ, G1C
- Review UI: `GSTR1 Error Review`, chips `GSTR Errors:`, `See All Errors`, buckets Business Details / Party Errors / Item Errors / Invoice Errors; inline-edit + `Save Changes`; export gate dialog `Unresolved Errors` → `Download anyway`. Clean state text `Your GSTR1 report is clean and ready to file`.
- Review options: `Treat empty state as intra-state`, `Treat manual & missing units as "Others"`, consider non-tax as exempt. Turnover select `Less than 5 Crore` / `More than 5 Crore` (drives HSN length rule).
- Rules (ruleId → severity → message):
  | Rule | Sev | Message |
  |---|---|---|
  | BIZ_NAME_MISSING | ERR | Business Name is Empty |
  | BIZ_GSTIN_MISSING / _INVALID | ERR | GSTIN No. is missing / is invalid |
  | BIZ_STATE_MISSING | ERR | State is missing |
  | BIZ_STATE_GSTIN_MISMATCH | ERR | State doesn't match with GSTIN No. |
  | BIZ_TURNOVER_MISSING | ERR | Turnover Range is Empty |
  | PARTY_GSTIN_INVALID | ERR | GSTIN No. is Invalid |
  | PARTY_GSTIN_MISSING_REGISTERED | ERR | Empty GSTIN No. with registered GST type |
  | PARTY_GSTIN_UNREGISTERED | ERR | GSTIN No. available but unregistered GST type |
  | PARTY_STATE_MISSING | ERR | State is missing |
  | PARTY_STATE_EMPTY | WARN (skipped if empty-state-as-intra) | No state selected. Party will be treated as intra-state |
  | PARTY_STATE_GSTIN_MISMATCH | ERR | (state vs GSTIN) |
  | ITEM_HSN_EMPTY / _INVALID | ERR | Empty HSN / HSN is invalid |
  | ITEM_HSN_TURNOVER_LENGTH | ERR | 6 or 8 digits required for Turnover > 5 Cr. / 4, 6 or 8 digits required for Turnover ≤ 5 Cr. |
  | ITEM_UNIT_MISSING / _MANUAL | WARN | Unit is Missing / Unit will be present as others in report |
  | INV_NO_MISSING | ERR | Invoice No. Empty / Return No. Empty |
  | INV_NO_LENGTH | ERR | Invoice No. Length is > 16 |
  | INV_NO_CHARSET | ERR | Invoice No. has invalid characters |
  | INV_NO_DUPLICATE (+ _SALE_FA) | ERR | Invoice No. already exists |
  | INV_POS_MISSING | WARN | State of supply is empty |
  | INV_POS_TAX_MISMATCH / INV_ITEM_TAX_POS_MISMATCH | ERR | Wrong taxes are used for given state of supply; GST is used for interstate; IGST is used for intrastate |
  | INV_TAX_ON_TAX | ERR | Tax on tax is not allowed (item + invoice level) |
  | INV_TAX_NONE_APPLIED | WARN | (no tax; skipped when non-tax-as-exempt) |
  | tax-group rules (prefix ITEM_TAX / INV_GRP_TAX / INV_LINE_TAX + suffix) | – | Both CGST & SGST should be present / of equal rate; IGST can't be present with CGST & SGST; Only Cess rates…; Only Non GST rates… will not be present in the report |
- GSTIN live verification in review (`GSTIN Verified`, `GSTR1 review: GSTIN verification request failed`). OBS G1C.
- Event logger constants: GSTR1_ACTION, GSTR1_DATE_RANGE, GSTR1_ERROR_SOURCE (Report opened, Date filter applied, Shared with CA, JSON download, Excel download, Print, Firm Change, Exit). OBS UTIL.

### 3. GSTR-2 (purchase register)
- Filters: From/To Month/Year, firm, `Consider non-tax as exempted`. Exports: Excel, Print & Share. No JSON. OBS G2C.
- Txn types: PURCHASE, EXPENSE, PURCHASE_FA, JOB_WORK_OUT (inward); PURCHASE_RETURN (debit notes). OBS G2Ctl.
- Screen table cols: GSTIN/UIN, Party Name, Transaction Type, Invoice No., Invoice Date, Invoice Value, Rate, Cess Rate, Taxable value, IGST/CGST/SGST, Cess, Other Tax Amount, Additional Cess Amount, Place of Supply. OBS G2Ctl.
- Excel sheets (OBS G2Ctl): `GSTR2 Report`; `b2b` (3) GSTIN of Supplier, Invoice Number/date/Value, Place Of Supply, Reverse Charge, Invoice Type, Rate, Taxable Value, IGST/CGST/SGST/Cess Paid, Eligibility For ITC, Availed ITC ×4; `b2bur` (4B) Supplier Name, …, Supply Type …; `imps` (4C); `impg` (5) Port Code, Bill Of Entry No/Date/Value, Document Type, GSTIN Of SEZ Supplier…; `cdnr` (6C) incl. Pre GST, Reason For Issuing document (`01-Sales Return`); `cdnur` (6C); `at` (10A); `atadj` (10B); `exemp` (7) Composition taxable person / Nil / Exempted / Non-GST by inter/intra; `itcr` (11) rows rule 37(2), 42(1)(m), 43(1)(h), 42(2)(a), 42(2)(b), (f), (g); `hsnsum` (HSN(13)); `itemSummary`.
- ITC eligibility label from txn `itcTypeForReport`: INPUTS 0 → `Inputs`, CAPITAL_GOODS 1 → `Capital goods`, INPUT_SERVICES 2 → `Input services`, INELIGIBLE 3 → `Ineligible`. OBS CONST, G2Ctl.
- imps/impg/at/atadj/itcr: INF (medium) header/zero only; alternative: partial data. Not verified.
- 2A/2B reconciliation: UNK — no GSTR-2A/2B reconciliation screen found; only GSTR-9 label `ITC as per GSTR-2B (Table 3(I) thereof)`. OBS G9Ctl.

### 4. GSTR-3B OBS G3Ctl, G3Html, G3C
- Filters: month range, firm, consider non-tax as exempt. Excel sheets: `3.1 Report`, `3.2 Report`, `4 Report`, `5 Report`, optional `Flood CESS`.
- 3.1 rows (Total Taxable Value, IGST, CGST, SGST/UT, Cess):
  - (a) Outward taxable (non-zero, non-nil, non-exempt): SALE + SALE_FA minus SALE_RETURN where tax code rate ≠ 0 and not Exempted.
  - (b) Zero rated: hard-coded 0.
  - (c) Nil/exempt: same types where no tax code, rate 0 or Exempted.
  - (d) Inward RCM: PURCHASE/EXPENSE/PURCHASE_FA/JOB_WORK_OUT with reverseCharge = 1, minus PURCHASE_RETURN.
  - (e) Non-GST outward: hard-coded 0.
- 3.2 (inter-state to unregistered / composition / UIN, by POS): IGST sales where firm state ≠ POS; no GSTIN → Unregistered; customer type REGISTERED_COMPOSITE → Composition; returns subtract; UIN holders column always 0 (INF high).
- 4 ITC: (A)(1) Import goods 0, (2) Import services 0, (3) RCM inward = ITC-eligible RCM purchases, (4) ISD 0, (5) All other ITC = eligible non-RCM; (D)(1) Sec 17(5) and (2) Others from ITC flag. No (B) reversal / (C) net rows. Eligibility via txn `itcApplicable`: ITC_ELIGIBLE 0 `Eligible for ITC - Input`, ITC_ELIGIBLE_GOODS 3 `Eligible for ITC - Goods`, ITC_INELIGIBLE_17_5 1 `Ineligible as Per Section 17(5)`, ITC_INELIGIBLE_OTHERS 2 `Ineligible - Other`. Exempted tax codes skipped. OBS CONST.
- 5: `From a supplier under composition scheme, Exempt and Nil rated supply` inter/intra (purchases from composition parties use total amount; else exempt/0%/no-tax taxable), `Non GST supply` = 0.
- Table 6 (payment of tax): UNK.
- Flood CESS (state-specific cess) table: intra-state supply split "registered not in furtherance of business" vs "Unregistered", rate, payable.

### 5. GSTR-4 (composition, old quarterly format) OBS G4Ctl, G4C, CST
- Filters: month range, firm, non-tax-as-exempt; Excel only.
- Screen/Excel tables: `4A&B(B2B)` (4A excl. RCM, 4B RCM), `4C(B2BUR)`, `4D(IMPS)`, `5B(CDNR)`, `5B(CDNUR)` (debit notes), `6(TXOS)` Rate of Tax / Turnover / Composition Central Tax / Composition State/UT Tax, `8A(AT)`, `8A(ATADJ)`.
- Sources: PURCHASE, EXPENSE (+PURCHASE_RETURN for 5B); turnover via `loadTurnOverForGSTR4Report`.
- 6(TXOS) rate by composite user type: MANUFACTURER 1%, TRADER 1%, RESTAURANT 5%, SERVICE_PROVIDER 6%; split half CGST/half SGST. Date `01/01/2018` present plus separate manufacturer turnover line → INF (medium): pre-2018 manufacturer rate (2%) handled separately; alternative: other cutoff use.

### 6. GSTR-9 (annual, regular) OBS G9Ctl, G9C
- Filter: Financial Year picker 2017-2018 … 2026-2027 (hard-coded), firm, non-tax-as-exempt. Excel + print.
- Tables/rows present (labels): Pt I basic (GSTIN, Legal/Trade name, FY); 4 (A–N: B2C, B2B, zero-rated export, SEZ, deemed exports, advances, RCM inward, credit/debit notes, amendments, sub-totals); 5 (A–N: export w/o tax, SEZ w/o tax, RCM by recipient, exempted, nil, non-GST, credit/debit notes, `Total Turnover (including advances) (4N + 5M - 4G - 4G1 above)`); 6 (ITC availed: 3B total, inward by Inputs/Capital Goods/Input services, RCM unregistered/registered, imports, ISD, reclaim, TRAN-I/II, ITC-01/02); 7 (reversals rules 37, 37A, 38, 39, 42, 43, 17(5), TRAN); 8 (A `ITC as per GSTR-2B (Table 3(I) thereof)` … K lapse); 9 tax paid; 10–14 next-FY items; 15 demands/refunds; 16 composition/deemed/approval; 17/18 HSN summaries (`hsn_summary_sale`, `hsn_summary_purchase`).
- Computed buckets (key names): sale_purchase_without_reverse_charge_{registered,unregistered}, sale_return_registered, sale_nil_rated, sale_exempted, sale_return_exempted_nil_rated, purchase_reverse_charge(_ecommerce), purchase_purchase_return_{registered,unregistered,without}_reverse_charge_itc_{inputs,capital_goods,input_services}, gstr3b_* ITC (reuses 3B calc `calculateTotalITCFromGSTR3B`). Txn types: SALE, SALE_FA, SALE_RETURN, PURCHASE, PURCHASE_FA, EXPENSE, PURCHASE_RETURN.
- INF (medium): rows without a source bucket (TRAN, ISD, refunds, demands, imports) output 0/blank.

### 7. GSTR-9A (annual, composition) OBS G9ACtl, G9AC
- Title `SIMPLIFIED ANNUAL RETURN FOR COMPOUNDING TAXABLE PERSONS`; FY picker same range.
- Parts: Pt II outward (6: taxable turnover by rate; B Exempted, Nil Rated; C Total; amendments ±), Pt III tax paid (Payable/Paid, Interest, Late fee, Penalty), 7A/7B RCM inward from registered / unregistered, 8A other inward from registered, credit availed on opting out / reversed on opting in, Pt IV previous-FY items (10–14), Pt V demands/refunds, `Turnover (6C+10-12)`.
- Rate by composite type (same CST constants). Txn types: SALE, SALE_FA, SALE_RETURN, PURCHASE, PURCHASE_FA, EXPENSE, PURCHASE_RETURN.

### 8. Sale Summary By HSN OBS HSNC, HSND, HSNHtml, CONST
- Source: SALE + SALE_FA only (no sale return). Grouped by item HSN.
- Filters: date presets (Today, This Month, Last Month, This Quarter, This Year, Financial Year, Custom), firm (`ALL FIRMS`), quick search.
- Grid: #, HSN, TOTAL VALUE, TAXABLE VALUE, IGST AMOUNT, CGST AMOUNT, SGST AMOUNT, CESS, ADD. CESS, FLOOD CESS, OTHER TAXES; unused tax columns auto-hidden. Footer Total Value / Total Items.
- Row click → dialog `HSN/SAC Code - <code>`: ITEM NAME, TOTAL QTY (+unit short name), TOTAL VALUE, TAXABLE VALUE, IGST, CGST, SGST, CESS, ADD. CESS, FLOOD CESS, OTHER TAXES.
- Excel: summary + `Item Details` sheet; print `HSN Wise Sale Summary Report`.
- No UQC column here. UQC appears only in GSTR-1/2 HSN sheets and JSON.
- UQC mapping (`getGSTRUnitByUnitId`): item unit's full name or short name matched case-insensitively to fixed GST UQC list (BAG, BAL, BDL, BKL, BOU, BOX, BTL, BUN, CAN, CBM, CCM, CMS, CTN, DOZ, DRM, GGK, GMS, GRS, GYD, KGS, KLR, LTR, KME, MLT, MTR, MTS, NOS, PAC, PCS, PRS, QTL, ROL, SET, SQF, SQM, SQY, TBS, TGM, THD, TON, TUB, UGS, UNT, YDS); no match → `OTH-OTHERS`; services → `NA-NOT APPLICABLE` (Excel) / `NA` (JSON).

#### SAC Report (follow-up check) OBS SACWiseSummaryReportContainer, SACWiseTransactionReportHTMLGenerator, DAL
- Source: line items of type SERVICE **plus additional charges 1-3 that carry a SAC code** (`getAdditionalChargesWithTransactionsForHSNorSACReport`).
- Txn types: multi-select `INVOICE TYPE` filter; list includes Sale, Sale Order, Sale Return, Purchase, Purchase Order, Purchase Return, Estimate, Proforma, Delivery Challan, Sale FA, Purchase FA, Expense. Unlike the HSN summary, not sale-only.
- Columns: SAC, TOTAL VALUE, TAXABLE VALUE, IGST, CGST, SGST, CESS, ADD. CESS, FLOOD CESS, OTHER TAXES; row click opens item detail. Date presets + firm filter. Print, PDF, Excel (with `Item Details`).
- Whether returns are netted off: UNK.

### 9. Tax Report (`GST Report`) and Tax Rate Report (`GST Rate Report`) OBS TRCtl, TRHtml, TRRCtl, TRRHtml, DAL
- Both: date range (From/To), firm filter; Excel, Print & Share.
- Tax Report (per party): Party Name, Sale Tax, Purchase/Expense Tax; Gulf adds Party TRN + firm TRN. Footer `Total Tax In` / `Total Tax Out`. Sorted by party name.
- Tax Rate Report (per tax code): Tax Name, Tax Percent (`-` for Exempted / Additional CESS), Taxable Sale Amount, Tax In, Taxable Purchase/Expense Amount, Tax Out; tax groups exploded into component rates; separate `Additional CESS` row. Quantity variant label `(Quantity)` exists.
- INF (high): Tax In = tax on sales (output), Tax Out = tax on purchase/expense; alternative: reversed naming. Exact txn types in SQL: UNK.

### 10. Notable gaps seen in code
- GSTR-1 Export/AT/ATADJ, 3B 3.1(b)/(e), 4(A)(1)(2)(4), table 6, 5 Non-GST: zero/hard-coded. OBS.
- JSON only for GSTR-1. No JSON for 2/3B/4/9/9A found. INF (medium; container classes include `json-icon` but handlers are Excel).

---

## Part B — E-invoice and e-way bill

Tags: **OBS** = literal seen (bundle cited); **INF** = inference (confidence; alternative); **UNK** = not found (not found does not mean absent).

### Bundle legend
| Short | dec2 file (prefix) |
|---|---|
| APIU | utilities-AgGridComponentRenderer-ApiUtility-8eec98 (EinvoiceUtility, EWayBillUtility, EinvoiceOnboardUtility, gst helpers) |
| CONST | constants-Constants_Accounting_ChartOfAccount...-d137ef (eInvoiceMapping form config, EinvoiceFields, ewayBillMapping, sub-supply types, env config) |
| EDC | components-...POSBannerEDC_tsx-components-9e9463 (India e-invoice modal, GSP login/registration UI, EinvoiceConstants) |
| SPC | salePurchaseContainer-...-8fc74e (sale form: validations, cancel flows) |
| FIRMDLG | uijsx-UIComponent_jsx_AddEditFirmDialog...-2d3d3a (GenerateEWBDialog, cancel EWB dialog) |
| DAL | dbManager-DBManager_DALLayer_AuditTrails...-d32572 (updateEinvoiceDetails SQL) |
| KMP | default-packages_kmp-shared-core...-df7dcc (error strings) |
| PRINT | printing-ReportHTMLGenerator_AccountStatementHTML...-2a537f |
| GSTST | utilities-Utilities_TxnTypeCellRenderer_gst-status_ts |
| SLIST | uijsx-UIComponent_jsx_sale-invoice_index_tsx |
| IDX1 | UIComponent__Index1.js (AI assistant / query strings) |
| UAE-M | default-features_e-invoicing_src_countries_uae_asps_marmin_index_ts...-5fcf19 |
| UAE-F | default-features_e-invoicing_src_countries_uae_capabilities_einvoice-form_marmin_EInvoiceForm_tsx |
| UAE-DS | ..._status-tracking_marmin_derive-status_ts |
| UAE-PUB | einvoicing-uae-public.bundle.js |
| EINV-IDX | default-features_e-invoicing_src_index_ts...-152889 |
| SVC | services-Services_ItemLibrary_categoryBrandMapping...-3e0cc0 |

### 1. Architecture summary (India)
- Two e-way-bill paths: **ewayV1** (legacy, direct NIC creds: username + `ewbpwd` sent per call to `/api/ns/ewaybill/...`) and **ewayV2** (GSP-based, Bearer Vyapar auth token, `/api/ns/gsp/eway/...`). OBS `ewayV1`/`ewayV2`, `ewbLoginDetails`/`ewbLoginDetailsV2` (APIU, SPC). Default state `ewayBillApiVersion: ewayV1` (SPC). INF (med): V2 is current; V1 kept for already-logged-in legacy users.
- e-Invoice is GSP-only: all calls go to Vyapar backend `/api/ns/gsp/einvoice/...` (APIU). Desktop never calls IRP/NIC directly. OBS.
- Backend base = `Domain.thisDomain` (APIU). Config values seen (CONST): `https://api1.vyaparapp.in`, `https://api2.vyaparapp.in`, `https://staging.vyaparapp.in`, `http://localhost:3000` (dev). INF (med): prod = api1/api2.
- GSP brand: UI says "GST Suvidha Provider (GSP) Login" (EDC). Actual GSP vendor name: UNK. Error "For logging in again you will need new GSP credentials..." key `ERROR_EWAYBILL_LOGIN_TAXPRO_CREDENTIALS` (KMP) — INF (low-med): GSP is TaxPro; alt: just a legacy key name.

### 2. Backend endpoints (record only; not called)
| Method | Path | Purpose | Src |
|---|---|---|---|
| POST | `/api/ns/gsp/einvoice/generate` | generate IRN (Bearer token) | APIU OBS |
| DELETE | `/api/ns/gsp/einvoice` | cancel IRN; body `{irn, cancel_reason:'1', cancel_remarks:'Wrong Entry', platform:2, gstin}` | APIU OBS |
| GET | `/api/ns/gsp/einvoice/print?irn=..&gstin=..` | e-invoice PDF → saved `userData/eInvoices/<IRN>.pdf` | APIU OBS |
| POST | `/api/ns/gsp/einvoice/login` | GSP login via e-invoice portal creds (username, password, deviceId, company ids, isAdmin, phone, firm email/phone, platform 2) | APIU OBS |
| POST | `/api/ns/gsp/eway/login` | step 1 via e-way portal creds → returns phone_number/email for OTP | APIU OBS |
| POST | `/api/ns/gsp/eway/verify` | step 2 OTP verify (otp, username, gspEmail, gspMobile...) | APIU OBS |
| POST | `/api/ns/gsp/eway/generate` | V2 e-way generate | APIU OBS |
| DELETE | `/api/ns/gsp/eway` | V2 cancel; body `{billno, reason, remark, gstin}` | APIU/FIRMDLG OBS |
| GET | `/api/ns/gsp/eway/print?billno=..&gstin=..` | V2 EWB PDF → `userData/eWayBills/<no>.pdf` | APIU OBS |
| POST | `/api/ns/gsp/signup` | GSP signup (password `encrypt()`ed client-side); 201 = success, 401/403 = invalid creds | APIU OBS |
| POST | `/api/ns/gsp/otp/send`, `/api/ns/gsp/otp/verify` | OTP to GSTIN contact for "Add GSTIN"; 404 → GST mapping not found | APIU OBS |
| GET | `/api/ns/gsp/gst` | list GSTINs mapped to user | APIU OBS |
| PATCH | `/api/ns/gsp/migrate` | migrate legacy login using `gspToken` | APIU OBS |
| POST | `/api/ns/ewaybill/generate` | V1 generate (NIC-style payload, plaintext `ewbpwd`) | APIU OBS |
| DELETE | `/api/ns/ewaybill/<no>` | V1 cancel `{cancelRsnCode, cancelRmrk}` | APIU OBS |
| POST | `/api/ns/ewaybill/<no>/print` | V1 PDF | APIU OBS |
| GET | `/api/ns/ewaybill/valid/<encrypt(GSTIN)>[?addr=true][&refresh=true]` | GSTIN validity, `gstInType`, addresses (used for prefill + composition detection) | APIU OBS |
| — | `https://einvoice1.gst.gov.in/`, `https://ewaybillgst.gov.in/` | portal links shown in UI | EDC OBS |

### 3. Eligibility / preconditions (India)
| Rule | Tag |
|---|---|
| e-Invoice only for SALE(1), SALE_FA(60), SALE_RETURN(21): "e-Invoice generation is only supoprted for Sale, Sale FA & Sale Return Txns currently" | OBS SPC |
| Doc type: SALE/SALE_FA → `INV`, else `CRN` (credit note); no DBN | OBS EDC |
| Invoice no. mandatory; full ref no. length > 16 → "Invoice no. should be max 16 digits to generate E-invoice" | OBS SPC |
| Party mandatory & not cash sale: "Party is mandatory for generating an E-invoice" | OBS SPC |
| Place of supply required if party has no GSTIN: "Place of supply is required to generate e-Invoice" | OBS SPC |
| Firm GSTIN required: "Firm GSTIN is required to generate e-Invoice"; "Please fill in the GSTIN to continue generating the e-Invoice/E-Way Bill." | OBS CONST |
| "Error while generating the e-Invoice due to insufficient firm details" | OBS CONST |
| Composition-scheme firms: Generate e-Invoice menu hidden (`!isCompositeSchemeEnabled()`) | OBS SLIST |
| Role permission `UrpRoleAccessHelper.canAdd(EINVOICE_GENERATION)` | OBS SLIST |
| Vyapar account login required: "Login to Vyapar with Phone number/ email to generate e-Invoice (Or e-way bill)." | OBS EDC |
| Turnover: "e-Invoice registration is enabled for user with a turnover greater than 5 crore only." (help text on GSP-unregistered screen; not an in-app turnover check) | OBS EDC; INF (high) no turnover computed in app |
| Tax warning popup `EINVOICE_TAX_WARNING`: "This e-Invoice contains Exempt/non GST items. e-Invoice may not be required. Are you sure..." when txn not taxed | OBS CONST/APIU |
| Context-menu "Generate e-Invoice" in sale list only when no IRN/einvoiceId, txnType SALE, not POS/MPOS sale | OBS SLIST |
| Address change note: "Post e-Invoice generation, the above address will be updated on the Vyapar invoice as well." | OBS EDC |

### 4. GSP login / credentials
- Flow (EDC strings, OBS): GSP Login (GSP Username/Password) → "Haven't registered for GSP? Register Here!" → choose: "Log in via e-Invoice portal credentials" | "Log in via E-way bill portal credentials" (OTP) | "I'm not registered on either portal" (links to portals). "You do not need to register separately on each portal, registering on any ONE portal is sufficient for both."
- Select GSTIN ("Select your GSTIN with which you are creating e-Invoice", "Add Another GSTIN" → OTP to GSTIN contact). OBS EDC/APIU.
- "OTP verification will be done for GSP login for firm GSTIN". OBS EDC.
- Storage: localStorage key `EINVOICE_DETAILS` → `{<companyFileName>: {loggedinGstin:[{gstin, username}]}}`; password not stored locally for GSP. OBS APIU (`saveLoginDetailsToLS`). `isLoggedIn(firmGstin)` gate before generate/print/cancel.
- Legacy V1: `ewbLoginDetails` per company file holds `{userName, gstNumber, password}`; V2 reader blanks password. OBS APIU. INF (med): V1 kept NIC password locally.
- Logout of Vyapar account → `deleteGspDetailsFromLS()`. OBS SVC.
- Errors: "Invalid GSP Credentials", `108: Invalid login credentials` → delete login + reopen GSP form; "GSP user logged out"; "This e-Invoice was created with a different GSTIN. Please log in with correct GSTIN."; same for E-Way Bill. OBS KMP/EDC/SPC.

### 5. e-Invoice form & generate
- Form sections (CONST `eInvoiceMapping`, OBS): sellerDetails, transactionDetails, buyerDetails, dispatchDetails, shippingDetails, exportDetails, ewayBillDetails, valueDetails, itemDetails, batchDetails.
- transactionDetails: Supply type `B2B | SEZWP | SEZWOP | EXPWP | EXPWOP | DEXP` (default B2B); IGST on intra Y/N; e-commerce GSTIN; Transaction type `Regular | Bill to - Ship to | Bill From-Dispatch from | Combination of 2 & 3`; reverse charge Y/N; "Export details available?"; "E-way Bill details?" Y/N. OBS.
- Export: Shipping bill no/date, Port code, Refund claim, Additional currency, Country code; buyer export GSTIN `URP`, pincode `999999`. OBS CONST/EDC.
- Payload `data_source:'erp'`, `platform:2`, seller/buyer/value/item_list, optional dispatch/ship/ewaybill_details (transportation_distance sent ''). OBS APIU. INF (med): distance auto-computed by IRP.
- Response fields read: `Irn, SignedQRCode, EwbNo, EwbDt, AckNo, AckDt`. OBS EDC.
- Persist (DAL SQL, OBS): `kb_transactions.txn_irn_number`, `txn_einvoice_qr`; if EwbNo → `txn_eway_bill_number`, `txn_eway_bill_generated_date`, `txn_eway_bill_api_generated=1`; AckNo/AckDt merged into txn additional-details JSON; billing/shipping address & place of supply may be overwritten; party address + item HSN may be updated.
- Success msg "e-Invoice successfully generated"; failure "E-Invoice generation failed". OBS EDC.

### 6. Statuses (India)
- Persisted states only: **generated** (IRN set), **cancelled** (`cancelled_einvoice_date` set), **not generated**. OBS IDX1 "Only with this e-invoice state: generated, cancelled, not_generated"; DAL; APIU `hasEInvoice`/`hasActiveEInvoice`.
- No persisted pending/failed/rejected for India. INF (high). `EINVOICE_STATUS {PENDING 0, APPROVED 1, REJECTED 2, VALIDATION_FAILED 3}` lives in `transaction_attributes.einvoice_status` and is UAE-only. OBS UAE-M.
- e-Way state: generated via app / entered manually / none. OBS IDX1 "generated (on the portal through the app), entered (number typed), none". `txn_eway_bill_api_generated` flag distinguishes. OBS GSTST.

### 7. Cancel flows
- e-Invoice cancel: "Do you want to cancel the existing e-invoice?" → DELETE with **hard-coded** reason `'1'` / remark `'Wrong Entry'` (no reason picker). OBS APIU. On 200: sets `cancelled_einvoice_date`, msg "e-Invoice Cancelled Successfully", deletes cached PDF, and for SALE shows cancel-invoice popup (`showCancelInvoicePopup`). OBS SPC.
- 24h cancel window: UNK (no 24h/86400000 check near e-invoice found; INF med: enforced server/IRP side).
- After cancel, menu "View Cancelled e-Invoice". OBS SPC.
- e-Way cancel dialog "Cancel current E-way Bill": reasons `1 Duplicate, 2 Order Cancelled, 3 Data Entry mistake, 4 Others` + "Cancel Remark". OBS FIRMDLG. After success: "E-Way Bill cancelled successfully. Do you want to cancel invoice on Vyapar app as well?" OBS SPC. Error "E-Way Bill cancelled at NIC but clearing it on the transaction failed". OBS APIU.
- Invoice-cancel guarded: "This transaction cannot be cancelled as e-Invoice is generated. Please cancel e-Invoice first." / same for e-way bill. OBS KMP.
- Edit/delete lock: "Cannot Edit or Delete This Transaction, As e-Invoice is already generated"; bulk delete: "Transactions with closed cheques, EDC payments or e-Invoices can't be deleted". OBS KMP/PrintCenter.

### 8. Print
- Invoice PDF block "e-Invoice:" with **IRN**, **Ack. No**, **Ack. Dt** and QR image generated from `txn_einvoice_qr` (`generateQRCodeForEinvoice`, 200px*scale). Shown only if IRN present. OBS PRINT.
- "E-way Bill number:" row on invoice. OBS PRINT.
- Whether cancelled IRN still prints: UNK.
- Note: "Print Acknowledgement" setting (`SETTING_PRINT_ACKNOWLEDGMENT`) is a delivery-acknowledgement slip, unrelated to IRP Ack. INF (high).

### 9. e-Way Bill details
| Item | Value | Tag |
|---|---|---|
| Txn types for generate | SALE, SALE_FA, DELIVERY_CHALLAN; number-only field also PURCHASE, PURCHASE_FA | OBS APIU `canGenerateEwayBillForTxnType`/`canShowEwayBillNumberForTxnType` |
| Doc type | Delivery Challan / Bill of Supply (composition GSTIN) / Tax Invoice | OBS APIU |
| Supply type | outward (`'O'` V1) | OBS APIU |
| Sub-supply | Sale: Supply only. DC: SKD/CKD/Lots, For Own Use, Line Sales, Recipient Not Known, Exhibition or Fairs, Others (desc ≤20 chars, `[a-zA-Z0-9.]`). GSTIN-locked (party GSTIN = own) for Recipient Not Known/For Own Use/Exhibition/Line Sales | OBS CONST |
| Transaction type | 1 Regular, 2 Bill to-Ship to, 3 Bill from-Dispatch from, 4 Combination | OBS CONST |
| Transport | Transporter Name, Transporter ID (GSTIN 15), Approx Distance km (mandatory, "Should be between 1 to 4000"), Mode 1 Road/2 Rail/3 Air/4 Ship, Vehicle Type R Regular/O Over Dimensional Cargo, Vehicle No. (Road), Transporter Doc No. (non-road) | OBS CONST/FIRMDLG/APIU |
| Part A/B | label "Part B" over transport section; "Please either provide transporter ID or vehicle no." | OBS FIRMDLG |
| Other territory | state code 97, pincode 999999 | OBS CONST |
| Items | HSN mandatory ("Enter HSN code for items"), additional cess per line | OBS FIRMDLG |
| Validations | invoice no mandatory, ≤16 chars; invoice date not future ("Invoice date for E-way Bill should be less than current date"); party mandatory; place of supply; V1 needs some tax ("Invoice should have some taxable value"); firm GSTIN mandatory | OBS SPC/KMP |
| ₹50,000 | only for composite users: "Total amount should be atleast 50000 for composite users"; no general ₹50k gate | OBS SPC |
| Errors | 721 pincode distance unavailable; "E-way bill number already generated on this document number..."; "Unable to generate E-way Bill. Please fill correct details." | OBS APIU/FIRMDLG |
| Without e-Invoice | allowed; warning `EINVOICE_EWAY_BILL_WARNING` for verified-GSTIN B2B: "It is recommended to generate e-Invoice along with E-Way Bill. Are you sure you want to generate E-Way Bill alone?" | OBS CONST/APIU |
| Via e-Invoice | "E-way Bill details?"=Y → EWB returned with IRN | OBS CONST/EDC |
| Validity / valid-upto | UNK | UNK |
| Extend validity / update Part-B / vehicle update | UNK | UNK |
| Settings | "Enable E-Way Bill Number" (`SETTING_ENABLE_EWAY_BILL_NUMBER`), "Enable generate E-Way Bill Number" (`SETTING_GENERATE_ENABLE_EWAY_BILL_NUMBER`) | OBS Settings/KMP |

### 10. Lists, GST-status renderer, reports
- GSTST (OBS): column header "GST Status"; labels `EWB` ("e-Way Bill Generated"), `EInv` ("e-Invoice Generated"), `EWB · EInv`, '' ; filter options EWB / EInv / "Not Generated". EWB counted only if bill no non-empty AND `api_generated==1` (manually typed numbers don't count). `hasEInvoice(row, isUae)`: India = IRN present & not cancelled; UAE = einvoiceId. EInv filter removed when `canHaveEInvoice=false`.
- SLIST (OBS): `gstStatus` column hidden by default (`hide:true`), shown via `shouldShowGstStatusColumn` when any row has a label; Transaction column hides "(e-Invoice)" suffix (`hideEInvoiceSuffix`) but filter `matchesAnyEInvoiceState`.
- Txn-type label suffix "(e-Invoice)" e.g. 'CREDIT NOTE (E-INVOICE)' via `eInvoiceLabelSuffix`/`getTxnTypeForUIIncludingEinvoice`. OBS APIU.
- GSTR-1: option "Remove e-invoice txn from report". OBS GSTR1 bundle/APIU.
- Bulk e-invoice / bulk e-way generation: UNK (no strings found).
- AI assistant prompts (IDX1, OBS): "Which of my sale invoices in {month} have no e-invoice generated yet?", "E-invoice IRN numbers with invoice numbers for {month} in Excel.", "Which vehicle number was used on each e-way bill?".

### 11. UAE (secondary)
- Plugin architecture: `EInvoiceHost`, `EInvoiceAspProvider`, country plugin loaded per country; ASP = **Marmin** ("Choose Marmin as your E-invoice provider (ASP)"). OBS EINV-IDX/UAE-M.
- Backend base `/api/ns/ib-einvoice`: `/<asp>/signin`, `/<asp>/update/BP`, `/<asp>/invoices/<txn>`, `/<asp>/invoices/statuses`, `/<asp>/invoices/<id>/<x>/download`, `/api/ns/ib-einvoice/AE/code-list-mapping`; JWT header `ib-einvoice-jwt`. OBS UAE-M/UAE-PUB.
- Onboarding: EmaraTax (`https://eservices.tax.gov.ae/`); steps TIN → EMAIL → ORG_OTP → TIN_OTP (first/second) → CONFIRM; TIN "10 digits and start with 1"; TRN "15 digits, start with 1 and end with 01 or 03". Guide PDF on vypcdn S3. OBS UAE-M.
- TIN logout per firm ("You'll be logged out from E-Invoicing for this firm..."). OBS UAE-M.
- Txn types SALE(1), SALE_RETURN(21), SALE_FA(60). Invoice date not future and within **14 days** ("E-Invoice can only be generated within 14 days of the ..."). OBS UAE-M/UAE-F.
- Status: `deriveStatus(overallStatus)`: APPROVED/VALIDATION_PASSED→APPROVED, REJECTED, VALIDATION_FAILED, else PENDING; channel statuses c3/c5 REJECTED → REJECTED; polling `pollOneByEinvoiceId`; stored in `transaction_attributes.einvoice_id/status/metadata`. OBS UAE-DS/APIU/DAL.
- Errors: FTA service down/maintenance; "An e-invoice already exists for this transaction."; tx modified after form opened. OBS UAE-M/EINV-IDX.
- Oman (Fawtara) referenced in settings copy only. OBS Settings.

### 12. Open UNKs
- 24h IRN cancel window enforcement; e-way validity/extend/Part-B update; bulk generation; GSP vendor identity; print of cancelled IRN; server-side status for failed India attempts.

---

## Part C — Tax engine, settings, TCS/TDS, VAT

Tags: OBS = literal seen (bundle cited); INF = inference (confidence; alternative); UNK = not found (not proof of absence).
Builds on findings/D.md (settings key map, defaults switch, tax-type enum); rows reused from there are marked "(D.md)".

### Bundle legend
| Short | Bundle (dec2/) |
|---|---|
| TAXSETUP | companySetup-CompanySetup_TaxSetup_ts |
| DAL | dbManager-DBManager_DALLayer_AuditTrails_AuditTrailsDAL_ts-...-d32572 (DataInserter, migrations, SqliteDBReadHelper) |
| VATDAL | dbManager-DBManager_DALLayer_creditLine_creditLineDAL_ts-DBManager_DALLayer_vatReport_VatRepo-27e00c (tax-code query generator + VatReportDAL) |
| CONST | constants-Constants_Accounting_ChartOfAccount_AccountCategoryHierarchy_ts-...-d137ef |
| CONSTDOM | constants-Constants_AnalyticsConstant_js-Constants_Domain_ts-...-bb5125 |
| COMP | constants-Constants_CompositeSchemeTaxRate_js-Constants_CompositeUserType_js |
| CACHE | caches-Cache_CustomFieldsCache_js-...-d9b725 (TaxCodeCache) |
| BIZ | bizLogic-BizLogic_AccountInfo_ts-...-db3159 (GSTR-1 validation rules) |
| UTIL | utilities-AgGridComponentRenderer-ApiUtility-8eec98 |
| UIJSX | uijsx-UIComponent_jsx_AddEditFirmDialog_jsx-...-2d3d3a (party dialog, HSN dialog, e-way) |
| SPC | salePurchaseContainer-UIComponent_jsx_SalePurchaseContainer_PaymentTransaction_jsx-...-8fc74e |
| SET | settings-UIComponent_jsx_Settings_Settings_jsx-...-7e75a4 |
| KMP | default-packages_kmp-shared-core_runtime_vyapar-shared-core_js-...-df7dcc |
| ENUMS | enums-Enums_AuditTrails_AuditTrailFieldChangeLogState_ts-...-1cc803 (TCS/TDS catalogs) |
| IDX1 | UIComponent__Index1.js |
| HSNPRE | interfaceForHSN.bundle.js |
| PRT | printing-ReportHTMLGenerator_AccountStatementHTML_ts-...-2a537f |
| TALLY | utilities-Utilities_dataImportToVyapar_TallyImportManager_ts |
| EINV | components-components_EDCPayments_components_onboardingComponents_POSBannerEDC_tsx-...-9e9463 |
| GSTR4C | uicontroller-UIControllers_GSTR4ReportController_js |
| TCSR / TDSR | reports-UIComponent_jsx_Reports_TcsReport_jsx / reports-UIComponent_jsx_Reports_TdsReport_tsx |
| TCSH / TDSH | printing-ReportHTMLGenerator_TcsReportHTMLGenerator_js / ..._TdsReportHTMLGenerator_ts |
| VATUI | components-components_AuditTrails_AuditTrails_tsx-...-9277be (VAT report constants + row builder live here) |
| VATT / VATH / VATM | components-components_reports_vatReport_VatTable_tsx / printing-ReportHTMLGenerator_VatReportHTMLGenerator_ts / models-Models_vatReports_VatReportModel_ts |
| SH1* | reports-..._ScheduleH1Report_index_ts, ..._schedule-h1-report_utils_ts, ..._views_table-section_utils_udf-utils_ts, printing-ReportHTMLGenerator_ScheduleH1ReportHTMLGenerator_ts, redux-..._schedule-h1-report-thunks_ts-...-92e8f8 |

### 1. Tax setup per country (first-run)
| Item | Finding | Tag |
|---|---|---|
| Dispatcher | `TaxSetup.setupTax(country)`: INDIA -> setupIndiaTax; `isGulfCountryByCountry` -> setupGulfTax; NEPAL -> setupNepaliTax; then sets `SETTING_TAX_SETUP_COMPLETED`='1'. Other countries: no default taxes | OBS TAXSETUP; "no taxes elsewhere" INF (high) |
| Gulf countries | UAE, SAUDI_ARABIA, BAHRAIN, KUWAIT, OMAN, QATAR, plus emirates (ABU_DHABI, AJMAN, ...) as pseudo-countries | OBS CONST |
| India defaults | loop over half-rates `[0, 0.125, 1.5, 2.5, 6, 9, 14, 20]`; each inserts `IGST@{2x}%` (rate type IGST), `SGST@{x}%`, `CGST@{x}%`, then group `GST@{2x}%` (code type group) + 2 kb_tax_mapping rows (group->SGST, group->CGST). Finally inserts `Exempt` (rate 0, rate type Exempted) | OBS DAL (setupIndiaTax) + VATDAL (getInsertQueryFor*TaxRate) |
| India resulting slabs | IGST/GST 0, 0.25, 3, 5, 12, 18, 28, 40 %; SGST/CGST 0, 0.125, 1.5, 2.5, 6, 9, 14, 20 % | INF (high) from above arithmetic |
| Gulf defaults | `VAT@5%` (rate type OTHER), `Exempt` (OTHER), `VAT 0%` (OTHER); idempotent (select-before-insert) | OBS DAL setupGulfTax, VATDAL |
| Nepal defaults | `VAT 13%`, `Exempt`, `VAT 0%` (all rate type OTHER) | OBS DAL setupNepaliTax, VATDAL |
| Legacy seed (old DB migration) | CGST/SGST 0/2.5/6/9/14, IGST 0/5/12/18/28, GST 0/5/12/18/28 groups (ids 16-20) mapped to CGST/SGST ids | OBS DAL (migration block) |
| VAT 0% migration | migration inserts `VAT@0%` (OTHER) if missing; runtime "ensureVat0TaxCode" | OBS DAL, BIZ |
| Cess / state cess / UTGST seeds | none created by setup | INF (high): user-created via Add Tax Rate |

### 2. Tax data model (SQLite)
| Table / col | Meaning | Tag |
|---|---|---|
| `kb_tax_code` (tax_code_id PK, tax_code_name, tax_rate, tax_code_type, tax_rate_type, tax_code_date_created/modified) | one row per rate or group | OBS DAL/CONST col map |
| tax_code_type | `taxRate`=0, `taxGroup`=1 | OBS CONST |
| tax_rate_type | SGST 1, CGST 2, IGST 3, OTHER 4, CESS 5, Exempted 6, STATE_SPECIFIC_CESS 7, TCS 8, TDS 9; `GST`=null (used for GST groups) | OBS CONST |
| `kb_tax_mapping` (tax_mapping_id, tax_mapping_group_id -> kb_tax_code, tax_mapping_code_id -> kb_tax_code, dates) | group membership (group = sum of member rates) | OBS DAL CREATE TABLE |
| Group classification | NON_GST_IGST 0, PURE_IGST 1 (IGST rate), IMPURE_IGST 2 (IGST+cess), PURE_GST 3 (CGST+SGST), IMPURE_GST 4 (CGST+SGST+cess); any OTHER/Exempted member -> NON_GST | OBS CACHE getTaxCodeGSTType |
| Items | item_tax_id, item_tax_type (sale incl/excl), item_tax_type_purchase, item_tax_type_wholesale_price, item_hsn_sac_code, item_additional_cess_per_unit, tax_basis | OBS col map |
| Inclusive enum | TaxTypeEnum INCLUSIVE 1 / EXCLUSIVE 2; item_tax_type default 2 (migration) | OBS KMP, DAL |
| tax_basis enum | LineItemTaxCalculationTypeEnum ACTUAL_TAX 0 / DEEMED_TAX 1 | OBS KMP. INF (med): DEEMED = MRP-based tax (SETTING_MRP_TAX_ENABLED); alt: other deemed-value rule |
| Line items | lineitem_tax_id, lineitem_tax_amount, lineitem_additional_cess, lineitem_itc_applicable, tax_basis | OBS |
| Transactions | txn_tax_id, txn_tax_percent, txn_tax_amount, txn_tax_inclusive, txn_place_of_supply, txn_reverse_charge, txn_itc_applicable, txn_tcs_tax_id/amount, txn_tds_tax_id/amount; extra charges ac1..3 have own tax ids/amounts | OBS col map, VATM |
| Party | name_customer_type, name_gstin_number, name_verified_gstin, name_state, name_tin_number | OBS |
| Firm | firm_gstin_number, firm_state, firm_tin_number, firm_tax_invoice_prefix/number | OBS |
| TCS rates | `kb_tcs_tax_rates` (tcs_tax_id, tcs_tax_name, tcs_tax_percentage, tcs_tax_nature_of_collection_id, created_date, modified_date) | OBS |
| TDS rates | `tds_tax_rates` (id, name, percentage, section_id) | OBS |
| Edit lock | rate used in a txn cannot be edited/deleted ("To edit this TCS rate, delete the related transactions."; `isTcsRateUsedInTransaction`, `isTdsRateUsedInTransaction`, `canUpdateTaxRate`, ERROR_TAX_RATE_USED_IN_EXTRA_CHARGES) | OBS SET/DAL |

#### Add Tax Rate / Group UI
| Item | Finding | Tag |
|---|---|---|
| Rate-type dropdown | Other (always), SGST, CGST, IGST (allowed when India/GST), CESS, `Flood CESS` (= STATE_SPECIFIC_CESS) | OBS SET getTaxTypeList |
| Cess option gating | Remote-config `HIDE_UNUSED_CESS_KILL_SWITCH`==1 -> CESS/Flood CESS only shown if already that type; else always shown | OBS UTIL getCessTaxTypeVisibility |
| Dialog titles | Add Tax Rate / Edit Tax Rate / Add Tax Group / Edit Tax Group | OBS SET |
| Additional cess | per-unit amount on item ("Additional Cess Per Unit"; "Only positive numbers are allowed in Additional Cess per Unit."); print header default `Ad. CESS` | OBS strings, KMP default |
| UTGST | Not a stored type. Print-time label: firm state in UT set -> SGST shown as "UTGST" (`stateTaxPlace`). UT set = andaman & nicobar islands, lakshadweep, daman & diu, chandigarh, dadra & nagar haveli & daman & diu, ladakh (Delhi/Puducherry/J&K excluded) | OBS PRT, CONST isUnionTerritory |
| Tally import | SGST_UTGST voucher type mapped to SGST | OBS TALLY |

### 3. GST / tax settings (keys, labels, defaults)
Labels/help from SET; db keys/defaults from KMP (see D.md, D_settings_help.tsv). `g6w()` = app edition is Alankit or ApnaPay (partner builds); `c6w()` = standard Vyapar edition. Neither is a country check (OBS KMP, follow-up check). How India gets GST on: see table below.
| Key | DB key | UI label (group) | Default |
|---|---|---|---|
| SETTING_GST_ENABLED | VYAPAR.GSTENABLED | Enable GST (miscGSTSettings) | g6w()?'1':'0' |
| SETTING_HSN_SAC_ENABLED | VYAPAR.HSNSACENABLED | Enable HSN/SAC Code (gstSettingsList) | g6w()?'1':'0' |
| SETTING_ENABLE_PLACE_OF_SUPPLY | VYAPAR.ENABLEPLACEOFSUPPLY | Enable Place of Supply | g6w()?'1':'0' |
| SETTING_ENABLE_REVERSE_CHARGE | VYAPAR.ENABLEREVERSECHARGE | Reverse Charge — "Enables reverse charge for your purchase transaction" | '0' |
| SETTING_ENABLE_ADDITIONAL_CESS_ON_ITEM | VYAPAR.ADDITIONALCESSONITEMENABLED | Additional Cess On Item | '0' |
| SETTING_IS_COMPOSITE_SCHEME_ENABLED | VYAPAR.COMPOSITESCHEMEENABLED | Composite Scheme | '0' |
| SETTING_COMPOSITE_USER_TYPE | VYAPAR.COMPOSITEUSERTYPE | (dropdown, compositeSchemeList) | computed (KMP enum) |
| SETTING_ENABLE_EWAY_BILL_NUMBER | VYAPAR.ENABLEEWAYBILLNUMBER | Enable E-Way Bill Number | '0' |
| SETTING_GENERATE_ENABLE_EWAY_BILL_NUMBER | VYAPAR.ENABLEGENERATEEWAYBILLNUMBER | Generate E-way Bill no. | not in default switch |
| SETTING_TAX_COLLECTED_AT_SOURCE_ENABLED | VYAPAR.TCSENABLED | Enable TCS | '0' |
| SETTING_TDS_ENABLED | VYAPAR.TDS_ENABLED | Enable TDS | '0' |
| SETTING_EINVOICE_ENABLED | VYAPAR.EINVOICEENABLED | E-Invoicing | A:'1'/B:'' |
| SETTING_SHOW_GSTR1_ERRORS | VYAPAR.SHOW_GSTR1_ERRORS | Show GSTR-1 Errors (accountingModuleSettings) | A:'1'/B:'' |
| SETTING_TAX_ENABLED | VYAPAR.TAXENABLED | Transaction wise Tax | '0' |
| SETTING_ITEMWISE_TAX_ENABLED | VYAPAR.ITEMWISETAXENABLED | Item wise Tax | '0' |
| SETTING_ENABLE_INCLUSIVE_EXCLUSIVE_TAX_ON_TRANSACTION | VYAPAR.INCLUSIVEEXCLUSIVETAXONTRANSACTION | Inclusive/Exclusive Tax on Rate(Price/Unit) | '1' |
| SETTING_INCLUSIVE_TAX_ON_OUTWARD_TXN / _INWARD_TXN | VYAPAR.INCLUSIVETAXONOUTWARDTXN / INWARDTXN | Pricing (POS) | '2' (exclusive) |
| SETTING_TXN_WISE_<TYPE>_TAX_ID | VYAPAR.TXN_WISE_<TYPE>_TAX_ID | last txn-level tax per type | '0' |
| SETTING_MRP_TAX_ENABLED | mrp_based_tax_enabled | Calculate Tax based on MRP — "Calculates GST on MRP instead of the selling price." | not in switch |
| SETTING_TAXINVOICE_ENABLED | VYAPAR.TAXINVOICEENABLED | Enable Tax Invoice | '0' |
| SETTING_PRINT_TAX_DETAILS | VYAPAR.SETTINGPRINTTAXDETAILS | Tax Details — "Print Tax distribution of multiple taxes applied on transaction" | '1' |
| SETTING_PRINT_TINNUMBER | VYAPAR.PRINT.TINNUMBER | GSTIN on Sale | c6w()?'0':'1' ('0' on standard Vyapar edition; India first-run sets GSTIN fields on) |
| SETTING_PRINT_HSNCODE_ENABLED | VYAPAR.PRINTHSNCODEENABLED | HSN/SAC Code (print) | '1' |
| SETTING_PRINT_BILL_OF_SUPPLY_FOR_NON_TAX_TXN | VYAPAR.PRINTBILLOFSUPPLYFORNONTAXTXN | Bill of Supply for Non Tax Transaction | '0' |
| SETTING_SHOW_ITEM_HSN_SAC_CODE_IN_LINE_ITEM | VYAPAR.SHOW_ITEM_HSN_SAC_CODE_IN_LINE_ITEM | (line-item column) | A:'0'/B:'' |
| SETTING_INCLUDE_VAT_ZERO_RATED | include_vat0_under_zero_rated | Include VAT 0% under Zero-rated (VAT report) | A:'1'/B:'' |
| SETTING_PRINT_GULF_COUNTRY_QR_CODE | VYAPAR.PRINTGULFCOUNTRYQRCODE | QR Code on Invoice | A:'1'/B:'0' |
| VYAPAR.GSTR1_TURNOVER_RANGE | (GSTR-1 business turnover) values UP_TO_5CR / ABOVE_5CR | A:null/B:'' | OBS BIZ, KMP |
| VYAPAR.LITE_SALE_TAX_ENABLED | lite-sale tax toggle | A:'0'/B:'' |

How GST actually gets switched on (follow-up check, OBS):
| Trigger | Effect | Source |
|---|---|---|
| First-run setup, country = India | sets GST, HSN/SAC, item-wise tax, item-wise discount, TIN/GSTIN field, place of supply = '1'; transaction-wise tax = '0' | FtuLogin, AppLayout/HomePage controller |
| First-run setup, VAT branch | place of supply on only for UAE/emirates | same |
| User turns Enable GST on | also turns on HSN/SAC, item-wise tax, GSTIN field, place of supply; switches print theme to THEME_10 | SET enableGSTCallback |
| User turns Enable GST off | also turns off HSN/SAC, place of supply, additional cess, reverse charge, composite scheme | SET enableGSTCallback |

- Composite help text (SET OBS): "If your company is registered under Composite GST Scheme... select the category of your business among ... Manufacturing or Trader(Goods) or Restaurant."
- Enable GST help (SET OBS): applies GST on sale, purchase and other txns; GSTR-1/3B generated.
- Txn-tax + item-tax conflict: confirm "According to Government there should not be tax on tax..." (D.md, OBS SET).
- Place of supply / state-of-supply setting: only SETTING_ENABLE_PLACE_OF_SUPPLY found; separate "state of supply" key UNK.

### 4. GSTIN, states, party GST type
| Item | Finding | Tag |
|---|---|---|
| GSTIN regex (`GSTINregex`) | alternation of 8 patterns: regular `^\d{2}[A-Za-z]{5}\d{4}[A-Za-z][0-9A-Za-z][Zz0-9A-Ja-j][0-9A-Za-z]$`; UN/OIDAR `^\d{4}[A-Z]{3}\d{5}[UO]N[A-Z0-9]$`; NR `^\d{4}[A-Za-z]{3}\d{5}NR[0-9A-Za-z]$`; TDS/TCS-type (Z at pos 14 with 13th 1-9/A-Z), `^\d{4}AR\d{7}Z\d$`, govt-dept `^\d{2}[A-Za-z]{4}\d{5}[A-Za-z]\d[Zz1-9A-Ja-j][0-9A-Za-z]$`, `^\d{4}[A-Za-z]{3}\d{5}\dZ\d$`, `...[1-9A-Za-z]C[0-9A-Za-z]$` | OBS CONSTDOM, CONST |
| Length | VALID_GSTIN_LENGTH = 15 | OBS UIJSX/EINV |
| Checksum (15th char mod-36) | no checksum routine found; validation = regex only (`isGSTINValid` = regex.test) | UNK (OBS regex-only in UTIL) |
| State from GSTIN | first 2 digits -> stateWithCode (`getGSTINState`, `getGSTINStateCode`, `detectStateCodefromGstin`); GSTR-1 rules `STATE_GSTIN_MISMATCH` "State doesn't match with GSTIN No." | OBS UTIL, BIZ |
| Online verify | `verifyGSTINApi` (firm/party dialog; states GSTIN_VERIFYING/VERIFIED/UNVERIFIED; fills address, `partyGstinType`); GSP endpoint `/api/ns/gsp/gst` | OBS UIJSX, UTIL. Exact verify URL UNK |
| State code list (stateWithCode) | 1 Jammu & Kashmir, 2 Himachal Pradesh, 3 Punjab, 4 Chandigarh, 5 Uttarakhand, 6 Haryana, 7 Delhi, 8 Rajasthan, 9 Uttar Pradesh, 10 Bihar, 11 Sikkim, 12 Arunachal Pradesh, 13 Nagaland, 14 Manipur, 15 Mizoram, 16 Tripura, 17 Meghalaya, 18 Assam, 19 West Bengal, 20 Jharkhand, 21 Odisha, 22 Chhattisgarh, 23 Madhya Pradesh, 24 Gujarat, 25 Daman & Diu, 26 Dadra & Nagar Haveli & Daman & Diu, 27 Maharashtra, 29 Karnataka, 30 Goa, 31 Lakshadweep, 32 Kerala, 33 Tamil Nadu, 34 Puducherry, 35 Andaman & Nicobar Islands, 36 Telangana, 37 Andhra Pradesh, 38 Ladakh. (No 28, 96, 97 "Other Territory") | OBS CONST |
| Code format | getStateCode pads <10 to 2 digits; display `"29-Karnataka"` (getStateCodeWithName) | OBS CONST, SET sample |
| UAE emirates | EMIRATES_CODE_TO_NAME 1 Dubai, 2 Abu Dhabi, 3 Sharjah, 4 Ajman, 5 Umm Al Quwain, 6 Ras Al Khaimah, 7 Fujairah; state list switches to emirates when isCurrentCountryUAE | OBS CONST |
| Party GST type (name_customer_type) | UNREGISTERED 0 "Unregistered/Consumer", REGISTERED_NORMAL 1 "Registered Business - Regular", REGISTERED_COMPOSITE 2 "Registered Business - Composition" | OBS CONST enum + UIJSX dropdown |
| SEZ / Overseas party type | not a party GST type option. "SEZ Unit" appears only as GSTIN-verification-derived `partyGstinType` in e-way bill flow (state code forced 99 / "OTHER COUNTRY") | OBS UIJSX. Overseas type UNK |
| GSTR-1 GST_TYPE | REGISTERED / UNREGISTERED / COMPOSITE / UNKNOWN; rules PARTY_GSTIN_MISSING_REGISTERED "Empty GSTIN No. with registered GST type", PARTY_GSTIN_UNREGISTERED "GSTIN No. available but unregistered GST type", PARTY_STATE_EMPTY "No state selected. Party will be treated as intra-state" | OBS BIZ |
| Firm GSTIN quirk | GSTR-1 rules read firm GSTIN via `getFirmHSNSAC()` (setter `setFirmHSNSAC`) | OBS BIZ/SET. INF(med) legacy naming |

### 5. Intra vs inter-state decision
| Item | Finding | Tag |
|---|---|---|
| Entry point | `TaxCodeCache.getTaxCodeBasedOnPlaceOfSupply(taxId, txnType, party, firm, placeOfSupply)`; returns input unchanged if country != India | OBS CACHE |
| Sale-side types | SALE, SALE_RETURN, ESTIMATE, PROFORMA, DELIVERY_CHALLAN, SALE_ORDER, SALE_FA: compare firm state (default firm if none) vs POS | OBS CACHE |
| Purchase-side types | PURCHASE, EXPENSE, PURCHASE_RETURN, PURCHASE_ORDER, PURCHASE_FA, JOB_WORK_OUT: compare party state vs POS (only when party given) | OBS CACHE |
| Rule | firm/party state empty, POS empty, or state not in list -> intra; equal (case-insens.) -> intra; else inter. Invalid POS name blanked first | OBS CACHE |
| Swap | intra + tax is PURE_IGST/IMPURE_IGST -> replaced by GST group with same total rate (PURE_GST/IMPURE_GST); inter + PURE_GST/IMPURE_GST -> replaced by IGST code with same rate. First match by tax_rate in cache. Non-GST/OTHER/Exempt untouched | OBS CACHE getCorrespondingGSTCode |
| Validation | GSTR-1: "GST on interstate / IGST on intrastate" flagged; CGST&SGST must both exist and be equal (D.md) | OBS BIZ |
| Export / SEZ (with/without payment) | no txn-level export flag found; only e-invoice "Supply code type": B2B (default), SEZWP "With SEZ payment", SEZWOP "SEZ without payment", EXPWP, EXPWOP, DEXP "Deemed Export"; IGST_ON_INTRA Y/N (default N) | OBS CONST e-invoice field config. Txn export flag UNK |
| Reverse charge | checkbox shown only for PURCHASE and PURCHASE_RETURN when Reverse Charge setting AND GST enabled; stored txn_reverse_charge; payable = total - reverseChargeAmount + roundOff | OBS SPC, UIJSX calculateBalanceWhenReverseChargeEnabled |
| ITC | txn_itc_applicable / lineitem_itc_applicable; `isITCEligible(...)` in totals | OBS col map, SPC. Values UNK |

### 6. Composite (composition) scheme
| Item | Finding | Tag |
|---|---|---|
| User types | MANUFACTURER 0, TRADER 1, RESTAURANT 2, SERVICE_PROVIDER 3 | OBS COMP |
| Rates (%) | TRADER 1, MANUFACTURER 1, RESTAURANT 5, SERVICE_PROVIDER 6 | OBS COMP |
| Dropdown labels | 'Trader(Goods) 1.0%' (1), 'Manufacturer 1.0%' (0), 'Restaurant 5.0%' (2), 'Service Provider 6.0%' (3) | OBS CONST compositeSchemeList |
| Sale-side block | when GST on + composite setting on, txn types SALE, SALE_RETURN, ESTIMATE, PROFORMA, SALE_ORDER, DELIVERY_CHALLAN, SALE_FA cannot carry GST/cess; error "Your composition scheme setting is enabled. Thus, you cannot charge GST and cess. Please remove tax from all items to save." | OBS CONST, UTIL, KMP |
| Purchase-side block | PURCHASE, EXPENSE, PURCHASE_RETURN, PURCHASE_ORDER, JOB_WORK_OUT (+1 more) from party with REGISTERED_COMPOSITE: same block, msg "This party's GST type is saved as a composition scheme..." | OBS CONST/UTIL/KMP |
| Allowed taxes | tax codes made only of OTHER-type rates still allowed (`isTaxCodeMadeOnlyOfOthers`) | OBS UTIL getDisallowedCompositeTaxIds |
| Kill switch | remote config COMPOSITE_TAX_VALIDATION_KILL_SWITCH | OBS UTIL |
| Composite tax calc | GSTR-4 6(TXOS): turnover x rate/100/2 each as "Composition Central Tax Amount" and "Composition State/UT Tax Amount" | OBS GSTR4C |
| E-way bill | composite users: "Total amount should be atleast 50000 for composite users" | OBS SPC |
| Bill of supply | Sale header becomes "Bill of Supply" when `printBillOfSupplyForNonTaxInvoice()` and txn has no tax; not tied to composite flag directly | OBS BIZ (header switch). INF(med) composite users rely on this setting; alt: unseen composite-specific title path |

### 7. TCS and TDS
#### Setup
| Item | Finding | Tag |
|---|---|---|
| Enable | SETTING_TAX_COLLECTED_AT_SOURCE_ENABLED ("TCS or Tax Collected at Source is the tax that vendors collect from their customers at the time of sale."), SETTING_TDS_ENABLED | OBS SET |
| Rate masters | user rates in kb_tcs_tax_rates (name, %, nature-of-collection id) and tds_tax_rates (name, %, section id). UI: Manage TCS Rates / Add TCS Rate / Edit TCS Rate ("Nature of Collection" field); Manage TDS Rates / Add TDS Rate ("TDS Section"); "View standard TDS rates listed by the Govt. of India" | OBS SET, strings |
| Seed defaults | `getDefaultTCSRate()` -> catalog ids [2,10,11,8,9]; `getDefaultTDSRate()` -> [29,35,36,45,46] | TDS: the 5 rows are INSERTed right after `tds_tax_rates` is created (OBS DAL, follow-up check). TCS: no caller of `getDefaultTCSRate()` found, so likely not seeded (INF med) |
| Catalog entry fields | (id, sectionName, sectionNumber, percentage, deprecated, collectionCode); deprecated = old 1961-Act sections; new rows carry Income-tax Act 2025 section refs (392/393/394) + collection codes | OBS ENUMS. "Act 2025" INF(high) |
| Threshold (e.g. 50L for 194Q/206C(1H)) | none found | UNK |

TCS catalog (OBS ENUMS TCS_TAX_RATES):
| id | Nature | Section | % | Dep | Code |
|---|---|---|---|---|---|
| -1 | Others | Others | 0 | | |
| 1 | Sale of goods | 206C(1H) | 0.1 | yes | |
| 2 | Scrap sale | 394(1)[Sl.4] | 2 | | 1073 |
| 3 | Motor vehicle sale | 394(1)[Sl.6.D(a)] | 1 | | 1075 |
| 4-9 | Wristwatch / Art piece / Sunglasses / Bag / Shoes / Sportswear & equipment sale | 394(1)[Sl.6.D(b)] | 1 | | 1076,1077,1080,1081,1082,1083 |
| 10 | Liquor Sale | 394(1)[Sl.1] | 2 | | 1068 |
| 11 | Overseas Tour Pkg (<=10L) | 394(1)[Sl.8.D(a)] | 2 | | 1088 |
| 12 | Overseas Tour Pkg (>10L) | 394(1)[Sl.8.D(b)] | 2 | | 1089 |

TDS catalog (OBS ENUMS TDS_TAX_RATES): ids 1-28 deprecated old sections (192 salary 1, 192A 10, 193 10, 194 10, 194A 10, 194B 30, 194BB 30, 194C(a) 1, 194C(b) 2, 194D 5, 194DA 5, 194EE 10, 194F 20, 194G 5, 194H 5, 194-I(a) 2, 194-I(b) 10, 194-IA 1, 194-IB 5, 194-IC 10, 194J(i) 2, 194J(iii) 10, 194K 10, 194LA 10, 194-O 1, 194Q "TDS on sales" 0.1, 194R 10, 194S 1). Ids 29-56 current: 29 Payment of salary 392 1% (1002); 30 EPF 392(7) 10 (1004); 31 Interest on securities 10 (1019); 32 Dividend 10 (1029); 33 Lottery 30 (1058); 34 Horse race 30 (1062); 35 Contractors HUF/Individuals 1 (1023); 36 Contractors Others 2 (1024); 37 Insurance commission 2 (1005); 38 Life-insurance commission 2 (1030); 39 NSS 10 (1066); 40 Lottery-ticket commission 2 (1063); 41 Commission/brokerage 2 (1006); 42 Rent P&M 2 (1008); 43 Rent land/building 10 (1009); 44 JDA consideration 10 (1011); 45 Technical fees 2 (1026); 46 Professional fees 10 (1027); 47 Units 10 (1013); 48 Compensation 10 (1012); 49 E-commerce 0.1 (1035); 50 "TDS on the purchase of goods" 0.1 (1031); 51 Perquisite 10 (1033); 52 VDA 1 (1037); 53 Director fees 10 (1028); 54-56 interest other than securities (senior / non-senior / other payer) 10 (1020/1021/1022).

#### Where applied
| Item | Finding | Tag |
|---|---|---|
| TCS txn types | payable (collected): SALE, SALE_FA; receivable (paid): PURCHASE, PURCHASE_FA | OBS IDX1 TCS_TXN_TYPE_KEYS |
| TDS txn types | payable (deducted by me): PURCHASE, PURCHASE_FA, PURCHASE_RETURN, EXPENSE; receivable: SALE, SALE_FA, SALE_RETURN | OBS IDX1 TDS_TXN_TYPE_KEYS |
| Txn form | totals block `tcsTds` section with TCS dropdown (`transactionTcsTaxDropdownList`) / TDS dropdown + percent; amounts zeroed when section hidden; print section "Invoice Value Before TDS" + "TDS" | OBS SPC, CONST, thermal bundle |
| Accounts | ledger names TCS Payable/Receivable, TDS Payable/Receivable | OBS strings |
| TCS base (pre-/post-GST) | UNK |

#### Reports
| Report | Columns | Tag |
|---|---|---|
| TCS (sale = "Form No. 27EQ"; purchase = "TCS Receivable") | PARTY NAME, INVOICE NO. (if ref no on), TOTAL, LOYALTY REDEEMED (cond.), RECEIVED AMOUNT/PAID AMOUNT, TCS RECEIVED/TCS PAID, DATE, TAX NAME, TAX SECTION, COLLECTION CODE (cond. showCollectionCode), TCS RATE (%); footer "Total TCS:"/"... With TCS:". UI also: DATE OF COLLECTION, TOTAL TAX COLLECTED (TCS) / TOTAL TAX PAID (TCS), TOTAL VALUE; filters: period (Today/This Month/Last Month/This Quarter/This Year/Financial Year/Custom), firm (ALL FIRMS) | OBS TCSH, TCSR |
| TDS (Receivable / Payable) | PARTY NAME, TXN TYPE, REF NO. (cond.), TOTAL AMOUNT, TAXABLE AMOUNT, TDS RECEIVABLE/TDS PAYABLE, DATE OF DEDUCTION, TAX NAME, TAX SECTION, COLLECTION CODE (cond.), TDS RATE (%); footer "Total TDS:"; same period/firm filters; Excel + PDF | OBS TDSH, TDSR |

### 8. VAT mode (Gulf / Nepal)
| Item | Finding | Tag |
|---|---|---|
| Countries | VAT seeds for Gulf (UAE, KSA, Bahrain, Kuwait, Oman, Qatar) and Nepal; VAT report shown only if country code is an emirate/UAE AND user is admin or CA-accountant | OBS TAXSETUP, CONST, VATUI shouldShowVatReport |
| Report name | "VAT 201 Report" (intro pop-up after >=5 txns; "File VAT Now") | OBS VATUI |
| Tables | "VAT on Sales and All Other Outputs", "VAT on Expenses and All Other Inputs", "Net VAT Due" | OBS VATUI TABLE_TITLE |
| Columns | BOX#, Description, Amount (cur), VAT Amount (cur) / Recoverable VAT Amount (cur), Adjustment (cur); print uses "(AED)" | OBS VATUI, VATH |
| Sales boxes | 1a-1g standard rated supplies per emirate (Abu Dhabi, Dubai, Sharjah, Ajman, Umm Al Quwain, Ras Al Khaimah, Fujairah); 2 Tax refunds to tourists; 3 Supplies subject to reverse charge; 4 Zero rated supplies; 5 Exempt supplies; 6 Goods imported into the UAE; 7 Adjustments to imported goods; 8 Total | OBS VATUI |
| Emirate routing | by txn place of supply (emirate name or country code); "UAE" / Dubai -> 1b | OBS VATUI map |
| Purchase / net boxes | purchase: Standard rated expenses (9), reverse charge (10), Total (11); net: Total value of due tax / recoverable tax / Net VAT payable (or reclaimable) (12-14) | OBS descriptions; box numbers 9-14 INF(high, UAE VAT201 layout) |
| Zero-rated toggle | checkbox "Include VAT 0% under Zero-rated" (SETTING_INCLUDE_VAT_ZERO_RATED) | OBS VATT |
| Data | VatReportDAL.getVatReportData(from,to,firm): txn header (type, country, POS, firm POS, txn tax id/amt, discount, cash, balance, ac1-3 tax) + line items (tax id, taxable value, tax amount) | OBS VATDAL, VATM |
| Print header | Firm Name, Address, TRN, VAT Return Period | OBS VATH |
| Other VAT rules | "Tax is not allowed for a non-VAT registered business!"; UAE POS required (UAE_PLACE_OF_SUPPLY_NONE_WARNING_COUNT) | OBS (D.md), CONST |
| TRN format validation | UNK |
| Nepal VAT report | none found | UNK |

### 9. Schedule H1 (drug register) report
| Item | Finding | Tag |
|---|---|---|
| Names | menu "Schedule H_H1"; title "Drug Schedule Report"; REPORT key SCHEDULE_H1_REPORT | OBS SH1 |
| Availability | firms whose business category = PHARMACY_MEDICAL (`getPharmacyFirms`) | OBS SH1 utils |
| Source txns | TXN_TYPE_SALE only | OBS SH1 udf-utils |
| Columns (print) | INVOICE DATE, INVOICE NO., ITEM NAME, CATEGORY, BATCH, EXPIRY, QUANTITY, UNIT, + active transaction additional fields (UDF, e.g. patient/doctor), + optional SIGNATURE | OBS SH1 HTML gen + options popup ("Signature Column", UDF checkboxes) |
| Guidance | "Use item category to maintain schedule records and transaction additional fields to maintain patient and doctor details" | OBS SH1 |
| Filters | date (Today/This Month/Last Month/This Quarter/This Year/This Financial Year/Custom), firm (All Firms), godown/store (All Godown), search text; sort; paging | OBS SH1 index/thunks |
| Outputs | Print (PDF preview), Excel (XLSX); "Generated on" | OBS SH1 |
| Schedule flag on item (H/H1/X) | none found; category is the mechanism | INF(high) from guidance text |

### 10. HSN/SAC lookup
| Item | Finding | Tag |
|---|---|---|
| Online search | HSN dialog ("Select HSN/SAC Code") opens `<webview src="{Domain.thisDomain}/api/gst/hsn?search={term}&client_type=2" preload="../interfaceForHSN.bundle.js">`; page calls `window.AndroidJSInterface.itemSelected(x)` -> ipc `hsn-update` -> selected code filled unless 'No Data Found' | OBS UIJSX, HSNPRE |
| Offline handling | navigator.onLine false -> "Check Your Internet Connection" screen | OBS UIJSX |
| Offline dataset | `hsnData` class: ~22.4k code -> description map (chapters, headings, 6/8-digit HSN, ~680 SAC 99xxxx entries); `getHsnData(code)` returns desc or 'Other'; used by GSTR-1 HSN summary | OBS UTIL, GSTR1ReportHelper |
| Item search entry | `itemHSNSearch`, HSN_SEARCH_DIALOG | OBS CONST, GSTR1 container |

### 11. Unknowns
- GSTIN checksum validation; exact GSTIN verify URL.
- TCS/TDS thresholds and TCS base amount rule.
- Txn-level export / SEZ flag outside e-invoice; Overseas party type.
- VAT box 9-14 literal mapping; Nepal VAT report; TRN validation.
- Where `getDefaultTCSRate()` is used, if at all.

---

## Part D — Accountant hand-off, Tally, audit trail

Tags: OBS = literal seen (bundle cited) | INF = inference (confidence; alternative) | UNK = not found (not found does not mean it doesn't exist).
Endpoints are recorded only; none were called.

### Bundle legend
| Short | Bundle (dec2/) |
|---|---|
| SWCA | reports-UIComponent_jsx_Reports_ShareWithCA_index_tsx |
| SWCAP | reports-UIComponent_jsx_Reports_ShareWithCA_components_share-with-ca-popup_index_tsx |
| KMP | default-packages_kmp-shared-core_runtime_vyapar-shared-core_js-license_util_ui-feature-access-df7dcc |
| CONST | constants-Constants_Accounting_ChartOfAccount_AccountCategoryHierarchy_ts-...d137ef |
| TEC | uijsx-UIComponent_jsx_TallyExport_TallyExportContainer_jsx |
| TEH | utilities-Utilities_TallyExportHelpers_js |
| T2V | uijsx-UIComponent_jsx_TallyImport_components_TallyToVyaparContainer_tsx |
| SUV | uijsx-UIComponent_jsx_TallyImport_Utilities_suvitMethods_ts |
| TRH | utilities-Utilities_tally-remote-host_ts |
| STD | uicomponent-UIComponent_syncTallyData_js (+ UIComponent__syncTallyData.js entry) |
| TIM | utilities-Utilities_dataImportToVyapar_TallyImportManager_ts |
| AA | uijsx-UIComponent_jsx_accountant-access_index_tsx |
| SEL | utilities-Utilities_EventLogger_suvit-event-logger_ts |
| ENUM | enums-Enums_AuditTrails_AuditTrailFieldChangeLogState_ts-...1cc803 |
| DAL | dbManager-DBManager_DALLayer_AuditTrails_AuditTrailsDAL_ts-...d32572 |
| SET | settings-UIComponent_jsx_Settings_Settings_jsx-...7e75a4 |
| UTIL | utilities-AgGridComponentRenderer-ApiUtility-8eec98 |
| ATC | components-components_AuditTrails_AuditTrails_tsx-...9277be |
| CB | features_closebook_index_ts, constants-Constants_closebook_close-book_ts |
| IDX1 | UIComponent__Index1.js |
| G1 | components-components_reports_GSTR_GSTR1ReportContainer_tsx, uicontroller-UIControllers_GSTR1ReportController_js |

### 1. Share with CA ("Share with Accountant")
**Entry and gating**
- OBS (SWCA): a pill button with the text `Share With Accountant` is rendered in report headers. Props: `reportName`, `prepareExcel`, `startDateId/endDateId` or `fromDate/toDate`, `selectedFirm`, `entryPoint`. Entry points are `report_page` and `banner` (SWCAP `ShareCAPopupEntryPoint`).
- OBS (SWCAP `isShareWithCAEnabled`): the feature is enabled when the country is Gulf, or when the country is India AND the plan type is `PAID`.
- OBS (SWCAP): a home-page banner (`Share Reports With Your Accountant In Seconds`, flow text `Reports -> Share with Accountant -> Send`) is shown only when all of these hold:
  - country is India
  - the feature is enabled
  - the user can access the GSTR1 report (GST on, not composite) or the Sale report
  - the banner is not disabled and has not been shown this session
  - it has been shown fewer than 3 times this month
  - day of month <= 11
- OBS (SWCAP): the banner opens `GSTR1Report.html` if GST is enabled and the business is non-composite, otherwise `SaleReport`.
- OBS (SWCAP): the banner text says email or WhatsApp delivery ("Send GST and business reports directly from Vyapar to your Accountant via email or WhatsApp. No downloads. No manual sharing.").

**Reports that wire the button**
- OBS: the `SHARE_WITH_CA_REPORTS` map (SWCAP) has these names:
  - Sale, Purchase
  - Custom, Tax Rate, Bank Statement
  - GSTR 1, GSTR 2, GSTR 3, GSTR 4, GSTR 9, GSTR 9A
  - Stock Summary, Tax, Expense, Party Statement
  - Sale Summary By HSN, VAT
- OBS (grep): 16 bundles reference the map, including BankStatement, GSTR9A, GSTR9, GSTR1/2/3 containers, TaxRateReport, VatTable, CustomReportContainer, and the HSN-wise sale summary.

**What is sent, and in what format**
- OBS (SWCAP): the report is built locally by the report's own `prepareExcel()` into `<userData>/report.xlsx`. The format is **Excel only**; no PDF or JSON path appears in this flow.
- OBS (SWCAP): the upload size limit is 0x6400000 = 100 MB. Over the limit, the user sees `ERROR_ATTACHMENT_SIZE_EXCEEDED` = "Oops! File Size exceeded the upload limit..." (text in KMP).
- OBS (SWCAP): the period sent depends on the report:
  - GSTR1–4: a month range, server format `MMM YYYY`.
  - Other reports: `DD MMM YYYY`.
  - GSTR9/9A: the text of the FY picker (`fyPicker`).
  - No dates: "Entire Duration" or "Entire Duration till X".
- OBS (SWCAP): the firm name is taken from `firmFilterOptions`; `all firms` is a fallback constant.

**Form fields**
- OBS (SWCAP):
  - `Accountant's Name`
  - `Accountant's Email` (optional, via the `Enter Accountant's Email` CTA)
  - `Accountant's WhatsApp Number` (required; phone validated; default dial code +91)
- OBS (SWCAP): the last CA details (`cc`, `pn`, `email`, `name`) are saved to the syncable setting `SETTING_LAST_SHARED_CA_DETAILS` for prefill.

**Backend calls**
1. OBS (SWCAP): `POST /api/ns/gstr/ca-details/form` (constant name `GET_S3_BUCKET_URL_FOR_UPLOAD_API`). Body fields:
   - `fileType: 8`, `deviceId`
   - `caEmail`, `caPhoneNumber`, `caName`
   - `userPhoneNumber`
   - `userEmail` (blanked if the domain is vyaparapp.in)
   - `reportName`, `reportDuration`, `firmName`
   
   A 200 or 201 response returns the upload target (`data.data` with `url` and `params`).
2. OBS (SWCAP): the xlsx is uploaded with XMLHttpRequest to the returned URL. INF (high): this is an S3 presigned POST, because the constant names mention S3 and the response carries `params`.
3. OBS (SWCAP): `POST /api/ns/gstr/send/wa-email` (`S3_UPLOAD_CONFIRMATION_TO_BACKEND_API`) with `{uniqueIdentifier: uuid, deviceType: 2, fileType: 8}`. On success the toast reads "Shared the report to your Accountant successfully" (KMP).
- INF (high): the server, not the desktop, delivers to WhatsApp and email. The endpoint name is `send/wa-email`; no local mail or WhatsApp client is used.

**Errors, login and CA access**
- OBS (SWCAP): HTTP 401 triggers the error "You are not logged in with this company. Please Login to continue." and opens a login dialog (source `SHARE_WITH_CA`), after which the call is retried.
- OBS (SWCAP): HTTP 400 shows the server error message.
- OBS (SWCAP): other preparation errors are "Unable to Prepare Report . Please try changing filters" and "Something went wrong while preparing Report".
- OBS (SWCAP): closing the popup shows an exit survey ("retractor popup"). Options:
  - I was just checking out
  - Need to review my reports before sending
  - Encountered an error while uploading
  - I'm concerned about data privacy
- UNK: CA invite or account and any CA login or portal. This flow is one-shot file delivery. Ongoing CA access is a separate feature (section 1b).

#### 1b. Accountant Access (ongoing CA data link via partner "Suvit")
- OBS (CONST): the left-nav item `Accountant Access` sits under Utilities.
- OBS (AA): an accountant on a partner app sends a "Data connection request". The prompt reads "Your accountant is requesting access to your company data. Post your approval, they will be able to access your transactions data which they can use for GST filing purposes." The buttons are `Yes, Allow` and `No, Don't Allow`, with the note "You can revoke this data access at any time."
- OBS (AA): the FAQ answers three questions:
  - How it works: the CA uses "our partner application".
  - What data is shared: "data like Sale/Purchase which they use to file your GST".
  - For how long: the user can stop sharing with one click.
- OBS (AA): each connection card shows `Username:`, `Contact:`, `Suvit Company:`, `Last Shared on`, and status `SHARING` or `PAUSED`. Actions are `Pause Connection` and `Delete Connection`; delete is permanent.

| Endpoint (OBS, AA) | Method | Body |
|---|---|---|
| /api/ns/vyapar-suvit/verify-connection | POST | vyapar_company_global_id, is_accepted, registration_id, vyapar_company_initial_id |
| /api/ns/vyapar-suvit/user/status | (fetch) | returns userStatus / registrationStatus / linkingStatus / companyName (field names OBS) |
| /api/ns/vyapar-suvit/link-toggle | POST | vyapar_company_global_id, mappingId, vyapar_company_initial_id (pause/resume) |
| /api/ns/vyapar-suvit/vyapar/mapping | DELETE | mapping_id, vyapar_company_global_id |

- OBS (SEL): analytics events are `ACCOUNTANT_ACCESS_VISITED`, `CONNECTION_CODE_SUBMITTED_DESKTOP`, `DATA_ACCESS_TOGGLED`, `COMPANY_LINK_DELETED` and `SUVIT_CONNECTION_STATUS`.
- INF (medium): a connection code is entered on desktop to link to the CA's Suvit account. Alternative: the code is entered only on the Suvit side.

### 2. Tally export (Utilities > Export to Tally)
**Screen (TEC)**
- OBS (CONST): the route is `utilities/exports-to-tally`.
- OBS (TEC):
  - A transaction grid with columns DATE, INVOICE NO., PARTY NAME, TRANSACTION TYPE, PAYMENT TYPE, AMOUNT, BALANCE.
  - Period filter options: All, This Month, Last Month, This Quarter, This Year, Custom (from/to).
  - Txn-type checkboxes: Purchase, Debit Note, Sale, Credit Note, and the Sale label from `getTxnTypeForUIIncludingEinvoice`.
  - Allowed type set: SALE, SALE_RETURN, PURCHASE, PURCHASE_RETURN, CANCELLED_SALE.
  - Button `Export To Tally`, plus `Watch Video` (`<uiDomain>/tutorial/tally`) and "Learn how to export Vyapar data to Tally.".
- OBS (TEC): the error "There is no transaction to export. Please try another filter." is shown when nothing matches. All grid rows after filtering are exported; there is no per-row selection.

**Output files (TEH)**
- OBS (TEH): the export writes `Documents/TallyExport/master.xml` and `Documents/TallyExport/voucher.xml`, then toasts "Downloaded succesfully".
- OBS (TEH): analytics events are `Export-Tally`, `Export-Tally View` and `Export-Tally-Success`.
- OBS (TEH): skipped transactions are appended to `Documents/TallyExport/tally-export-error-log.txt`, under the header "Transactions With No Item or Transactions With Zero Total Amount". Each line is `Ref No`, `Txn Id`, `Txn Type`.

**XML wrapper**
- OBS (TEH): the structure is `ENVELOPE > HEADER > TALLYREQUEST`=`Import Data`, then `BODY > IMPORTDATA > REQUESTDESC > REPORTNAME` (`Vouchers`). STATICVARIABLES carries `SVCURRENTCOMPANY` = the default firm name. Each record is a `TALLYMESSAGE xmlns:UDF="TallyUDF"`.
- OBS (TEH): text is XML-escaped (& < > " ').

**Masters (master.xml)**

| Master | OBS content (TEH) |
|---|---|
| Groups | Tally reserved groups as GROUP NAME=RESERVEDNAME: Capital Account, Current Assets, Current Liabilities, Direct/Indirect Expenses, Direct/Indirect Incomes, Fixed Assets, Investments, Loans (Liability), Misc. Expenses (ASSET), Purchase Accounts, Sales Accounts, Suspense A/c, Bank Accounts, Bank OD A/c, Cash-in-Hand, Deposits (Asset), Duties & Taxes, Loans & Advances (Asset), Provisions, Reserves & Surplus, Secured Loans, Stock-in-Hand, Sundry Debtors, Sundry Creditors, Unsecured Loans, Branch / Divisions |
| Party ledgers | LEDGER per party used in the exported txns. PARENT=`Sundry Debtors`, or `Sundry Creditors` if the party's txn is a Purchase. Also: MAILINGNAME, COUNTRYNAME, GSTREGISTRATIONTYPE (`Regular`/`Composition`/`Unregistered` from customer type), PARTYGSTIN, LEDSTATENAME, ISBILLWISEON=Yes |
| Tax ledgers | `CGST` (GSTDUTYHEAD Central Tax), `SGST` (State Tax), `IGST` (Integrated Tax); PARENT `Duties & Taxes`, TAXTYPE GST |
| Sales/purchase ledgers | Ledgers named after the voucher types: `Sales` and `Credit Note` under Sales Accounts; `Purchase` and `Debit Note` under Purchase Accounts (GSTAPPLICABLE Applicable, AFFECTSSTOCK Yes) |
| Discount / Round-off | `Discount (<VchType>)` and `Round Off (<VchType>)` for each of Sales, Purchase, Credit Note, Debit Note. PARENT is Indirect Incomes, or Indirect Expenses for Purchase and Credit Note. ROUNDINGMETHOD Normal Rounding |
| Additional charges | `<extra-charge name 1..3> (<VchType>)`. Sales and Debit Note go to Indirect Incomes; Purchase and Credit Note go to Indirect Expenses |
| Other ledgers | `Cash` (Cash-in-Hand), `Profit & Loss A/c` |
| Units | UNIT per unit used (short name); fallback `UNT` |
| Stock items | STOCKITEM per item used. BASEUNITS, HSNCODE, GSTAPPLICABLE Applicable, GSTTYPEOFSUPPLY Goods, GST rate split (rate/2 CGST and SGST, full rate IGST) |
| Voucher types | VOUCHERTYPE Sales (parent Sale), Purchase, Credit Note, Debit Note (parent Purchase in the template) |
| Misc | TAXUNIT `Default Tax Unit`. A payroll and income-tax master block is included (Basic Salary, HRA, 80C ...). INF (high): this is part of a static Tally company template |

**Vouchers (voucher.xml)**
- OBS (TEH): only four voucher types are generated: Sales (SALE and CANCELLED_SALE), Credit Note (SALE_RETURN), Purchase (PURCHASE) and Debit Note (PURCHASE_RETURN).
- OBS (TEH): a cancelled sale gets `ACTION="CANCEL"`; all others get `Create`.
- UNK: Receipt, Payment, Journal and Contra vouchers; none were generated in TEH.
- OBS (TEH): each voucher is `VOUCHER VCHTYPE=<type> OBJVIEW="Invoice Voucher View"`. Its fields:
  - DATE (YYYYMMDD)
  - REFERENCEDATE (return date for CN/DN)
  - STATENAME and PLACEOFSUPPLY
  - NARRATION (description)
  - PARTYNAME, PARTYLEDGERNAME
  - VOUCHERTYPENAME
  - REFERENCE (full ref no.), VOUCHERNUMBER
  - PERSISTEDVIEW Invoice Voucher View
  - BASICDATETIMEOFINVOICE
  - EFFECTIVEDATE, ISINVOICE Yes
- OBS (TEH): voucher lines are written in this order:
  1. The party line goes in `LEDGERENTRIES.LIST` with `BILLALLOCATIONS.LIST`. The amount is cash + balance + loyalty-redeemed, with its sign set by the voucher type.
  2. Each line item goes in `ALLINVENTORYENTRIES.LIST`. Fields: STOCKITEMNAME, RATE (`<rate>/<unit>`), DISCOUNT %, AMOUNT (ex-tax), ACTUALQTY, BILLEDQTY. A nested `ACCOUNTINGALLOCATIONS.LIST` posts to LEDGERNAME = the voucher-type ledger (Sales/Purchase/Credit Note/Debit Note).
  3. Tax goes in `LEDGERENTRIES.LIST`. Interstate (firm state ≠ place of supply for sales; party state ≠ POS for purchases) uses `IGST`; otherwise `CGST` and `SGST`, each half of the summed line tax.
  4. Further lines follow for `Discount (<type>)` (with BASICRATEOFINVOICETAX = -disc%), each additional charge, and `Round Off (<type>)`.
- OBS (TEH): with **reverse charge**, no tax ledger lines are emitted.
- OBS (TEH): amounts use at most 2 decimals.
- INF (high): cess, TCS/TDS and per-rate tax ledgers are not exported. Only the single CGST/SGST/IGST ledgers were seen.
- OBS (TEH): a voucher is skipped when it has 0 items or a 0 total (logged to the error file).

### 3. Tally import ("Import from Tally", partner Suvit)
**Entry**
- OBS (CONST): the route is `utilities/import-from-tally`.
- OBS (CONST): the stepper labels are `Connect to Tally` > `Select Company` > `Import Data`.
- OBS (CONST): carousel text: "Import Company from Tally to Vyapar", "Migrate your data to Vyapar easily and safely with this utility.", "Easy, Fast and Secure".

**Connection**
- OBS (SUV): connection is made through a third-party SDK (webpack module 0x73940, file named `suvitMethods`). Its methods:
  - `getTallyInstances`, `checkDefaultTallyConnection`
  - `repairConfiguration` / `isTallyConfigFixed`
  - `getTallyCompanyList`, `getSubscribedCompanyList`
  - `exportCompanyData`, `getVoucherCount`
  - `syncMaster`, `syncVoucher`, `realTimeSyncStatus`
  - `invoiceAcknowledgement`, `updateExportDataSet`
  - `getCompanyTransferStatus`, `getFailedInvoicesDetails`, `getErrorLogDetails`
  - `getTallyHangStatus`, `waitTillProcessIsLaunched`, `authenticateAccessToken`
- UNK: the SDK source. It is not in the decoded corpus (vendor), so the exact protocol is not visible.
- OBS (TRH, SUV): a remote/dev override reads env vars `VYAPAR_TALLY_REMOTE_HOST` and `VYAPAR_TALLY_REMOTE_PORT`, with **default port `9000`**. It is used only in non-production builds (ENV ≠ PRODUCTION, or the app is unpackaged).
- OBS (TRH, SUV): in that mode the SDK is pointed at `http://host:port` with `setManualConfig`. The message reads "Enable the XML gateway on the Tally at http://…". The stub instance path is `C:\Program Files\TallyPrime\tally.exe`.
- INF (high): in production, the SDK talks to local Tally over Tally's XML/HTTP gateway (port 9000). `repairConfiguration` closes Tally, edits its configuration (event value `fix_odbc_config`) and relaunches it. Evidence: the strings "We are closing Tally so that we can make the required changes.", "Do not start Tally. We are changing the configurations.", and "We have fixed it for you. We are re- launching Tally…". Alternative: ODBC is used for some reads.
- OBS (T2V): an authentication call goes to `/api/ns/suvit-tally-vyapar/authentication` (method and body not resolved).
- OBS (SUV): Sentry error monitoring is set up with `hostApp:'vyapar-desktop'` (DSN host sentry.vyaparapp.in).

**Prechecks (OBS, CONST)**
- System minimum: 2 GB RAM and 2 cores ("Minimum Dual Core Processor is required").
- Exactly one Tally must be running ("Multiple Tally are running…", "Tally is not running…").
- Tally edu mode is rejected ("we do not support educational versions of Tally").
- Version must be "Tally ERP 9 versions above 6.6.2 and Tally Prime versions 2.0 and above".
- A company must be open in Tally.
- Install choice: `Tally on PC` or `Tally on browser`.
- A login is required: "Login to start importing your data from Tally".

**Selection**
- OBS (T2V): the user picks the Tally company ("Select the company that you want to migrate from Tally to Vyapar"), then the period. Period options are `This Financial Year`, `Last Financial Year` and `All Data`; the keys are current_financial_year, last_financial_year and all_data, and the constant is named LAST_FOUR_YEAR.
- OBS (T2V): the user also picks vouchers from a list with an `NO. OF VOUCHERS` column; some entries show `COMING SOON`.
- OBS (CONST): voucher IDs:
  - Purchase 1, Sales 2, Payment 3, Receipt 4, Contra 5
  - Debit note 6, Credit note 7
  - Purchase order 8, Sales order 9, Delivery note 10
  - Journal (Voucher) 11

**What is imported (TIM write methods, OBS)**
- Firm details
- Groups and ledgers, including parties and party addresses
- Bank, cash, loan accounts and fixed assets
- Income and expense categories (direct and indirect), and tax rates (defaults plus ones parsed as `GST@`)
- Units and unit conversions, item categories and items
- Transactions, journal vouchers, and bank and cash adjustments
- OBS (T2V): "We will move all masters and their related data, cancelled vouchers will not be imported".
- OBS (TIM): acknowledgement types are LEDGERS, GROUPS, STOCK_ITEMS, STOCK_ITEM_UNITS, STOCK_ITEM_CATEGORIES, VOUCHER_TYPES, SALES, PURCHASE, SALES_RETURN, PURCHASE_RETURN, RECEIPT, PAYMENT, CONTRAS, JOURNAL, SALES_ORDER, PURCHASE_ORDER and DELIVERY_NOTE.
- OBS (CONST): mapping hints:
  - Tally parent group names map to Vyapar types (PARENT_IDS: sundry debtors/creditors, duties & taxes, bank accounts, ...).
  - Tax heads: central tax/cgst, state tax/sgst/utgst, integrated tax/igst, cess.
  - `TYPE_OF_LEDGER`: Discount, and `Invoice Rounding` (round off).

**Company creation and resume**
- OBS (T2V): the import creates a **new Vyapar company**. UI strings: "Creating Company in Vyapar", "Migrating", "Go to Company", "Your Company is moved succesfully"; method `importDataAndCreateCompany`.
- OBS (CONST): a partial transfer can be resumed ("Restore previous transfer?" / "We will resume the data movement process from where you left.").

**Sync behaviour**
- INF (high): the import is a **one-time migration**, not continuous sync. Evidence:
  - "live sync" appears only as progress-status IPC (`liveTallySyncStatus`, `stopLiveSyncStatus`).
  - The import runs in a hidden browser window (`TALLY_HIDDEN_BROWSER_WINDOW_ID`; STD instantiates `TallyImportManager`).
  - Waiting is up to 30 minutes, and there is a hang-detection state.
- Alternative: the Suvit SDK's `realTimeSyncStatus` supports ongoing sync that is not exposed.
- OBS (T2V, CONST): warnings during transfer: "Do not close Tally or Vyapar.", "Do not shut down the company in Tally.", "Do not change Tally's configuration settings.".

**Logs (OBS, TIM)**
- Files in `tallyLog/`: `Tally_transfer_logs.xlsx` (sheet "Tally Transfer Log"), `Tally_payload_logs.ndjson` and `Tally_xml_logs.xml`.
- Log columns: Tally Transaction type, Tally invoice number, Vyapar Transaction type, Vyapar Invoice Number, Status, Record Type (Voucher/Master), Date, Party / Name, Remarks.
- Statuses: `Not moved`, `Moved with zero balance`.
- Failure reasons:
  - Deleted in Tally
  - Optional purchase not supported
  - Cancelled transaction
  - Invalid data: incomplete voucher
  - Transferred with zero balance
  - Cancelled/Deleted banking transaction
  - Invalid banking voucher data
  - Invalid item: missing name
  - Invalid unit: missing name
  - Invalid unit conversion…
  - Invalid item category…
  - Failed to insert ledger

### 4. Audit trail (Companies Act 2013 context)
**Storage**
- OBS (KMP): table `audit_trails` with these columns:
  - audit_trail_id, txn_id, audit_trail_group
  - user_name, user_role, user_id
  - device_id, device_info
  - version_number, view_changelog, change_logs
  - created_at
- OBS (DAL): DAL methods:
  - saveAuditTrails, fetchAuditTrails, getMaxAuditTrailsVersionNumber
  - deleteAuditTrails, deleteMultipleAuditTrails, deleteAuditTrailsInDateRange
  - restoreAuditTrails
  - cheque audit delete

**Coverage**
- OBS (CONST `TxnTypeToAuditTrailGroupsMapping`): 16 groups.

| Group | Transaction types |
|---|---|
| 1 | Sale, Purchase, Sale/Purchase return, Sale/Purchase order, Sale/Purchase FA, Expense, Other income, Cancelled sale |
| 2 | Payment-in/out |
| 3 | Party-to-party transfer |
| 4 | Bank opening |
| 5 | Party opening balance |
| 6 / 7 | Item opening / FA opening |
| 8 | Stock adjust |
| 9 | Appreciate/depreciate |
| 10 | Cash adjust |
| 11 / 14 | Loan transactions |
| 12 | Bank transfers and adjustments |
| 13 | Manufacture |
| 15 | Cheque transfer |
| 16 | Job-work challan |

- OBS (CONST): the logged transaction fields (`AUDIT_TRAILS_TXN_FIELDS`) include:
  - PO no./date, txn type, ref, date, time, due date, return date and ref
  - party, firm, display name, billing and shipping address
  - place of supply, reverse charge, tax id, tax-inclusive
  - line items, payment types, cash amount, txn amount, loyalty amount
  - discount %/amt/type, additional charges, round-off
  - TCS/TDS amount
  - e-way bill no./date, e-invoice, ITC
  - transport details, godown, category, description
  - currency, exchange rate, repeat-invoice template
  - batch, serial, MRP and size labels
- OBS (CONST): payment sub-fields are Payment Id, Account Name, payment reference no, Amount and Cheque Issued Date.
- OBS (ENUM): `AuditTrailFieldChangeLogState` = FIELD_SAME 0, FIELD_ADDED 1, FIELD_CHANGE 2, FIELD_REMOVED 3.

**Display**
- OBS (UTIL): render templates:
  - "For {prefix}, **{field}** was added (value: …)"
  - "… changed from **old** to **new**"
  - removed: same template pattern
- OBS (SET, ATC): per-invoice `View History` shows a timeline with `Show More/Less`. The empty state shows `No Edits` (constant `AUDIT_TRAIL_NO_EDIT_HISTORY_AVAILABLE`).
- UNK: a standalone audit-trail report or export (Excel/PDF) listing all edits. Not found. The AI-assistant tool descriptions in IDX1 mention "Audit trail: transactions edited in a month" and "full change logs with user/device ids". INF (medium): those are assistant queries, not a report screen.

**Can it be disabled?**
- OBS (SET): yes. Setting `SETTING_AUDIT_TRAILS` = `AUDIT_TRAILS_ENABLED`, described as "Enable/Disable logging audit trails for transactions". Help text: "Audit Trail is used to keep a track of edits made to transactions. Once this setting is enabled, users will see a 'View History' option on the invoices…".
- OBS (SET, CONST): in India, turning it off shows a `Warning!` dialog:
  - "Having an audit trail is a mandatory requirement for companies registered under Companies Act 2013."
  - "Are you sure you still want to disable this feature? (Not Recommended)"
  - Buttons: `Disable` / `Don't Disable`.
  
  The user can proceed. The default is **on** ('1' in the KMP defaults switch; OBS, follow-up check).

**Deletion and restore**
- OBS (CB): **Close Books** condenses or deletes audit trails in the closed date range: "Audit trails condensed successfully" (`deleteAuditTrailsInDateRange`). The failure message is "Some error occurred while deleting audit trails on close book…" (KMP).
- OBS (KMP strings): audit trails are kept for the recycle bin ("Error in storing audit trails data for recycle bin", "Audit trails restoration success").

### 5. Other GST-related data export (besides GSTR report screens)
- OBS (G1): GSTR-1 has a **JSON export**: `JSON Export`, `exportJSON`, `downloadJSON`, `JSON_FILE_TYPE`. It is gated by the remote-config flag `IS_GSTR1_JSON_ENABLED` (default on if unset).
- OBS (G1): when the chosen dates are not a full month or quarter, a warning appears: "Period doesn't match a GST return… this file won't tally with your return on the GST portal." with button `Download anyway`.
- INF (high): the JSON is meant for upload to the GST portal or offline tool. The GSTR-1 Excel sheet names (`b2b,sez,de`, `b2cl`, `cdnr`, `exemp`, `docs` ...; Part A 2.4) look like the GST offline-tool workbook layout (INF high); no string naming that tool was found.
- UNK: the strings "GST offline tool", "Export to GST portal", or GST Excel templates (exact strings not found).
- OBS (EntryPointsConstants): a GST filing upsell, "Get GST Filing at exclusive prices!" (a service, not an export).
- OBS (CONST): the key `gspMigrationToken` exists. UNK: its purpose (possibly GSP / e-invoice related).
- OBS: the Share-with-CA Excel upload (section 1) and Accountant Access via Suvit (section 1b) are the other GST data hand-off paths.

---

## Open questions

- Compare with StorePro next (like the inventory gap doc)?
- Test real behaviour with a trial company in the app? Static read can't settle: portal acceptance of JSON, cancelled IRN on print, IRN 24h window.
