# Vyapar expenses and other income

17 December 2026 · Windows desktop · [StorePro comparison](vyapar-expenses-income-gap.md) · [Delivery plan](planning/VYAPAR_EXPENSES_INCOME_GAP_PLAN.md)

**Three figures matter for an expense.** Vyapar carries the original amount, the amount recorded as paid and the current balance separately. The category report uses the original amount. A payment report can therefore differ from an expense report for the same period.

## Expense workflow

| Step | Observed in the renderer | Evidence |
|---|---|---|
| Find a cost | Select a category or an expense item and search its transactions. Category rows have amounts and balances. | E, D |
| Inspect a transaction | Date, time, reference, category, party, amount, payment type, status, due date and current balance are available to the row builder. | E |
| Follow up | Paid, unpaid and overdue states appear alongside payment history and make-payment actions. Payment terms and bill-to-bill settings affect the UI. | E, R |
| Review records | Attachment download, edit and category deletion actions exist. The delete path checks eligibility before confirmation. Some categories expose edit or delete restrictions. | E |
| Report | Expense transactions offer item detail and payment status options. Category reporting includes date, firm and user controls. An expense graph exposes time and firm controls. | R, C, G |

The row builder adds `getCashAmount()` to `getBalanceAmount()` for the transaction amount. It reads `getTxnCurrentBalanceAmount()` separately. “Cash amount” is the internal field name. Payment types are read separately, so that field alone cannot identify physical cash.

For example, if the fields contain ₹200 paid, ₹300 original balance and ₹200 current balance, the row shows ₹500 amount and ₹200 still due. A ₹100 later payment would explain the difference. This example illustrates the arithmetic. The exact settlement sequence needs a live test.

The expense list has special paths for manufacturing, payment-in discounts, loyalty and loan-related categories. The P&L loader adds selected manufacturing expense amounts to direct expenses. The [profitability study](vyapar-reports-analytics.md) also found separate loan fee, interest and loyalty deductions. Adding every category total to those deductions could count a cost twice.

## Other income workflow

The Other Income screen has its own category list, search, create, rename and delete actions. The add control checks the Other Income role capability. The UI includes empty-name and duplicate-name errors, category deletion eligibility and attachment download. These checks establish UI behavior only.

The list calculates amount as the cash field plus the balance field. The transaction report's amount column uses the cash field, with a zero fallback. The category query also sums that field. A nonzero balance could make the list and report differ. Whether the entry form permits an outstanding income balance remains unverified.

The income list loader starts with saved income categories and assigns zero where no aggregate exists. The category report starts from query results and resolves names. An unused category can therefore appear in the management list without a corresponding report row.

## How the reports are built

| Report | Source and grouping | Measure |
|---|---|---|
| Expense category | Expense transactions and mapped journal lines, grouped by category ID | Sum of cash fields plus sum of original balances. Current balances are summed separately. |
| Other income category | Other income transactions and mapped journal lines, grouped by name ID | Sum of the amount field exposed as cash |
| Expense item | Item master joined to transaction lines and expense headers, grouped by item ID | Sum of quantity and line totals. Unit price comes from the item master. |
| Other income item | Item master joined to transaction lines and other income headers, grouped by item ID | Quantity and amount by item |

The category paths include journal sources that the item paths do not join. Compare item totals with the itemized subset and show the remaining difference separately. The expense item's displayed unit price can also differ from historical line totals divided by quantity. Both item reports expose date filters, filtered totals, printing and Excel export.

The [accounting study](vyapar-accounting.md) traced expense amounts to the outgoing branch and other income to the incoming branch in Day Book and Cash Flow. The cash report depends on which payment legs reach its loader. The business P&L model adds other income and subtracts other expenses when calculating net profit.

## Evidence and limits

The local archive SHA-256 was rechecked as `ef7a8ede0c9ac1646301f2df7dde1f8ff1abf87026b27cc38a21dfac410f4266`. REA MCP 6.8.0 analyzed all 17 JavaScript filenames containing Expense or Income, including print helpers. The run used limits of 3,000 semantic nodes and 300 unknowns. Evidence ID `ev_f097b1271b81bb52b283cb134fd5b67db1312e1ce93536afbfe090af211ac661`. Temporary copies were removed.

A separate static pass resolved string tables in memory and inspected the following renderer and shared database paths. D is an additional shared bundle outside the 17-file selection.

| Key | Archive filename fragment | What to inspect |
|---|---|---|
| E | `ExpenseContainer_ExpenseContainer` | Row mapping, payment history, category controls |
| R | `ExpenseContainer_ExpenseReportContainer` | Payment status, balance due, print and Excel |
| C, G | `ExpenseCategoryReportController`, `ExpenseGraphReportComponent` | Filters and graph options |
| I | `jsx_OtherIncomeContainer`, `OtherIncomeReportContainer` | Role check, list amount and report getter |
| Items | `ExpenseItemReportContainer`, `IncomeItemReportContainer`, `IncomeCategoryReportContainer` | Measures, totals and export controls |
| D | `dbManager-DBManager_DALLayer_AuditTrails` | `getTransactionsForExpenseCategoryReport`, `getTransactionsForIncomeCategoryReport`, `getExpenseItemReportList`, `getIncomeItemReportList`, `loadIncomeList` |

No Vyapar code was executed or shop database opened. The static pass does not establish posting order, subscription restrictions, recurring entries, tax handling or attachment retention.

## Live verification checklist

1. Record a ₹500 expense with ₹200 paid by UPI. Pay ₹100 in cash next day. Compare the original total, balance, status, payment history and both days' cash movements.
2. Record other income by bank and compare the list, transaction report, category export, bank statement and P&L. Try an unpaid entry and record whether the form accepts it.
3. Add an itemized expense, change the item master price and rerun the export. Check quantity, unit price and total separately.
4. Compare a mapped journal entry, a manual expense and a manufacturing cost across category, item and P&L reports. Check for double counting and repeat with restricted access.
