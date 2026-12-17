# StorePro feature and workflow gap analysis

17 December 2026 · Windows desktop · Grocery, general retail and electronics

**Recommendation** — Reconcile supplier bills, refunds and historical exports before expanding the feature list. Then give the shop owner a reliable way to close the till and the stock operator a way to manage perishables and pack conversions.

## Which version is being assessed?

| Local Git reference | What it contains | How to use it |
|---|---|---|
| `docs/vyapar-sales-gap-plan` at `5ff7e51` | Working tree, package 1.2.2, migrations through 0026 | Explains what someone running this checkout can see. Includes comparison documents written against different versions. |
| `origin/main` at `8af3f20` | Locally available mainline snapshot, package 1.3.0, migrations through 0035 | Product baseline for the findings below. No remote refresh or installed build verification. |

The two tips have 4 and 58 unique commits respectively. The local branch named `main` is older too. Before scheduling work, check the deployed version. Use the 1.3.0 implementation for features already delivered there. Avoid rebuilding them on the documentation branch.

I used the [PRD](PRD.md), [module plan](MODULES.md), release records, sales and inventory comparisons, UI routes, IPC contracts, services, database migrations and tests. Priorities reflect the impact on a single shop using the product daily. They are recommendations, without customer usage or revenue data. The earlier competitor scores mix versions and weight features equally. I did not use them as a completion percentage or independently evaluate Vyapar.

## What already works at the code level

| Area | Present in the checkout | Additional implementation in 1.3.0 |
|---|---|---|
| Counter sales | Barcode and weighted items, held bills, split payments, credit, discounts, price lists, promotions, voids, returns with and without invoices, exchanges | Invoice series, payment terms, shipping details, copied bills, price history, order references and item notes |
| Sales before invoicing | Held bills | Quotations, sale orders, advances, reservation visibility, delivery challans, partial and combined invoicing, reopening on void |
| Inventory and purchasing | Variants, low-stock alerts, stock counts, movements, purchase orders, receipts, cost history, supplier returns for ordinary goods | Supplier returns and reversals for serial-tracked devices, including faulty devices |
| Relationships | Customer credit limits, repayments, supplier dues, allocations, ageing, statements, credit reminders, serial history and warranty claims | Order advances use customer credit. Customer-specific payment terms and manual reminder sharing are available. |
| Tax, printing and reporting | Thermal printing, A4 gated by Electronics, local GST and purchase GST workbook, collections, stock, expenses, profit and ageing reports | A4 across store types, IGST and place of supply, UPI QR, WhatsApp and email drafts, Day Book, bill profit, expense-adjusted profit, discounts, open orders, Excel and PDF exports |
| Operations | Local database, permissions, audit, manual and scheduled backup, restore, trial and licensing, update client | Update public key configured. Installer verification and field checks still need attention. |

Evidence for the version changes includes migrations 0027–0035, `src/renderer/src/navigation/routes.tsx`, `src/shared/ipc/contract.ts`, `docs/sales-documents.md` and `CHANGELOG.md` at `8af3f20`. File references below use that commit unless indicated. To inspect a file absent from this checkout, run `git show 8af3f20:src/main/documents/salesDocumentService.ts`, substituting the relevant path.

## 1. Correctness issues to address first

**P0** means resolve before customers rely on the affected function. **P1** means the next operational improvement. **P2** means validate demand first. The examples here use synthetic records. A result from a query or function is narrower than a full desktop reproduction.

### P0 · Supplier amounts and customer money

| ID | Observed behavior and impact | Acceptance check | Evidence |
|---|---|---|---|
| 01 | **Supplier bills exclude captured GST.** The receipt defines cost before GST. One unit costing ₹100 with 18% entered produced ₹100 total and ₹100 outstanding in the bill view. A supplier invoice for ₹118 cannot be matched to that total. | Keep cost, tax and gross payable separate. A ₹118 bill paid in full must clear exactly, including the statement, ageing and allocations. Test mixed rates, rounding, missing rates, credits and old receipts. | SQLite probe of `0020_purchase_returns.sql:74–114`, `0026_purchase_gst.sql:1–11`, `supplierLedgerRepository.ts:197–206` |
| 02 | **Day Book omits refunds without an invoice.** A ₹50 cash refund in the separate no-invoice tables produced no Day Book row. Money out is understated. | A ₹50 cash refund appears once and adds ₹50 to outflow. A refund to customer credit adds no cash outflow. Check split refunds, normal returns, exchanges, report totals and exports together. | SQLite probe of `reportRepository.ts:884–934`, `reportService.ts:681–692`, migration 0012 |
| 03 | **An advance can appear on another customer's order.** An open order was reassigned from A to B through the repository update. The advance view still showed ₹50 against that order while the receipt still belonged to A. This is a display and ownership inconsistency. The probe did not transfer ledger money. | Block changing the customer while an active advance exists, or require a reviewed reversal and fresh receipt. Check both accounts, the order summary and the audit trail after edit, cancellation and partial invoicing. | SQLite probe and service review of `salesDocumentService.ts:96–112`, `salesDocumentRepository.ts:123–146,236–265`, migration 0031 |

### P0 · Reproducible exports and document history

| ID | Observed behavior and impact | Acceptance check | Evidence |
|---|---|---|---|
| 04 | **An old invoice changes classification after a customer edit.** With a saved sale snapshot containing a blank GSTIN, adding a valid GSTIN to the customer changed the same invoice from B2C to B2B on rerun. The query falls back to the live record for a null field. Purchase exports also read the current supplier GSTIN and product HSN. | Distinguish a missing snapshot from a saved blank. Freeze purchase details on posting. Re-export the same period after changing customer, supplier and item records. Historical rows must remain stable, with legacy exceptions identified. | SQLite probe of the invoice query in `gstReport.ts:119–150`. Purchase joins at lines 186–198 were inspected. See migration 0023. |
| 05 | **Supplier tax number checks disagree with customer checks.** A sample with a wrong check digit failed the buyer check but the purchase function returned `claimable`. | Validate consistently on save, import and export. Put uncertain historical records into a review list. Test blank, malformed, incorrect check digit and valid cases. | Function probe of `gstReport.ts:273,520–541`, `schemas/purchasing.ts:74`, `customerService.ts:137–147` |
| 06 | **Document ranges mix invoice series.** INV000001, B2B000001 and INV000002 were summarized as one INV range with three documents and one cancellation. The cancelled B2B number disappeared from the range labels. | Group by series and reset period. Reconcile issued, voided and active counts per group. Validate the full formatted identifier, including year and growing sequence. The current formatter accepts `SALES26-27-000001` with 17 characters. | Function probes of `gstReport.ts:464–478` and `src/shared/invoiceSeries.ts`. Workbook passes all invoice numbers together. |
| 07 | **The workbook needs an explicit reconciliation for returns.** Two ₹100 taxable B2C sales and a ₹100 credit produced ₹200 in B2C and ₹100 in table 3.1. Credit notes are separate and lack a place-of-supply column. Supplier returns carry no GST adjustment. | Show a gross-to-net reconciliation by rate, state and note type. Have a practitioner confirm the intended sheet treatment and supplier adjustments before changing the calculation. Include cross-period returns and reversals. | Function probes of `groupB2c` and `table31`, plus `groupCreditNotes` in `gstReport.ts` and `gstWorkbook.ts:47–57` |

These are observations about product output. The workbook describes itself as an auditor handoff. Different sheet totals alone do not establish an incorrect filing. The 1.3.0 changelog still calls for professional review of the GST rules.

### P1 · Editing after a void

**08 — A reopened document can fail on save.** After voiding its only invoice, a document line showed zero invoiced quantity. The UI and service allow editing. The save deletes and recreates lines, but the original immutable invoice link still references the old line. SQLite rejected that delete with a foreign-key error.

Preserve linked lines by versioning edits or provide a clear, supported cancel-and-copy flow. Test quotation, order and challan through conversion, void, edit and reinvoicing. Check the history, advance and stock after each step. Evidence comes from the SQL probe of migration 0030, `DocumentsPage.tsx:87–94`, `salesDocumentRepository.ts:123–146` and `database.ts:57`.

## 2. Missing and partial features

Each row gives the existing boundary and a practical first release. “Missing” means I found no complete workflow in the reviewed 1.3.0 code. These are product opportunities unless a plan is cited.

| Priority | Capability | Current boundary | First useful outcome |
|---|---|---|---|
| P1 | Cashier shift close | Day Book and collections exist. No opening float, counted close or signed variance workflow found. | Open at ₹500, receive ₹1,000 cash and ₹300 UPI, refund ₹50 cash. Expected cash is ₹1,450. A ₹1,440 count records a ₹10 shortage and reviewer. |
| P1 | Batch and expiry tracking | Expiry is a stock adjustment reason. Grocery stock has no lot-level receiving or expiry history. | Receive two lots, show near-expiry units, suggest the earliest expiry first, handle expired goods by policy and link returns to their lot. |
| P1 | Purchase-to-sale unit conversion | Different packs have their own variant balances. Fractional quantities already work. | Receive two cartons of 12, sell five pieces and show 19 remaining in one stock balance. Preserve barcode, cost and rounding rules. |
| P1 | Stock at a past date | Current stock and movement history exist separately. | Show opening, inflow, outflow and closing by SKU for any business period. Reconcile counts, supplier returns, challans, partial invoices and voids. |
| P1 | Reservation protection | Orders show reserved units and shortages. Checkout compares outflow with physical units on hand. | With 10 on hand and 8 promised, show 2 free. Warn on an unrelated sale of 3, allow a configured override, and let the owning order consume its reservation once. |
| P1 | Consistent document pricing | Billing uses assigned customer price lists. The sales document editor lacks the same automatic selection. | Quote the customer's agreed price, preserve it through partial conversion and require approval for a manual departure under the store's pricing policy. |
| P1 for electronics | Serialized delivery challans | Tracked devices work in sales, warranties and supplier returns. Challans explicitly refuse them. | Track each serial through dispatch, invoice, cancellation and return. Never deduct stock twice. |
| P2 | Purchasing and catalogue productivity | Product, customer and price-list imports exist. A general bulk catalogue editor and supplier onboarding import were not found. | Preview and validate category, reorder level and price changes, then commit atomically with a row-level audit. |
| P2 | Stock costing and margin analysis | Current cost values stock. Sales keep a cost snapshot. The profit report excludes uncosted lines. | Show uncosted items for correction, add item/category margins and agree a valuation policy before implementing weighted average or FIFO. |
| P2 | Bill extras | Free quantity and separate taxable charges remain open in `VYAPAR_SALES_GAP_PLAN.md` M11-14 and M11-16. | Carry free units and freight through stock, totals, print, returns and exports with approved rounding and tax rules. |
| P2 | Payment settlement | The QR and recorded payment methods help collect money. No bank or provider settlement matching workflow found. | Import a settlement file, match references, flag missing or duplicate entries and distinguish recorded from confirmed payments. |
| P2 | Follow-up and retention | Manual reminders and message drafts exist. PDF attachment is manual. No scheduled follow-up or points ledger found. | Pilot a reminder queue with contact history and opt-out. Add earn, redeem and return reversal only if repeat-shopper demand supports it. |
| Conditional | Tax integrations and accounting | Workbook export and expense-adjusted profit exist. No direct filing, e-invoicing, e-way bill generation, composition mode, general ledger or balance sheet found. | Validate the target shop segment first. Offer reviewed accountant exports before committing to provider integrations or a full accounting product. |

Evidence for these boundaries includes `docs/inventory.md` §§3–5, `docs/catalogue.md`, `docs/reports.md`, `docs/sales-documents.md`, `inventoryService.ts:101–125`, `inventoryRepository.ts:233–269`, `salesService.ts:281,433–453`, `salesDocumentService.ts:450–475`, `shareService.ts:51–52,193–208`, the IPC contract and migrations through 0035.

Multi-store synchronization, simultaneous shared-database use, mobile apps, online ordering and specialist restaurant or pharmacy workflows fall outside the initial [PRD scope](PRD.md#32-initial-release-non-goals). Revisit them with a specific target customer. Direct scale streaming is also deferred. Weight-embedded barcode scanning already exists.

## 3. Operational and release gaps

| Priority | Evidence and limitation | Completion check |
|---|---|---|
| P0 | `authService.ts:197–230` accepts a reusable developer recovery method across active administrator accounts. Ordinary recovery keys are single-use. | Retire the universal path. Use an expiring, store-bound single-use recovery process. Verify replay and cross-store rejection, offline recovery and audit entries. |
| P0 before scaling updates | Mainline contains a feed key and signed update metadata. `electron-builder.yml:48` still disables Windows update publisher verification. A signing hook exists. The status of an actual distributed installer was not verified. | Follow `docs/releasing.md` and `docs/windows-signing.md`. Verify the publisher on an installed upgrade and test failure, backup and recovery on supported Windows hardware. |
| P1 | The recorded 1.2.2 acceptance list leaves real printers, a legacy backup restore, reference hardware, screen reader, Windows installation, practitioner review and the electronics pilot open or waiting. The repository does not establish whether these happened elsewhere. | Record results against the candidate build. Add an installed-app journey from order and advance through partial invoice, refund, void, close and restore. Compare stock and balances before and after restore. |
| P1 | `docs/backup-and-recovery.md` describes unencrypted SQLite copies with integrity checks and a default local destination. Same-machine storage alone cannot recover from device loss. | Show where the last good copy resides. Offer protected external copies and demonstrate restore onto a second machine, including recovery credentials. |
| P1 | Setup is local, but starting the packaged trial needs a connection or a previously obtained activation code. The blanket offline setup claim in the PRD needs qualification. | Document the offline activation path before installation and test first launch without a network using a valid code. |

## 4. Suggested delivery order

1. **Establish a reproducible baseline.** Use a clean dependency install for the target commit. Turn cases 01–08 into regression tests with full migrated databases. Record the Windows build and active modules used for acceptance. Address the reusable recovery method in parallel with reconciliation work.
2. **Reconcile the books.** Fix 01–07 before expanding the reports. Check payment allocations, historical data and the handling of previously posted receipts before changing balances. Require zero unexplained differences across the sample supplier bill, Day Book, statements and workbook. Resolve 08 before relying on reopened documents.
3. **Close a real trading day.** Pilot shift close, dated stock and reservation warnings in one shop. Track unexplained cash differences, stock shortfalls and overrides. Confirm that faults are recoverable after restoring a backup.
4. **Choose the next vertical by evidence.** For grocery, prioritize unit conversion and expiry. For electronics, prioritize serialized dispatch and warranty field testing. For wholesale, prioritize reservation controls and consistent quotations. Measure actual exceptions in the pilot before taking on loyalty, integrations or multi-store architecture.

## Verification record

- **Checkout 1.2.2** — Ran `npm.cmd test -- --maxWorkers=3 --reporter=dot` on Node 24.22.1. 134 of 238 files passed, with 1,239 passing tests. The other 104 files failed during collection because ExcelJS could not be imported. Both `exceljs` and `electron-updater` are declared but absent from local `node_modules`. These are local dependency gaps. The run does not establish 104 product defects. Application dependencies were left unchanged.
- **Mainline 1.3.0** — Read the committed sources directly. Ran the version's TypeScript grouping, validation and formatting functions and selected SQL from its migrations and repositories against isolated in-memory SQLite fixtures. These targeted checks used reduced tables, without the full application or a shop database. The full 1.3.0 suite, end-to-end UI, hardware, live licensing, update distribution and filing workflows were not run.
- **Evidence limits** — Feature absence is based on the inspected desktop routes, IPC channels, data model, services and plans. No production telemetry, user interviews, live competitor testing or external tax review was available. The landing site and licence server were outside the detailed feature review.
