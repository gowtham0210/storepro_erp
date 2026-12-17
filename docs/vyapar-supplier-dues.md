# Vyapar — supplier dues (payables)

Step 2 of Vyapar gap analysis. Method as in `vyapar-customer-credit.md`: decoded on-screen labels from Vyapar's obfuscated renderer bundles. No logic recovered, app not run. StorePro side read from branch `origin/release-1.1/supplier-dues` and `docs/planning/RELEASE_1_1_TASKS.md`.

## Observed in Vyapar (labels)

The reviewed screens show payables in party, payment and statement workflows. The scope of any separate supplier module remains unverified.

- **Party payable side** — Party Report includes a payable column and total. The [follow-up export trace](vyapar-advanced-party-management.md) found that each row places one signed amount on one side. Simultaneous gross receivables and payables remain unverified.
- **Purchase bill form:** Bill Number, Bill Date, **Payment Terms**, **Due Date**, Total Paid, Balance Due, Round Off, Discount, Billing Name/Address, Terms & Conditions, "Last 5 Purchase Prices" shown per item.
- **Payment out:** Paid Amount, Payment Type, Payment Ref No., **Linked Amount**, link/delink to bills, **Advance Amount / Unused Balance** (overpayment kept on account).
- **Link integrity:** "One of the Payments linked to this invoice has changed. Please rectify the link before you can save."
- **Party statement:** same report for suppliers: Debit, Credit, Running Balance, Payable Balance, Payment Status, Received / Paid.
- **Purchase bill capture:** upload image/PDF, OCR creates a purchase bill ("Upload Purchase Bill", OCR bills list); bulk import of purchases (`BulkImportSalePurchase`).
- **Purchase returns / debit notes:** convert-to-return flow exists (`ConvertToReturn`); detail not read.
- **Purchase orders:** order txn report and bulk convert-to-purchase exist; detail not read.
- **Reports:** sale/purchase by party, by party group, by item category; party-wise P&L; expense category/item reports.
- **Reminders:** payment reminder screen lists parties with amounts (aimed at receivables; payables use is **unknown**).
- **E-way bill / e-invoice** on sale side only ("supported for Sale and Delivery Challan").

## Not observed (do not assume absent)
- Ageing buckets (30/60/90) — not seen in read bundles; Vyapar may have it elsewhere
- Cheque register, early-payment discount, interest on late payment
- Payment approval / reversal rules
- Supplier payment reminders

## StorePro status (branch `release-1.1/supplier-dues`, not in `main`)

| Capability | Vyapar | StorePro branch |
| --- | --- | --- |
| Derived supplier balance (append-only ledger) | Yes (inferred) | Done: `v_supplier_ledger`, `v_supplier_balances` (M15-08) |
| Opening balance | Not confirmed | Done (M15-09) |
| Record payment (method, ref, date) | Yes | Done (M15-10), permission `supplier.pay` |
| Allocate to bills / on account | Yes (link, advance) | Done (M15-11), over-allocation blocked |
| Reverse mistaken payment | Unknown | Done (M15-12), reason + approval |
| Payment terms + due date | Yes | Done (M15-15) |
| Supplier statement | Yes | Done (M15-16) |
| Dues shown, Pay supplier dialog | Yes | Done (M15-17) |
| Purchase return / debit note | Yes (convert to return) | **Pending** M15-13, M15-14 (waiting on GST answer) |
| Credit note settled against later bill | Unknown | Pending M15-14 |
| Last 5 purchase prices on bill | Yes | Missing |
| OCR / upload purchase bill | Yes | Missing (out of scope likely) |
| Bulk import of purchases | Yes | Missing (CSV product import only) |
| Purchase orders | Yes | Missing |
| Ageing / overdue payables report | Unknown | Not in task list; check |
| Payables reminders | Unknown | Missing |

Verdict: StorePro supplier dues is **at or ahead of** Vyapar on ledger discipline (append-only, reversal, derived balance, audit, permissions). Gaps are purchase-side convenience features and purchase returns.

## Gaps worth adding (derived)
1. Purchase return + supplier credit note (already planned M15-13/14; unblock by answering the GST question)
2. Overdue payables list / ageing report on supplier dues (cheap: due dates already exist)
3. "Last purchase prices" hint on goods-receipt lines (cheap, useful for cost control)
4. Purchase orders (P2; only if pilot store asks)
5. Skip: OCR bill upload, e-invoice, SMS reminders for suppliers

## Unknowns
- Vyapar ageing, cheque handling, reversal rules: not read
- Whether Vyapar blocks over-allocation: not observed

## Open questions
- GST answer to unblock M15-13/14?
- Add overdue/ageing report to 1.1 scope?
- Merge `release-1.1/supplier-dues` into `main` now?
