# StorePro — Release 1.1 Task Breakdown

**Source:** PRD.md §5 (Release 1.1), FR-064, FR-070 to FR-074, FR-082, MODULES.md, MVP_TASKS.md
**Scope:** P1 items only: **supplier dues, customer credit, enhanced retail returns, configurable pricing**, plus the reports and release work they need. Electronics, restaurant, pharmacy, sync and licensing are excluded and listed at the end.

**Task ID format:** `M<module>-<nn>`, with module numbers from MODULES.md. Numbers continue after the MVP tasks, so `M15-08` is the first new Suppliers & Purchases task (the MVP ended at `M15-07`). `R11-nn` is for release-wide work that belongs to no single module.
**Size (rough estimate for one developer):** S = up to 1 day · M = 2–3 days · L = 4–5 days. Sizes are planning placeholders and should be re-estimated by the team.

**Status (2026-12-07):** Phase 8 is done except the release branch (`R11-07`). Phase 9 is done: `M15-08` to `M15-19`. `M15-13` and `M15-14` are built without GST (see Open Decisions). Phase 10 is done: `M17-04` to `M17-18`. Phase 11 is done: `M16-08` to `M16-16` and `M10-08` to `M10-17`. Phase 12 has started (`M19-10` to `M19-15` done, which finishes the reports; `M20-08`, `M30-11`, `M30-12`, `M30-13`, `M30-14` and `M30-15` done; the plan is in `docs/planning/ACCEPTANCE_1_1.md`; `DOC-03` and `DOC-04` are written; the `PILOT-02` plan is in `docs/planning/PILOT_1_1.md`, but the pilot has not started). The Phase 7 (MVP release readiness) tasks that are still open (M30-05, M30-10, DOC-01, PILOT-01 and the real code-signing certificate) are **on hold**, and are not part of this file. Release 1.1 is built on top of the MVP code in `main`.

---

## Ground rules carried over from the MVP

These keep the new work consistent with the MVP's design. They are not tasks.

- **Money and quantities** use the integer minor units and fixed-precision helpers (`M02-07`, `M02-08`). No floats.
- **Don't store what can be derived** (`docs/data-model.md` §1). A customer's balance and a supplier's balance are **views over an append-only ledger**, never a number someone can edit.
- **Append-only history.** Credit, payments, repayments, credit notes and price changes are never edited or deleted. A mistake is fixed by a **reversing entry** that points at the original.
- **One transaction per business event.** A credit sale, a repayment, a supplier payment, an exchange: each saves all its rows and its audit entry in one transaction, with an injected-failure test (as in `M15-07`, `M16-07`).
- **Permission + audit on everything** that moves money or changes a price (`M06`, `M07`). Cashiers needing a manager's approval use the existing approval flow.
- **Migrations are forward-only.** Release 1.1 adds migrations `0008` onwards: `0008` is the new permissions, then supplier dues (`0009`), customer credit (`0010`) and pricing (`0011`). Each new migration gets an upgrade test from the previous version (`M30-09` pattern).
- **Credit is not cash.** A sale on credit, a repayment and a supplier payment must never be mixed into "cash received" in reports (FR-082).

---

## Phase 8 — Decisions & Foundations

Settle the open questions first. Everything after this phase depends on the answers.

### R11 · Release 1.1 Planning & Shared Foundations

| ID | Task | Depends on | Size |
|---|---|---|---|
| R11-01 | Decide the credit policy with the store owner: who may buy on credit, per-customer limit or none, grace period, whether a sale over the limit is blocked or needs manager approval, interest/late fee (default: none). Record it in `docs/customers.md` | — | S |
| R11-02 | Decide the supplier-payment policy: payment methods allowed (cash, UPI, bank transfer, cheque), part-payment against a bill vs. on-account payment, early-payment discount (default: none). Record it in `docs/purchasing.md` | — | S |
| R11-03 | Decide the returns policy: return window (days), returns without an invoice (allowed? with what limit?), refund to store credit vs. cash, restocking fee (default: none) | — | S |
| R11-04 | Decide the pricing scope: price lists, customer-specific prices, quantity slabs, date-limited offers, rounding of derived prices. Cut anything that is not asked for by a pilot store | — | S |
| R11-05 | Design note `docs/ledgers.md`: the shared append-only **party ledger** pattern used by customers and suppliers (entry types, sign convention, reversal rule, derived balance view, opening balance) | R11-01, R11-02 | M |
| R11-06 | Add new permissions to the registry (`credit.sell`, `credit.collect`, `credit.override`, `supplier.pay`, `purchase.return`, `return.noinvoice`, `price.manage`, `report.profit`) and map them to roles; update `docs/permissions.md` and the access-control test that lists every channel | M06-03 | S |
| R11-07 | Version bump to `1.1.0`, release branch, changelog file (`CHANGELOG.md`) | — | S |

**Done when:** every decision above is written down, the ledger design is reviewed, and the new permissions exist with tests.

**Status (2026-10-22):** R11-01 to R11-07 are done, except the release branch, which is left until you want one.

- **Decisions (R11-01 to R11-04):** credit is per customer with a limit and a manager override and no interest; supplier payments may be cash, UPI, bank transfer or cheque, part-paid or on account, with no early-payment discount; returns have a 7-day window with manager override, no-invoice returns for managers only up to an owner-set limit (off until set), and refund to store credit; pricing covers price lists, quantity prices, scheduled prices and offers. Each is written in the module's doc (`customers.md`, `purchasing.md`, `returns.md`, `pricing-and-tax.md`).
- **Ledger design (R11-05):** `docs/ledgers.md`. Balances are derived from entries, never stored. The ledgers read the source documents (sales, goods receipts, returns), and only the new money events get new tables. Reversal, not edit. Credit is never counted as cash collected.
- **Permissions (R11-06):** migration `0008` adds the eight permissions; `docs/permissions.md` has the new rows. Administrators and managers hold all of them, cashiers hold `credit.sell` and `credit.collect`, inventory operators none. The role test, the catalogue test and the migration tests (`upgrade.test.ts`, `backupService.test.ts`) were updated, and all 725 tests pass.
- **Version (R11-07):** `package.json` and the lock file are at `1.1.0`, and `CHANGELOG.md` is new.
- **Naming changed from the plan:** the permission `credit.limit.override` became `credit.override`, because the catalogue test allows only one dot in a code.

---

## Phase 9 — Supplier Dues

FR-064: track recorded supplier payments and outstanding balances. Built first because it only reads existing purchase data and adds outflow entries; it proves the ledger pattern before customer credit uses it.

### M15 · Suppliers & Purchases (Release 1.1 scope)

| ID | Task | Depends on | Size |
|---|---|---|---|
| M15-08 | Migration `0009`: `supplier_payments`, `supplier_payment_allocations`, `supplier_credit_notes` (+ lines), `supplier_ledger_entries` (opening, adjustment, reversal), and the views `v_supplier_ledger` / `v_supplier_balances` (posted receipts − payments − credit notes + opening balance) | R11-05, M02-09 | L |
| M15-09 | Supplier opening balance: enter what is already owed at go-live, once per supplier, audited | M15-08 | S |
| M15-10 | Supplier payment service: record a payment (method, reference, date, note) as one append-only entry; permission `supplier.pay`; audit | M15-08, M12-01, R11-06 | M |
| M15-11 | Allocate a payment to one or more bills, or leave it **on account**; a bill shows paid / part-paid / unpaid (derived, never stored); over-allocation blocked | M15-10 | M |
| M15-12 | Reverse a mistaken payment with a reversing entry (reason required, manager approval); the original stays visible | M15-10 | S |
| M15-13 | Purchase return: return received goods to a supplier from a posted receipt; quantity cannot exceed what is still on hand and what was received; posts a stock movement out | M15-08, M14-01 | L |
| M15-14 | Supplier credit note: created by a purchase return or entered directly; reduces the balance; can be settled against a later bill | M15-13 | M |
| M15-15 | Due dates and payment terms per supplier (e.g. net 15); each bill gets a due date from the terms | M15-08 | S |
| M15-16 | Supplier statement screen: opening balance, bills, payments, credit notes, running balance, and a date range | M15-10, M15-14 | M |
| M15-17 | **Stock → Suppliers** list shows balance owed and overdue amount; filter "owes money" and "overdue"; **Pay supplier** action | M15-11, M15-15 | M |
| M15-18 | Print a supplier payment voucher and a supplier statement on the receipt/A4 engine (`M13`) | M15-16, M13-02 | M |
| M15-19 | Tests: balance equals bills − payments − credit notes; payment never changes stock; reversal restores the balance; part-payment status; atomic save under an injected audit failure; permissions | M15-11, M15-14 | M |

**Done when:** an owner can see who they owe, how much and since when, record a payment against a bill or on account, return goods to a supplier, and print a statement, with the balance always agreeing with the entries.

**Status (2026-11-11):** `M15-08` to `M15-12` and `M15-15` to `M15-19` are done. `M15-13` and `M15-14` (purchase returns and credit notes) were built on 2026-12-07 without any GST adjustment; see `docs/purchasing.md` §17.

- **M15-08:** migration `0009` adds the five tables, their rules and the views, described in `docs/ledgers.md` §12. Tests are in `src/main/db/supplierLedger.test.ts`, with an upgrade test from schema 8 in `upgrade.test.ts`.
- **M15-09:** an opening balance can be entered once per supplier from **Stock → Suppliers**, and removed with a reason so a corrected one can be entered (`docs/purchasing.md` §9). It needs `supplier.pay`. Removing it does not ask for a second person's approval, because only managers and administrators hold `supplier.pay`.
- **M15-10:** `recordPayment` and `listPayments` in `SupplierAccountService`, with the channels `suppliers:record-payment` and `suppliers:list-payments` and the audit action `supplier.payment_recorded` (`docs/purchasing.md` §10). The screen is **Pay** on the Suppliers list (`M15-17`). A cheque needs its number. Migration `0009` gained `supplier_payments.request_key`, so a repeated save records a payment once.
- **M15-11:** a payment can be set against bills when it is recorded or later (`suppliers:set-payment-allocations` replaces the set); `suppliers:list-bills` lists bills with what is still owed; **Purchases → Goods received** has a **Payment** column (unpaid, part-paid, paid). Over-payment of a bill and over-allocation of a payment are refused. Audit action `supplier.payment_allocated` (`docs/purchasing.md` §11). Bills are chosen on screen when paying (`M15-17`).
- **M15-12:** `suppliers:reverse-payment` reverses a payment with a reason; the balance is restored, its bills show as unpaid again and the payment stays on record, marked reversed (`docs/purchasing.md` §12). "Manager approval" uses the existing approval flow: managers and administrators hold `supplier.pay` and reverse directly; anyone else needs a manager to approve the one request, and the approver is recorded. Audit action `supplier.payment_reversed`. On screen from `M15-17`.
- **M15-15:** payment terms (days) per supplier, on the supplier form and list. Each bill's due date is saved when it is posted, from the bill date (or posting day) plus the terms in force then, so later changes to the terms don't move it (`docs/purchasing.md` §13). Overdue is worked out when asked. Migration `0009` gained `suppliers.payment_terms_days` and `goods_receipts.payment_due_date`. Bills posted before the upgrade have no due date.
- **M15-16:** **Statement** on each supplier row opens the supplier statement for a range of dates: opening balance, bills, payments, credit notes and reversals, with the running balance, the balance brought forward and the closing balance (`docs/purchasing.md` §14). Channel `suppliers:get-statement`. Built before `M15-14`: credit notes will appear in it once they can be recorded. The ledger view now puts a reversal after what it reverses when both have the same time.
- **M15-17:** the Suppliers list shows **We owe** and **Overdue** for each supplier, with a **Dues** filter (we owe money, has overdue bills); `suppliers:list` takes `dues` and returns `balanceMinor` and `overdueMinor`. **Pay** opens a payment dialog that lists unpaid bills oldest first; ticked bills are paid oldest first and the rest stays on account. **Reverse** on a payment line of the statement, with manager approval for staff without `supplier.pay` (`docs/purchasing.md` §15). Changing a payment's bills after it is recorded has a channel but no screen yet.
- **M15-18:** the payment voucher and the supplier statement print on the receipt printer (58 mm or 80 mm), from the statement window, each payment line, and the **Pay** dialog (`docs/purchasing.md` §16, layouts in `src/shared/supplierDocuments.ts`). Voucher prints are audited (`supplier.voucher_printed`). There is no A4 layout yet: the MVP print engine only has receipt rolls. A4 for statements can be added later on the same documents.
- **M15-19:** each task already had its own tests (balance formula, stock unchanged, reversal, part-payment, nothing saved when the audit entry fails, permissions). `src/main/purchasing/supplierDuesInvariants.test.ts` adds three that look at the account as a whole: after every step of a month with a supplier, and after 300 seeded random actions (bills, payments with random bills, changed allocations, reversals, credit notes, opening balances), the balance worked out from the raw rows agrees with `v_supplier_balances`, the statement (and each running balance in it), and the Suppliers list; every bill and payment stays within its limits; stock never moves; and a refused action changes nothing, audit log included. A role table checks every supplier dues channel for the four roles through the real IPC. Credit notes are added directly to the database until `M15-14` gives them a service; the tests for the credit note service come with it.
- **Added beyond the task text:** the view `v_supplier_bills` (paid, part-paid, unpaid), and two document number sequences (`PV` for payment vouchers, `SCN` for supplier credit notes).
- **Left for later tasks:** the stock movement for returned goods (`M15-13`) and setting a credit note against a bill (`M15-14`). These may still change migration `0009`, because Release 1.1 has not been released.

---

## Phase 10 — Customer Credit

FR-082: credit transactions and repayments are recorded as such, never treated as cash received. Depends on the policy in `R11-01`.

### M17 · Customers & Credit (Release 1.1 scope)

| ID | Task | Depends on | Size |
|---|---|---|---|
| M17-04 | Migration `0010`: `customer_receipts` (repayments) and `customer_receipt_allocations`, `customer_credit_entries` (opening, adjustment, reversal), credit limit and allow-credit flag on customers, views `v_customer_ledger` / `v_customer_balances`; extend `payment_methods` with a `credit` (on account) kind and `return_refunds` with the same (see `docs/ledgers.md`) | R11-05, M12-01 | L |
| M17-05 | Credit limit and "allow credit" flag per customer; store-wide default; limit cannot be set without `credit.override` | M17-04, R11-06 | S |
| M17-06 | Customer opening balance: enter what is already owed at go-live, once per customer, audited | M17-04 | S |
| M17-07 | **Pay on credit** at the counter: a customer must be attached; the unpaid part of the bill goes on the customer's account; works in a split with cash/UPI; saved atomically with the sale | M17-04, M11-12, M12-02 | L |
| M17-08 | Limit check at checkout: block, or ask a manager to approve, when the new balance would pass the limit; show balance and headroom on the bill | M17-07, M17-05 | M |
| M17-09 | Repayment service: record money received against a customer's balance (method, reference, date); permission `credit.collect`; appears as **repayment**, not as a sale; audit | M17-04, M12-01 | M |
| M17-10 | Allocate a repayment to specific invoices or leave it on account; an invoice shows paid / part-paid / unpaid (derived) | M17-09 | M |
| M17-11 | Reverse a wrong repayment or wrong credit entry with a reversing entry (reason, manager approval) | M17-09 | S |
| M17-12 | Void and return behaviour: voiding a credit sale removes it from the balance through a reversal; a return on a credit sale reduces the balance before any cash is refunded | M17-07, M16-04 | M |
| M17-13 | Customer account screen: balance, limit, invoices outstanding with age, repayments, running ledger, date range | M17-10 | M |
| M17-14 | **Sell → Customers** list shows balance and overdue; filter "owes money"; **Collect payment** action; customer picker at the counter shows the balance | M17-13 | M |
| M17-15 | Print a repayment receipt and a customer statement on the `M13` engine; repayment receipt says "Payment received", not a sale invoice | M17-09, M13-02 | M |
| M17-16 | Reminder list: customers whose balance is older than N days, with phone numbers, exportable as CSV (no message sending in this release) | M17-13, M22-03 | S |
| M17-17 | CSV import of customers with opening balances (extends the `M22` importer: validate, preview, atomic commit) | M17-06, M22-02 | M |
| M17-18 | Tests: credit sale posts the unpaid part exactly once; repayment is not counted as sales; limit enforced and overridden; void/return reduce the balance; reversal; split payments; atomic failure; permissions | M17-12 | L |

**Done when:** a regular customer can buy on credit within their limit, pay it back in parts, and the owner can see every rupee owed and every repayment without the sales reports changing.

**Status (2026-11-11):** `M17-04` to `M17-18` are done.

- **M17-04:** migration `0010` (`docs/ledgers.md` §13). `payment_methods` gains the kind `credit` and the one **On account** method; it is rebuilt, so the migration runs with foreign keys off. The app hides that method from the counter, the payment settings and expenses until `M17-07`. The database refuses a credit sale without a customer allowed credit, a refund to the account without a customer, and an expense or repayment on account; the limit itself is left to the checkout service (`M17-08`). `v_customer_invoices` was added beyond the task text, like `v_supplier_bills`. Repayment receipts are numbered `RCP000001`.
- **M17-05:** **Credit** on each customer row allows credit with a limit of the customer's own or the store default, and **Settings → Customer credit** holds the default limit and the overdue days (`docs/customers.md` §7). Changing a customer's credit needs `credit.override`; a cashier asks a manager to approve. A customer can't be allowed credit with no limit at all, and the default can't be cleared while someone relies on it. Audit actions `customer.credit_limit_changed` and `credit.settings_updated`. The overdue-days setting was added here too, since it is a store-wide credit setting the later lists need. New `CreditService` (`src/main/credit/`), which the later credit tasks build on.
- **M17-06:** **Opening balance** on each customer row (managers and administrators, `credit.override`, no approval offered to cashiers: it is go-live data). Once per customer; corrected by removing it with a reason and entering it again (`docs/customers.md` §8). It doesn't need the customer to be allowed credit. Audit actions `customer.opening_balance_set` and `customer.opening_balance_reversed`. New `CustomerLedgerRepository` (`src/main/credit/`).
- **M17-07:** **On account** in **Take payment**, for a bill whose customer is allowed credit, by someone with `credit.sell` (`docs/customers.md` §9, `docs/billing-and-payments.md` §1). Checkout checks the customer and permission again; one on-account line per bill. `payments:list-methods` now includes the method; expenses and returns filter it out and their services refuse it. The sales report leaves it out of **Collected** and shows **Sold on credit** (`soldOnCreditMinor`). Held bills carry whether their customer allows credit. Until `M17-12`, a return on a credit sale refunds money.
- **M17-08:** checkout refuses a sale on account that takes the balance over the limit (own or store default) unless the user holds `credit.override`; a cashier gets the manager approval flow, and the audit entry records the limit, balance after and approver (`docs/customers.md` §10). The bill's customer bar shows the balance and headroom, and **Take payment** warns before completing. New `CreditLimits` helper (`src/main/credit/creditLimits.ts`) used by both checkout and `customers:get-credit-status`. The test backend's cashier now has `credit.sell` and `credit.collect`, as migration 0008 grants.
- **M17-09:** `recordRepayment` and `listRepayments` on `CreditService`, channels `customers:record-repayment` and `customers:list-repayments`, audit action `credit.repayment_recorded` (`docs/customers.md` §11). Paid with one of the counter's methods, never On account. Repeat-save safe through a request key. No screen yet: **Collect payment** is `M17-14`.
- **M17-10:** allocations when recording or later (`customers:set-repayment-allocations` replaces the set), `customers:list-invoices` with paid status and overdue, `customers:get-repayment`; audit action `credit.repayment_allocated` (`docs/customers.md` §12). A reversed repayment's allocations can't be changed or cleared (the supplier review finding 2 applied up front).
- **M17-11:** `customers:reverse-repayment` (`credit.override`, manager approval for cashiers), audit action `credit.repayment_reversed` (`docs/customers.md` §13). "Wrong credit entry": the only entries the app creates are opening balances, already corrected by removal (`M17-06`); adjustments have no screen or service yet, so there is nothing else to reverse. No screen yet: it comes with the account screen (`M17-13`).
- **M17-12:** a void frees the repayments set against the sale (they go back on account) and its audit entry says so; a return refunds to the account first, up to `ReturnableSale.onAccountOwedMinor` (the invoice's `outstanding_minor`), enforced by `ReturnService`, shown in the return dialog, and printed as "Credited to account" (`docs/customers.md` §14). This also covers `M16-11`.
- **M17-13:** **Account** on each customer row opens the account screen: summary, unpaid invoices with age and overdue, repayments with **Reverse**, and the statement for a date range (`customers:get-statement`, `docs/customers.md` §15). The customer ledger view now puts voids, like reversals, after other entries of the same moment (migration `0010`, unreleased).
- **M17-14:** **Owes** and **Overdue** columns and a **Dues** filter on the Customers list (`customers:list` returns `balanceMinor` and `overdueMinor`; overdue uses the store's overdue days); **Collect payment** dialog with invoices ticked oldest first; the counter's customer picker shows what each customer owes (`docs/customers.md` §16).
- **M17-15:** repayment receipt ("PAYMENT RECEIVED", "Not a tax invoice") and account statement on the receipt printer (`src/shared/customerDocuments.ts`, `docs/customers.md` §17), from the account screen and **Collect payment**. Built before the open decision on wording: the wording is a working choice to confirm, and credit-sale invoices are unchanged (their **On account** payment line shows the account part). Receipt prints are audited.
- **M17-16:** **Reports → Credit reminders** with a days field (starts at the store's overdue days), phone numbers, last repayment and last sale on account, and CSV export (`reports:credit-reminders`, export kind `credit-reminders`; `docs/customers.md` §18). Age is worked out oldest-first, so opening balances count. Needs `report.view` and `customer.view`.
- **M17-17:** **Customers → Import CSV** (`import:customers-template`, `-preview`, `-commit`; `CustomerImportService`): name, phone, email, address, gstin, opening balance and date, allow credit, credit limit; preview with every problem per row, all-or-nothing commit, one audit entry `data.customers_imported` (`docs/data-import.md`). Creates new customers only; needs `data.import` and `credit.override`. Fixed columns with common other headings rather than the product importer's column mapping screen.
- **M17-18:** each task had its own tests (unpaid part posted once, repayments not sales, limit and approval, voids and returns, reversals, split payments, atomic saves, permissions). `src/main/credit/creditInvariants.test.ts` adds the whole account: after every step of a month with a credit customer and after 300 seeded random actions (sales cash, split or on account, repayments with random invoices, changed allocations, reversals, returns on credit sales, voids, opening balances), what the customer owes worked out from the raw rows agrees with `v_customer_balances`, the statement and each running balance, the credit status and the Customers list; every invoice and repayment stays within its limits; a refused action changes nothing, audit log included; and the sales report never counts credit as collected (collected + sold on credit = billed) or repayments as sales. A role table checks every credit channel for the four roles through the real IPC.

---

## Phase 11 — Enhanced Returns & Configurable Pricing

### M16 · Returns & Refunds (Release 1.1 scope)

| ID | Task | Depends on | Size |
|---|---|---|---|
| M16-08 | Return policy settings: return window in days, items that cannot be returned (per product flag), whether a manager can override the window | R11-03, M03-01 | M |
| M16-09 | Enforce the policy in `quoteReturn` / `ReturnService`; an expired return needs `return.create` + manager approval, recorded in the audit entry | M16-08 | M |
| M16-10 | Refund to **store credit**: the refund is added to the customer's account balance instead of paid out (needs a customer; uses the M17 ledger, as a negative balance, i.e. credit in the customer's favour) | M17-04, M16-04 | M |
| M16-11 | Refund against a credit sale: reduce what the customer owes first, then refund only the excess (links to `M17-12`) | M17-12 | S |
| M16-12 | Return without an invoice: permission `return.noinvoice`, a per-return value limit, product chosen manually, reason required, refunded at the current catalogue price or an entered amount (manager approval) | R11-03, M16-04 | L |
| M16-13 | Exchange in one step: take the return, then bill the replacement on the same screen; the difference is paid or refunded once; both documents are linked | M16-04, M11-12 | L |
| M16-14 | Return reason codes (damaged, wrong item, expired, changed mind, other) chosen per return line; configurable list | M16-04 | S |
| M16-15 | Returns report: by period, product, reason code, cashier and disposition, with value refunded and goods written off; CSV export | M19-01, M22-03, M16-14 | M |
| M16-16 | Tests: window enforced and overridden; store-credit refund moves the balance and not the till; no-invoice limit; exchange net amount and atomic save; reasons on the report | M16-13 | M |

**Status (2026-12-07):** `M16-08` to `M16-16` are done.

- **M16-08:** **Settings → Returns** (return window, 7 days to start, empty for no limit; whether a manager can approve a late return) and a **Returns** choice on each product (`products.returnable`, migration `0011`, so the price list migration for `M10-08` becomes `0012`). Channels `returns:get-policy`, `returns:set-policy`; audit action `returns.policy_updated` (`docs/returns.md` §10). Nothing is enforced yet: that is `M16-09`.
- **M16-09:** `ReturnService.create` refuses a late return unless the request carries `acceptLate` (needs `return.create`, held by managers, so a cashier's request is approved by a manager as always), refuses it outright when the store never accepts late returns, and refuses any line of a product marked not returnable. The window is one pure function, `returnWindowStatus` (`src/shared/returns.ts`), counted in store calendar days, used by the service and the screen. `returns:find-sale` returns `window` and each line's `returnable`. The audit entry gains `lateReturn` (`docs/returns.md` §11). Two older tests that return against an invoice dated before the test clock now set no time limit.
- **M16-10:** a return's `credit` refund may now be more than the invoice still owes: the excess is store credit on the customer's account (a negative balance). `ReturnService` requires the account refund to be at least what the invoice owes and a customer on the invoice; the return dialog adds **Store credit (on account)** as a refund method and sends one merged account refund (`docs/returns.md` §12, `docs/customers.md` §14). No new tables or permission. Not done: letting a customer who is **not** allowed credit spend store credit at the counter (the **On account** method still needs `allow_credit`); this needs a change to the sale rules and is left for a decision.
- **M16-12:** returns without an invoice are in their own tables (migration `0012`), off until the owner sets a limit (`returns:set-policy` now carries `noInvoiceLimitMinor`), and need `return.noinvoice` plus manager approval for a cashier. Products are picked by hand; the credit is the catalogue price or an entered amount; a reason is required; no tax is recorded (waiting for the GST answer); the refund may be store credit when a customer is chosen. They appear in the stock ledger, the customer ledger and the sales report. Price lists will use migration `0015` (`0013` is the exchange link, `0014` the return reasons). Screens: **Sales → Returns → Return without an invoice** (`docs/returns.md` §13). Not done: the screen cannot warn about a non-returnable product when it is picked (the server refuses it on save).
- **M16-13:** `ExchangeService` makes an ordinary return and an ordinary sale in one transaction and links them in `exchanges` (migration `0013`). The screen is **Sales → Returns → Exchange goods**; the difference is paid or refunded once; each document is booked in full and the part covered by the goods is booked as paid and refunded in the same method, so the till nets out (`docs/returns.md` §14). Replacement items are at catalogue price with no discount. Not done: paying the difference on account, and an exchange against a credit invoice that still owes money (refused with the return rule's message).
- **M16-14:** `return_reasons` (migration `0014`, five starting reasons) and a `return_reason_code` on every returned line, for returns on invoices and without one (and so exchanges). The three return screens ask **Why is it coming back?** for each item and need an answer; **Settings → Return reasons** adds, renames, archives and restores (`docs/returns.md` §15). The service still accepts a line with no reason (older returns and other callers show "Not recorded").
- **M16-15:** **Reports → Returns** (`reports:returns`, `ReportService.returns`): value refunded and goods written off, grouped by reason, goods, cashier, item and day, with every returned line and a CSV export. It includes returns without an invoice and agrees with Refunds on the sales report (`docs/reports.md` §2).
- **M16-16:** `src/main/returns/returnsPhase.test.ts` checks the returns work as a whole: an exchange moves only the difference through the till (and a refund the same), a refund as store credit leaves the till alone, and the returns report agrees with Refunds on the sales report. The window, no-invoice limit, exchange atomic save and reasons are covered by `returnService.test.ts`, `noInvoiceReturn.test.ts`, `exchange.test.ts` and `returnReasons.test.ts`.
- **M16-11:** already built as part of `M17-12` (a return on a credit sale reduces what the customer owes first, then refunds only the excess, enforced by `ReturnService` and shown in the return dialog; tests in `src/main/returns/creditReturns.test.ts`). Nothing more was needed; `M16-10` added the store credit for any excess.

### M10 · Pricing, Discount & Tax Engine (Release 1.1 scope: configurable pricing)

Scope depends on `R11-04`. The items below are the usual set; cut what the pilot stores do not need.

**Status (2026-12-07):** `M10-08` to `M10-17` are done, which finishes Phase 10.

- **M10-08:** migration `0015` adds `price_lists` (with one undeletable **Standard** list that applies to everyone), `price_list_items` and `customers.price_list_id`. Design in `docs/pricing-and-tax.md` ("Price list tables"). Tests: `src/main/db/priceLists.test.ts`.
- **M10-09:** `resolveUnitPrice` and `PriceRule` in `src/shared/pricing.ts`: customer list, then Standard, then catalogue; inside a list a quantity price, then a started date window. Not yet used by billing (that comes with `M10-11` and `M10-16`). Rules in `docs/pricing-and-tax.md`.
- **M10-10:** **Price lists** screen (Stock group, `price.manage`): lists, prices with a smallest quantity and days, set many prices a percentage from the catalogue price with rounding, CSV import with a check before saving, audit entries. Backend `PriceListService`, `PriceListImportService`; channels `price-lists:*`. Tests: `src/main/pricing/priceList.test.ts`, `src/renderer/src/pricing/priceLists.test.tsx`.
- **M10-11:** migration `0016` adds `sales.price_list_id`, `sale_items.price_source` and `sale_items.price_list_id`. `PriceResolver` (`src/main/pricing/priceResolver.ts`) is used by checkout and by the new channel `prices:resolve`, so the screen and the server give the same price. **Customers → Price list** (`price.manage`) assigns a list (`price-lists:assign`, audit `customer.price_list_changed`). The bill, the sales list and the invoice show the list. Tests: `src/main/pricing/pricedSales.test.ts`, `src/renderer/src/pricing/customerPrices.test.tsx`.
- **M10-12:** **Quantity prices** on the price list screen (`price-lists:set-quantity-prices`, audit `price_list.quantity_prices_set`); a bigger quantity must not cost more; the bill note names the step. Tests: `src/main/pricing/scheduledPrices.test.ts`, `src/renderer/src/pricing/priceSteps.test.tsx`, `src/renderer/src/sales/priceNotes.test.ts`.
- **M10-17:** migration `0019` adds `held_bill_items.price_checked`; a held price that was right when held is accepted at checkout without an override. Tests: `src/main/pricing/priceRules.test.ts` (precedence, held bills, reprints) and `src/renderer/src/sales/holdDiscount.test.ts`.
- **M10-16:** `calculateBill` is unchanged; `src/main/pricing/resolvedBills.test.ts` runs 60 random bills with resolved prices and offers against the engine and the views.
- **M10-15:** migration `0018` adds `businesses.min_margin_bp` (**Minimum margin** in settings). `MarginGuard` (`src/main/pricing/marginGuard.ts`) uses `checkMargin` (`src/shared/margin.ts`); every price and offer change takes `acknowledgeLowPrice`, and the screen offers **Save anyway**. Tests: `src/shared/margin.test.ts`, `src/main/pricing/lowPrices.test.ts`, `src/renderer/src/pricing/lowPrice.test.tsx`.
- **M10-14:** migration `0017` adds `offers` and `sale_items.offer_id/offer_name/offer_saving_minor`; **Offers** tab on the price lists screen (`offers:*`, audit `offer.*`); `chooseOffers` in `src/shared/offers.ts`; `PriceResolver` applies offers after the list price, and the bill and invoice show them. Tests: `src/shared/offers.test.ts`, `src/main/db/offers.test.ts`, `src/main/pricing/offers.test.ts`, `src/renderer/src/pricing/offers.test.tsx`.
- **M10-13:** **Schedule price change** (`price-lists:schedule`, audit `price_list.price_scheduled`) and **History** (`price-lists:history`); the old price ends the day before and stays as history. Same tests.

| ID | Task | Depends on | Size |
|---|---|---|---|
| M10-08 | Migration `0015` (was `0011`): `price_lists`, `price_list_items` (variant, price, optional from/to date, optional minimum quantity), `customers.price_list_id`; default list is the catalogue selling price | R11-04, M09-02 | L |
| M10-09 | Price resolution as a pure function in `src/shared/pricing.ts`: customer's list → quantity slab → date window → catalogue price; the **same function** is used by billing, the screen and tests | M10-08, M10-02 | M |
| M10-10 | Price list management screen: create/edit/archive a list, add items, bulk-set a percentage over or under the catalogue price, and import from CSV; permission `price.manage`; audit | M10-08, M22-02 | L |
| M10-11 | Assign a price list to a customer (e.g. Wholesale); show the list name on the bill and in the invoice history | M10-09, M17-01 | S |
| M10-12 | Quantity slabs ("buy 10 or more at ₹X") for a product; the cashier sees which slab applied | M10-09 | M |
| M10-13 | Scheduled price changes: a new selling price takes effect from a date; the old price remains in history; sales keep the price they were made at | M10-08 | M |
| M10-14 | Date-limited offers: a percentage or fixed-amount offer on a product or category for a period; offers do not stack unless configured; the applied offer is stored on the sale line | M10-09 | L |
| M10-15 | Below-cost and below-margin warning when a price or offer is set under cost or under the store's minimum margin; override needs `price.manage` | M10-10, M15-05 | S |
| M10-16 | Keep the line calculation unchanged: price resolution happens **before** `calculateBill`; extend the 60-bill SQLite property test with resolved prices and offers | M10-09, M10-06 | M |
| M10-17 | Tests: list/slab/date precedence; offer plus bill discount; role discount limits still apply; held bills keep the price they were held at; invoices reprint with the price they were sold at | M10-14 | M |

**Done when:** a wholesale customer is billed on their own price list, a slab and a dated offer apply by themselves, every sale keeps the price it was made at, and no price rule can bypass the discount limits.

---

## Phase 12 — Reports, Release Readiness

### M19 · Reports & Dashboard (Release 1.1 scope)

| ID | Task | Depends on | Size |
|---|---|---|---|
| M19-10 | Receivables report: balance per customer, ageing buckets (0–30, 31–60, 61–90, 90+ days), total owed; CSV export | M17-13, M22-03 | M |
| M19-11 | Payables report: balance per supplier, ageing, overdue, due this week; CSV export | M15-16, M22-03 | M |
| M19-12 | Profit and margin report: sales minus cost of goods sold, by day, product, category; cost uses the cost recorded on the sale line; definitions added to `src/shared/reports.ts` | M19-02, M15-05 | L |
| M19-13 | Credit and collections in the dashboard: money owed to the store, money the store owes, and "collected today" (cash + UPI + repayments) kept separate from sales | M19-10, M19-11 | M |
| M19-14 | Reports by cashier, by category and by customer | M19-04 | M |
| M19-15 | Reconciliation tests: every new report equals totals worked out separately from the ledgers; credit never appears in cash collected; repayments never appear in sales | M19-12, M19-13 | M |

### M20 · Backup & Restore (Release 1.1 scope)

| ID | Task | Depends on | Size |
|---|---|---|---|
| M20-08 | Extend the backup → restore → consistency test to include ledgers, price lists and credit notes; restore an MVP (schema 7) backup into 1.1 and keep every balance | M20-07, M15-08, M17-04, M10-08 | M |

### M30 · QA & Release

| ID | Task | Depends on | Size |
|---|---|---|---|
| M30-11 | Upgrade test: MVP v7 database with real sales, purchases and returns → 1.1 migrations; pre-migration safety backup made; no existing figure changes | M30-09, M10-08 | M |
| M30-12 | Keyboard-only billing test extended: credit sale, repayment, exchange, price-list customer | M30-06, M17-07, M16-13 | S |
| M30-13 | Failure-scenario tests: crash mid credit sale, mid repayment, mid exchange; nothing half-saved | M30-07, M17-07 | M |
| M30-14 | Performance: customer list with 20,000 customers and 200,000 ledger entries; supplier statement; price resolution per scan stays within the PRD §11 scan target | M30-08, M10-09 | M |
| M30-15 | Acceptance test plan for Release 1.1 (extends PRD §12): supplier dues, credit, returns, pricing, reports; results tracked | All | L |
| DOC-03 | Update the user guide: paying suppliers, selling on credit, collecting repayments, exchanges, price lists, new reports | All | M |
| DOC-04 | Update `docs/backup-and-recovery.md` and release notes: what changed, how to upgrade, how to roll back from the safety backup | M30-11 | S |
| PILOT-02 | Pilot in one grocery store that sells on credit; collect consented feedback and balance-accuracy checks | All | L |

---

## Suggested Order

1. **Phase 8** decisions and ledger design (one week at most; do not start Phase 10 without `R11-01`).
2. **Phase 9** supplier dues (smallest, proves the ledger pattern).
3. **Phase 10** customer credit (largest, touches billing).
4. **Phase 11** returns and pricing (returns first because store credit needs Phase 10; pricing can run in parallel with returns if two people are available).
5. **Phase 12** reports, upgrade tests, acceptance, pilot.

Tasks that can run in parallel once Phase 8 is done: Phase 9 and `M10-08` to `M10-10` (pricing data and screens), because they touch different tables and screens.

---

## Open Decisions Blocking Tasks

| Decision | Blocks |
|---|---|
| Credit policy: who may buy on credit, limit rules, late fees (`R11-01`) | M17-04 to M17-18, M16-10 |
| Supplier payment methods and part-payment rules (`R11-02`) | M15-08 to M15-18 |
| Return window, no-invoice returns, store credit (`R11-03`) | M16-08 to M16-16 |
| Pricing scope: which of lists, slabs, dated prices and offers are really needed (`R11-04`) | M10-08 to M10-17 |
| GST on purchase returns and credit notes, and input tax credit (PRD §15; still pending a GST practitioner). The returns and credit notes are built and work out no tax; only the tax treatment is open | Tax part of M15-13, M15-14 |
| Exact invoice wording for credit sales and for repayment receipts (M17-15 was built with working wording: "Payment received", "Not a tax invoice"; confirm or change) | M17-15, M16-13 |
| Reference store size for the new reports (extends the MVP size-targets decision) | M30-14 |
| Which of these P1 items the first pilot store will actually use | Order of Phases 9–11 |

---

## Out of Release 1.1 Scope (deferred)

- Interest, late fees and automatic reminders (SMS, WhatsApp, email) on overdue credit.
- Loyalty points and per-customer discounts (separate from price lists).
- GST input credit and full purchase-tax accounting.
- Bank reconciliation, cheque tracking and a general ledger or accounts module.
- Merging duplicate customers and suppliers.
- Online payment collection and payment links.
- Electronics serial numbers and warranty tracking (M25, Release 1.2).
- Restaurant ordering, tables and kitchen tickets (M26, Release 1.3).
- Pharmacy batches, expiry and regulated workflows (M27, Release 1.4).
- Multi-counter and multi-store synchronization (M28, Release 2).
- Licensing, activation and auto-update (M29, open decision).
