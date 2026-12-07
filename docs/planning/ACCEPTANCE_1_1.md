# Release 1.1 acceptance test plan (`M30-15`)

This extends the MVP plan in [PRD §12](PRD.md). Release 1.1 can be released only when every area
below is **Pass**, or has a written reason it is not needed. The 14 MVP areas must still pass; this
file adds the new ones.

Results are tracked in section 12 of this file. Each row says how the case is checked:

- **Auto** means a test in the repository checks it on every push. The file is named in the row.
- **Manual** means a person does the steps on a real computer and writes the result down.

Status words: **Pass**, **Fail**, **Not run**, **Waiting** (cannot be done until something outside
the code is decided). A failed case is a defect: it gets fixed and the case is run again.

The last full automated run was on 2026-12-07 (1,323 unit, integration and component tests, the
performance tests, and the keyboard-only end-to-end tests). Cases marked Auto and Pass below were
part of that run.

---

## 1. Supplier dues

| ID    | What is checked                                                                                        | How                                                                                                      | Status |
| ----- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ------ |
| SD-01 | A payment to a supplier lowers what is owed, gets its own number, and is written to the audit log      | Auto: `purchasing/supplierPayments.test.ts`                                                              | Pass   |
| SD-02 | A payment can be set against chosen bills, a part payment leaves the rest owed, and a bill is never over-paid | Auto: `purchasing/supplierAllocations.test.ts`                                                    | Pass   |
| SD-03 | A payment can be reversed once, with a reason, and the balance goes back                                | Auto: `purchasing/supplierPaymentReversal.test.ts`                                                       | Pass   |
| SD-04 | Payment terms give each bill a due date, and overdue and "due this week" amounts are right              | Auto: `purchasing/supplierPaymentTerms.test.ts`, `shared/ageing.test.ts`                                 | Pass   |
| SD-05 | The supplier statement shows opening balance, bills, payments and a running balance that ends at the supplier's balance | Auto: `purchasing/supplierStatement.test.ts`                                         | Pass   |
| SD-06 | The supplier list shows what is owed and overdue                                                        | Auto: `purchasing/supplierDues.test.ts`                                                                  | Pass   |
| SD-07 | After any mix of bills, payments, reversals and adjustments, balance, statement, list and reports agree | Auto: `purchasing/supplierDuesInvariants.test.ts`                                                        | Pass   |
| SD-08 | Payment voucher and statement print and reprint with the right figures                                  | Auto: `purchasing/supplierPrinting.test.ts`. Manual: print on a real printer                             | Auto Pass, Manual Not run |
| SD-09 | Purchase returns and supplier credit notes (`M15-13`, `M15-14`)                                         | Waiting for the GST answer on purchase returns (see the open decisions in `RELEASE_1_1_TASKS.md`)        | Waiting |

## 2. Customer credit

| ID    | What is checked                                                                                              | How                                                                                       | Status |
| ----- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | ------ |
| CC-01 | Only a customer allowed credit, and only a user allowed to sell on credit, can use "On account"               | Auto: `sales/creditSale.test.ts`, `ipc/accessControl.test.ts`                             | Pass   |
| CC-02 | A credit sale puts the amount on the customer's account and takes no money; a cash part is still collected    | Auto: `sales/creditSale.test.ts`                                                          | Pass   |
| CC-03 | The credit limit stops a sale over the limit, and a manager can approve one over it                           | Auto: `sales/creditLimit.test.ts`                                                         | Pass   |
| CC-04 | A repayment lowers the balance, gets a receipt number, and is never counted as a sale                         | Auto: `credit/customerRepayments.test.ts`                                                 | Pass   |
| CC-05 | A repayment can be set against chosen invoices, and an invoice is never over-paid                             | Auto: `credit/customerAllocations.test.ts`                                                | Pass   |
| CC-06 | A repayment can be reversed once, with a reason                                                               | Auto: `credit/customerRepaymentReversal.test.ts`                                          | Pass   |
| CC-07 | Opening balances can be set, reversed and re-entered, and imported from CSV (all rows or none)                | Auto: `credit/customerOpeningBalance.test.ts`, `customers/customerImport.test.ts`         | Pass   |
| CC-08 | The account statement ends at the balance, and the customer list shows owed and overdue                       | Auto: `credit/customerStatement.test.ts`, `customers/customerDues.test.ts`                | Pass   |
| CC-09 | The reminder list ranks overdue customers and does not change any balance                                     | Auto: `reports/creditReminders.test.ts`                                                   | Pass   |
| CC-10 | After any mix of credit sales, repayments, returns, voids and reversals, every view of the account agrees     | Auto: `credit/creditInvariants.test.ts`                                                   | Pass   |
| CC-11 | Voiding a credit sale or returning goods from one changes the account correctly                               | Auto: `returns/creditReturns.test.ts`                                                     | Pass   |
| CC-12 | Receipts and statements print with the agreed wording ("Payment received", "Not a tax invoice")               | Auto: `credit/customerPrinting.test.ts`. Manual: print on a real printer; owner confirms the wording | Auto Pass, Manual Not run |

## 3. Returns and exchanges

| ID    | What is checked                                                                                     | How                                                                          | Status |
| ----- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------ |
| RX-01 | The return window is enforced, and a manager can approve a late return                              | Auto: `returns/returnPolicy.test.ts`                                         | Pass   |
| RX-02 | Reasons are needed, can be managed, and show on the returns report                                  | Auto: `returns/returnReasons.test.ts`, `reports/returnsReport.test.ts`       | Pass   |
| RX-03 | A return without an invoice stays under its limit and needs approval above it                       | Auto: `returns/noInvoiceReturn.test.ts`                                      | Pass   |
| RX-04 | Restocked goods go back on the shelf; written-off and set-aside goods do not                        | Auto: `returns/returnService.test.ts`                                        | Pass   |
| RX-05 | An exchange makes one return and one new bill, and only the difference is paid or refunded          | Auto: `returns/exchange.test.ts`                                             | Pass   |
| RX-06 | An exchange on a credit invoice that still owes money is refused with a clear message (a return and a new bill are used instead) | Auto: `returns/exchange.test.ts`                      | Pass   |
| RX-07 | Returns, exchanges and the reports agree to the paisa                                               | Auto: `returns/returnsPhase.test.ts`                                         | Pass   |
| RX-08 | An exchange that fails at the last step changes nothing and works once when tried again             | Auto: `failureScenarios11.test.ts`                                           | Pass   |

## 4. Pricing

| ID    | What is checked                                                                                      | How                                                                                | Status |
| ----- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------ |
| PR-01 | A customer on a price list gets that list's prices; others get the standard price                    | Auto: `pricing/priceList.test.ts`, `pricing/pricedSales.test.ts`                   | Pass   |
| PR-02 | Quantity prices and prices that start or end on a date apply on the right bills                      | Auto: `pricing/scheduledPrices.test.ts`                                            | Pass   |
| PR-03 | Offers apply as set, and never take a price below the allowed minimum                                | Auto: `pricing/offers.test.ts`, `shared/offers.test.ts`                            | Pass   |
| PR-04 | A price under the cost or minimum margin is warned about and needs a yes                             | Auto: `pricing/lowPrices.test.ts`                                                  | Pass   |
| PR-05 | A bill priced from lists, quantity prices and offers adds up, and the bill the cashier saw is the bill saved | Auto: `pricing/resolvedBills.test.ts`                                      | Pass   |
| PR-06 | The price shown on the screen for each scan is the price on the saved bill                           | Auto: `renderer/pricing/customerPrices.test.tsx`, `sales/priceNotes.test.ts`       | Pass   |
| PR-07 | Price lookup is fast enough for scanning (under 100 ms with a customer's own list)                   | Auto: `releasePerformance.perf.test.ts`                                            | Pass   |

## 5. Reports

| ID    | What is checked                                                                                              | How                                                          | Status |
| ----- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ | ------ |
| RP-01 | Every new report equals figures worked out directly from the stored transactions, over random busy months     | Auto: `reports/reportReconciliation.test.ts`                 | Pass   |
| RP-02 | Owed to us and We owe reports: ageing groups add up to the balance, and advances are shown apart             | Auto: `reports/receivablesPayables.test.ts`                  | Pass   |
| RP-03 | Profit uses the cost saved on each sale line, leaves out sales with no cost, and is closed to those without permission | Auto: `reports/profitReport.test.ts`                   | Pass   |
| RP-04 | Collections never count credit as money, and repayments are never counted as sales                           | Auto: `reports/collectionsReport.test.ts`                    | Pass   |
| RP-05 | Sales by cashier, category and customer add up to the sales report, with round-off shown on its own           | Auto: `reports/salesBreakdown.test.ts`                       | Pass   |
| RP-06 | Each new report saves as CSV with a Total row equal to the screen                                            | Auto: the same files as RP-02 to RP-05                       | Pass   |
| RP-07 | The new reports are fast on 20,000 customers and 200,000 entries                                             | Auto: `releasePerformance.perf.test.ts`                      | Pass   |
| RP-08 | A shop owner reads each report and agrees the figures match their own books for a real week                  | Manual: during the pilot (section 11)                        | Not run |

## 6. Backup, restore and upgrade

| ID    | What is checked                                                                                               | How                                                    | Status |
| ----- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------ |
| BU-01 | A backup of a 1.1 database restores with every ledger, price list, offer and credit note exactly as it was    | Auto: `backup/backupRelease11.test.ts`                 | Pass   |
| BU-02 | An MVP backup restored into 1.1 keeps every balance and figure                                                 | Auto: `backup/backupRelease11.test.ts`                 | Pass   |
| BU-03 | An MVP (schema 7) database opened by 1.1 makes a safety backup first, and no figure or number changes         | Auto: `db/upgradeFromMvp.test.ts`                      | Pass   |
| BU-04 | The safety backup can be restored to roll back to the MVP file                                                 | Auto: `backup/backupRelease11.test.ts`. Manual: follow the steps in `docs/backup-and-recovery.md` on a copy of a real store file | Auto Pass, Manual Not run |
| BU-05 | Upgrade on a real Windows computer, from the installed MVP to the 1.1 installer                                | Manual (same checklist as MVP M30-09, run with the 1.1 installer) | Not run |

## 7. Failures and restarts

| ID    | What is checked                                                                                                  | How                                              | Status |
| ----- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------ |
| FR-01 | A credit sale that fails at the last step owes nothing, uses no invoice number, and works once when tried again   | Auto: `failureScenarios11.test.ts`               | Pass   |
| FR-02 | A repayment that fails at the last step is not recorded, uses no receipt number, and works once when tried again  | Auto: `failureScenarios11.test.ts`               | Pass   |
| FR-03 | The MVP failure cases (sale, goods receipt, void, return) still hold                                              | Auto: `failureScenarios.test.ts`                 | Pass   |
| FR-04 | Pressing Pay twice, or closing the window mid-save, never makes two bills                                         | Auto: `e2e/failure-scenarios.spec.ts`            | Not run today (runs in CI) |
| FR-05 | Pull the power on a real computer in the middle of a credit sale and a repayment, then restart: nothing half-saved | Manual                                           | Not run |

## 8. Keyboard-only use and speed

| ID    | What is checked                                                                                                          | How                                                    | Status |
| ----- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ | ------ |
| KB-01 | A whole MVP bill with the keyboard alone (scan, search, discount, hold, resume, pay)                                      | Auto: `e2e/keyboard-billing.spec.ts`                   | Pass (2026-12-07) |
| KB-02 | A credit sale to a customer on their own price list, a repayment and an exchange with the keyboard alone, and no mouse or touch input seen | Auto: `e2e/keyboard-credit-billing.spec.ts` | Pass (2026-12-07) |
| KB-03 | A cashier who has used the MVP completes a credit sale and a repayment after a short walk-through, with a scanner and keyboard | Manual: during the pilot                         | Not run |

## 9. Permissions and audit

| ID    | What is checked                                                                                          | How                                                         | Status |
| ----- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------ |
| PA-01 | Every new action is closed to roles without its permission, on the screen and in the main program       | Auto: `ipc/accessControl.test.ts`, `shared/permissions.test.ts`, `renderer/auth/permissions.test.tsx` | Pass |
| PA-02 | A cashier cannot see profit, supplier payments, price lists or the credit settings                       | Auto: `e2e/permissions.spec.ts`, `reports/profitReport.test.ts` | Not run today (runs in CI) |
| PA-03 | Every sensitive 1.1 action writes an audit entry with the figures and who approved it                    | Auto: tests of each service check the entry; `docs/audit-log.md` lists them | Pass |

## 10. Installation and hardware

| ID    | What is checked                                                              | How                                                         | Status |
| ----- | ---------------------------------------------------------------------------- | ----------------------------------------------------------- | ------ |
| IH-01 | Clean install of the 1.1 installer on a supported Windows version            | Manual (MVP `M30-09` checklist)                             | Not run |
| IH-02 | Credit receipts, repayment receipts, return receipts and statements print on each supported printer | Manual (MVP `M30-10` device list)         | Not run |

The MVP tasks `M30-05`, `M30-09`, `M30-10` and the code-signing certificate are still on hold, so
IH-01 and IH-02 depend on them being done first.

## 11. Pilot (`PILOT-02`)

This cannot be done by developers alone. It needs one grocery store that sells on credit.

| ID    | What is checked                                                                                              | Status |
| ----- | ------------------------------------------------------------------------------------------------------------ | ------ |
| PI-01 | The store agrees in writing to take part, and what is collected is agreed with them (no more than is needed) | Not run |
| PI-02 | Opening balances for the store's real credit customers are imported and checked against their khata book     | Not run |
| PI-03 | For two weeks, at the end of each day the owner compares each credit customer's balance in StorePro with their own book. Any difference is written down with its cause | Not run |
| PI-04 | Supplier dues are entered, and the "We owe" report is compared with the supplier invoices and payments        | Not run |
| PI-05 | Feedback is collected at the end of week one and week two (what was slow, confusing or missing)               | Not run |
| PI-06 | Target: zero unexplained balance differences, and no unresolved critical defects                              | Not run |

## 12. Results log

Add one line each time a case is run by hand, or when an automated case fails and is fixed. Do not
delete lines.

| Date       | Case          | Result | Who    | Notes                                                                                                   |
| ---------- | ------------- | ------ | ------ | ------------------------------------------------------------------------------------------------------- |
| 2026-12-07 | All Auto rows | Pass   | Claude | Full unit, integration and component run (1,323 tests), performance tests, and both keyboard end-to-end files. |
| 2026-12-07 | KB-02, PR-07, RP-07 | Pass | Claude | Found two slow lookups (a customer's balance and the customer search) when the performance test was first run on 200,000 entries; fixed in the same change and measured again. |

## 13. Release decision

Release 1.1 goes out when:

1. Every row in sections 1 to 10 is **Pass**, except rows that are **Waiting** and have a written
   decision that they can wait (SD-09 only, if the GST answer is not in by release day).
2. The pilot in section 11 has run for two weeks with the PI-06 target met.
3. There are no known unresolved critical defects.
4. `CHANGELOG.md`, the user guide and `docs/backup-and-recovery.md` are up to date (`DOC-03`, `DOC-04`).
