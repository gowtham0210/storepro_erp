# Accounting and finance gaps in StorePro 1.3.0

17 December 2026 · [Vyapar evidence](vyapar-accounting.md) · [Implementation plan](planning/VYAPAR_ACCOUNTING_GAP_PLAN.md)

**Fix the missing refund first.** A shop can overstate net receipts by ₹50 on the small example below. Even after that fix, using net receipts to close a till would include ₹500 of UPI money in the cash count.

## Baseline and scope

StorePro evidence comes from local `origin/main` at `8af3f20` (1.3.0, migrations through 0035). The documentation checkout contains older product code. Use `git show 8af3f20:<path>` for the paths below. The comparison covers six surfaces in the installed Vyapar build. A missing capability means no corresponding workflow was identified in the reviewed code. It may exist on another branch. Vyapar observations are static and the tests below target StorePro only.

| Capability | StorePro evidence | Gap and priority |
|---|---|---|
| Day Book | **Partial.** Bills, invoice returns, customer receipts, supplier payments and expenses. In, out, net and full CSV. | **P0** Include no-invoice refunds. Preserve method breakdown and source references. |
| Cash Flow | **Partial inputs.** Payment records distinguish methods. Day Book collapses non-credit tenders into one value. | **P0** Calculate cash-only opening, running and closing figures. Separate backdated events from entry times. |
| Cash in Hand | **No register found.** Printing can trigger a physical drawer. | **P0** Establish an opening count, controlled corrections and a counted close with reasons for variance. Counted close is a StorePro proposal. |
| Bank Accounts | **Partial inputs.** A payment method identifies how money was received. | **P1** Identify its destination, support multiple accounts and separate internal transfers from external movements. |
| Bank Statement | **No account statement found.** Party balances answer what is owed by or to a party. | **P1** Show account-specific opening, deposits, withdrawals, transfers, running balance and export. Provider settlement remains separate. |
| Balance Sheet | **No equivalent found.** Party ledgers, stock and profit reports cover parts of the business. | **Conditional** Establish opening balances, account mapping, journal coverage and reconciled totals before offering a statement. |

## Reproduced discrepancy

Executed the unchanged SQL from `src/main/reports/reportRepository.ts` at lines 884–934 in an in-memory SQLite database. Used the table definitions from migration 0012 before the view replacements and minimal tables for the other query inputs. The synthetic timestamps 1, 2 and 3 fell inside [0, 4). Values below are rupees. The query receives integer paise.

| Event | Expected money in | Expected money out | Query result |
|---|---:|---:|---|
| S1, ₹1,000 bill with ₹300 cash, ₹500 UPI and ₹200 customer credit | 800 | 0 | ₹800 in, ₹1,000 bill |
| R1, linked invoice return paid in cash | 0 | 20 | ₹20 out |
| R2, return without an invoice paid in cash | 0 | 50 | No row |
| **Totals** | **800** | **70** | **₹800 in, ₹20 out** |

Expected net receipts are ₹730. The query yields ₹780. Physical cash movement is ₹300 − ₹20 − ₹50 = ₹230. The ₹200 on credit changes the customer balance. The fixture isolates report SQL and excludes full application validation, migration dependencies, UI and CSV execution.

**Cause.** The return branch starts from `sale_returns`, joins `sales` and sums non-credit `return_refunds`. Migration `0012_no_invoice_returns.sql` stores the second workflow in `no_invoice_returns` and `no_invoice_return_refunds`. Neither table participates in the query. The service sums returned rows and the CSV uses the same report, so both depend on that omission.

## Other constraints on reconciliation

- **Dates.** Sales use completion time, returns use return time and payments use receipt or payment time. Expenses are selected by `expense_date` but ordered and displayed using `recorded_at`. A backdated expense may display an entry time outside the selected business date. Retain both values.
- **Corrections.** The query excludes voided sales, reversed customer receipts, reversed supplier payments and archived expenses. A later change can alter an earlier report. Decide how to communicate changes to a closed day before treating a re-run as a historical record.
- **Payment identity.** Migration 0010 defines cash, UPI, card, other and credit. A UPI label alone cannot identify a bank account or prove settlement. Leave unidentified historical destinations explicit.
- **Supplier bills and advances.** The [workflow review](planning/STOREPRO_GAP_ANALYSIS.md) cases 01 and 03 describe gross payable and advance ownership issues. Resolve those before using party balances as control totals. Paying a supplier and recognizing the bill are separate events.

## Source map

| Path under `src/` at 8af3f20 | What to inspect |
|---|---|
| `main/reports/reportRepository.ts` | `dayBookRows`, source unions, date rules and reversal exclusions |
| `main/reports/reportService.ts` | `dayBook` at 681–692, permission, timezone, totals and CSV dispatch near 1164 |
| `renderer/src/reports/DayBookTab.tsx` | Five row labels, first 500 rows on screen, full CSV, net calculation |
| `main/db/migrations/0010_customer_credit.sql` | Payment method kinds and credit restrictions |
| `main/db/migrations/0012_no_invoice_returns.sql` | Separate return header, items, method allocations and immutability |
| `main/printing/printingService.ts` | Receipt printing and drawer control near 614 |

For missing workflows the review also searched the source tree for cash sessions, cash flow, cash in hand, bank accounts, general ledger, chart of accounts and balance sheet. Naming differences may hide related functionality.
