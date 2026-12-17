# Expenses and other income gaps in StorePro 1.3.0

17 December 2026 · [Vyapar research](vyapar-expenses-income.md) · [Delivery plan](planning/VYAPAR_EXPENSES_INCOME_GAP_PLAN.md)

**The largest missing workflow is other income.** StorePro already records paid operating expenses and reports them by category and payment method. A shop receiving a commission needs a distinct receipt that increases net profit without inflating retail sales, changing stock or settling customer debt.

## Baseline

Pulled `docs/vyapar` with fast-forward only and fetched GitHub main before comparison. The product baseline is [c961f14](https://github.com/gowtham0210/storepro_erp/commit/c961f14bb96de25d464b57b4410b1fcb7a3d0ec0), verified against the remote. All source paths below refer to this commit. The documentation branch has older application code.

**Change since the [accounting study](vyapar-accounting-gap.md).** The Day Book query now explicitly includes no-invoice returns and excludes credit from their money out. The earlier omission at 8af3f20 is historical. This review inspected that new branch but did not rerun the refund test.

## Coverage and priorities

| Workflow | StorePro evidence | Recommendation |
|---|---|---|
| Record paid expense | Category, business date, positive amount in minor units, one method and optional note. Search, date, method, category and status filters. | Keep this short form for immediate payments. |
| Correct mistakes | Audited create, edit, void and restore. Voided rows cannot be edited. Archived categories stay linked to old expenses. | Reuse the safeguards for income. |
| Review spending | Counts, totals, voided amounts, category and payment method tables, charts and CSV. | Preserve these views and make backdated activity unambiguous. |
| Other income | No dedicated entry, category, permission, report or other-income term found in the source tree. Net profit subtracts active expenses from gross profit. | **P0** Add received income, its Day Book movement, category totals and P&L contribution. |
| Unpaid expenses | One mandatory payment method. Credit rejected by database triggers. No current balance, due date, party or payment history on the expense record. | **P1** Introduce separate obligations and settlements if shops need bills paid over time. |
| Item analysis | The expense input has a single amount and note. No expense or income lines found. | **P1** Add optional quantity and amount detail without changing stock. |
| Evidence and filtering | No attachment field in the expense contract. The record stores its creator, but list filters do not include creator. | **P2** Add receipt handling and creator filters after defining access and retention. |

Vyapar shows paid and outstanding amounts separately. Its role checks, attachment actions and report controls were observed statically. Exact posting and permission behavior still needs live validation.

## SQLite checks on the refreshed code

Used the expense tables from migration 0001, the expense insert trigger from 0010, a minimal payment-method table, the three `expenseTotals` queries and the isolated expense branch of `dayBookRows`. The in-memory fixture used integer paise. All entries carried a 16 December 2026 expense date and a 17 December 09:00 IST entry timestamp.

| Fixture or change | Observed result |
|---|---|
| ₹120 Fuel by cash, ₹300 Rent by UPI and ₹40 voided Fuel by cash | Two active expenses totaling ₹420. One voided expense totaling ₹40. Category and method totals each reconcile to ₹420. |
| Attempt another ₹70 expense using credit | The insert trigger rejected it. Active total stayed ₹420. |
| Query Day Book for 16 December | Two active rows totaling ₹420 out. Both carry the 17 December timestamp. |
| Rename Fuel to Transport and repeat | The 16 December category and Day Book rows now display Transport. Totals stay unchanged. |
| Restore the ₹40 entry | Three active entries totaling ₹460. Cash ₹160 and UPI ₹300. No voided amount remains. |

**Date interpretation.** The query filters by `expense_date` and sorts using `recorded_at`. The renderer displays the time of that timestamp. With a backdated expense, its position can reflect the later entry time. The selected amount is correct. Show the expense date and label the separate entry time instead of inventing a payment time.

**Historical names.** Both reports join the current category name. This is consistent with intentional renaming, but a regenerated report can differ from a saved one. Decide whether historical exports should preserve original names before promising reproducibility.

These checks exercised selected SQL fragments. The service, full migration chain, renderer and exported files were not executed.

## Source map

| Path relative to `src/` | Evidence |
|---|---|
| `shared/schemas/expenses.ts` | Input constraints, 60-character category, 200-character note and list filters |
| `main/expenses/expenseService.ts` | `expense.view`, `expense.manage`, audit events, validation and restore rules |
| `main/db/migrations/0001_initial_schema.sql`, `0010_customer_credit.sql` | Expense columns and credit rejection on insert and payment-method update |
| `main/reports/reportRepository.ts` lines 975–1040 and 1210–1268 | Expense totals, no-invoice returns and Day Book dates |
| `main/reports/reportService.ts` near 493, 714 and 1216 | Report access, net profit calculation and CSV dispatch |
| `renderer/src/reports/ExpensesTab.tsx`, `DayBookTab.tsx` | Charts, breakdowns, export controls and time formatting |
