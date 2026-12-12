# Plan: GST filing export for the auditor (Excel)

Status: phases A and B are built (see `docs/reports.md` section 3g). Phases C and D are not started. Date: 2026-12-10.

## 1. What the user asked for

On the Reports page, the owner picks a date range and exports one Excel file that an auditor or
GST practitioner can use for GST filing. It should hold everything GST related.

## 2. What a GST filing needs (research)

Sources are third-party guides and the GST portal help pages; the GSTN rules change often, so the
final column layouts must be checked by a GST practitioner against the current offline tool
(see "Open questions").

**GSTR-1 (sales, monthly or quarterly)**

| Table | Meaning | Where our data comes from |
| --- | --- | --- |
| 4 (B2B) | Invoices to customers who have a GSTIN: one row per invoice and rate | Sales where the customer has a GSTIN |
| 5 (B2CL) | Inter-state invoices to unregistered buyers above ₹1 lakh | Needs place of supply (missing today) |
| 7 (B2CS) | All other sales to unregistered buyers, totalled by state and rate | Sales without a GSTIN, grouped by rate |
| 9B (CDNR / CDNUR) | Credit notes for returns | Sale returns and their tax lines |
| 12 (HSN summary) | Totals by HSN code, unit, rate. Since 2025 it is split into B2B and B2C. 4 digits up to ₹5 crore turnover, 6 digits above | `sale_items.hsn_code` and tax rows |
| 13 (Documents issued) | First and last invoice number, count issued and cancelled | `sales.invoice_number`, voided sales |

**GSTR-3B (monthly summary and payment)**

- 3.1: outward taxable supplies (taxable value, IGST, CGST, SGST, cess), and exempt or nil rated.
- 4: input tax credit (ITC) from purchases. This needs the GST charged on supplier bills.
- 6.1: tax payable against tax paid.

**Also useful to an auditor:** sales register, purchase register, returns register, rate-wise tax
summary, and a reconciliation line (the file totals must equal the Overview tab).

## 3. What StorePro has today, and the gaps

Has:
- CGST, SGST and cess are stored per sale line (`sale_item_taxes`), with taxable value, rate and HSN snapshot.
- Customer and supplier GSTIN fields. Sales keep a customer snapshot (migration 0023).
- Returns store their tax lines (`sale_return_item_taxes`), so credit notes can be reported.
- CSV export, report range picker, and exact whole-paise money.

Gaps (these decide the work):
1. **Store state is not stored.** Needed to decide intra-state or inter-state. The first two digits of the store GSTIN give the state, so this can be read from it.
2. **No place of supply, and no IGST.** Today every sale is split into CGST and SGST (documented as provisional in `docs/pricing-and-tax.md` §4). B2B sales to another state need IGST. Until then the export must say "all sales treated as intra-state".
3. **Purchases carry no tax.** Goods receipts store cost only, so ITC (GSTR-3B table 4) and a purchase register with GST cannot be produced. We need the supplier's tax invoice amounts: taxable value and GST per receipt line (or a rate per line).
4. **Supplier returns and no-invoice returns have no tax** (documented in migrations 0012 and 0020). Debit notes and ITC reversal cannot be exact.
5. **No Excel writer.** The app writes CSV only. We need a spreadsheet library with several sheets.
6. **Customers have no state field** and sales of unregistered buyers have none either.

## 4. Proposed output: one workbook, several sheets

`StorePro-GST-<from>-to-<to>.xlsx`

1. **Summary**: period, store name, GSTIN, totals, and a check that totals match the Overview tab.
2. **GSTR-1 B2B**: invoice number, date, customer GSTIN and name, place of supply, rate, taxable value, CGST, SGST, IGST, cess, invoice value.
3. **GSTR-1 B2C (small)**: by state and rate: taxable value, tax, cess.
4. **GSTR-1 B2C (large)**: only when inter-state sales above ₹1 lakh exist (phase 2).
5. **Credit notes**: note number, date, original invoice, customer GSTIN if any, taxable value and tax.
6. **HSN summary (B2B)** and **HSN summary (B2C)**: HSN, description, unit, quantity, total value, taxable value, tax by type.
7. **Documents issued**: invoice series first and last number, total, cancelled; credit note series likewise.
8. **Sales register**: every invoice, one row per line, for the auditor's checking.
9. **Purchase register** (needs gap 3): supplier, GSTIN, bill number and date, taxable value, GST.
10. **GSTR-3B summary**: table 3.1 and table 4 figures, ready to type into the portal.
11. **Notes**: what is assumed, and which items could not be worked out.

Money cells are numbers with two decimals (not text). Header rows are frozen. Text cells starting
with `=` are protected, as in the CSV export.

## 5. Build phases (each is a separate commit)

**Phase A: report on what already exists (about 3 to 4 days)**
- Add an Excel writer (`exceljs`, MIT) behind the existing `FileSaver`.
- Query service `gstReport` in the main process, built on the same sale and return tables as the other reports, so totals reconcile.
- Sheets 1, 2 (customers with GSTIN), 3, 5, 6, 7, 8 and 11. The B2C sheet is by rate only, with state taken from the store.
- Reports page: new **GST** tab with the range picker, a preview of the totals and an **Export to Excel** button (needs `data.export`).
- Tests: totals equal the sales report for the same range; returns reduce the HSN totals; voided sales are left out; a range crossing a month end.

**Phase B: purchases and ITC (about 3 days)**
- Migration: tax rate (or tax class) and tax amounts on goods receipt lines; optional "bill total including GST" check.
- Receipt form: tax rate per line, taken from the product by default.
- Sheets 9 and 10 (GSTR-3B table 4).

**Phase C: inter-state and place of supply (about 3 days)**
- Store state from GSTIN; customer state; IGST on B2B bills to another state; B2CL.
- Changes bill calculation and invoice print, so it needs its own plan and a GST practitioner's review.

**Phase D: signed-off layouts**
- A GST practitioner tries the file against the offline tool and the portal upload, and column names are adjusted. Optionally also export the portal's JSON format.

## 6. Open questions for the owner

1. Which filer type: monthly or quarterly (QRMP)? Do customers ask for GST invoices with their GSTIN often (B2B), or is it almost all counter sales?
2. Are there inter-state sales at all (phase C), or can everything be treated as intra-state?
3. Is the store's turnover above ₹5 crore (6-digit HSN)? Probably not for a grocery shop.
4. Which composition or regular scheme is the store under? A composition dealer files a different return (CMP-08), and needs a different sheet.
5. Will the auditor accept this workbook, or does the practitioner need the portal JSON?

## 7. Risks

- Tax rules and portal layouts change; sheet layouts must be reviewed by a practitioner before they are called "filing ready". Until then, label it "GST data for your auditor".
- Treating all sales as CGST and SGST is wrong for inter-state B2B sales; the Notes sheet must say so.
- Rounding: portal tables are in rupees and paise per invoice; we sum stored paise, so differences against the portal are not expected, but each sheet shows a total to compare.
