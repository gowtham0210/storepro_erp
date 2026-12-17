# Expenses and other income delivery plan

17 December 2026 · Proposed changes against StorePro main at `c961f14`

[Vyapar evidence](../vyapar-expenses-income.md) · [StorePro comparison and SQLite fixture](../vyapar-expenses-income-gap.md)

**First release goal** — A shop can record a received commission, trace the receipt through Day Book and explain its effect on net profit. Existing paid expenses remain quick to enter. The following priorities and behavior are proposals.

## 1. Protect expense totals and dates · P0

Turn the comparison fixture into integration tests on a fully migrated database. Check the entry service, expense report, Day Book and CSV together.

- Carry the effective business date alongside the recorded timestamp. Sort by business date first with a stable source ID for ties. Label the audit timestamp separately and avoid implying a known payment time for date-only entries.
- Keep the current paid-expense form and credit restrictions. Test archived methods and categories, duplicate names, zero amounts, unauthorized changes and editing after void.
- Keep original exports available when a category is renamed. Label regenerated reports as using current category names unless historical names have been captured.

**Acceptance** — The 16 December report includes ₹420 paid, ₹40 voided and ₹120 physical cash out. A 17 December entry timestamp remains visible as audit information. Restoring the voided cash expense once raises paid expenses to ₹460 and cash out to ₹160. Repeating restore changes neither total.

## 2. Record received other income · P0

Add a dedicated income register with its own categories. Use the existing expense service patterns for validation, audit, archiving, search, edit, void and restore. Separate income records from sales, credit collections and expense refunds.

| Layer | Deliverable |
|---|---|
| Storage | Income category, positive integer amount in minor units, receipt date, one active non-credit method, optional reference and note, actor, timestamps and void state. Retain stable IDs. |
| Access | Distinct view and manage permissions enforced by main-process handlers. Retain report and profit permissions for their own outputs. Test denied direct IPC calls. |
| Entry | Category and method selectors, business date, amount, optional note, reference, history and duplicate-submit protection. Explain where to record customer repayments and transfers. |
| Reporting | Active and voided totals, category and method views, source drill-down and CSV. Add a dedicated incoming Day Book row. Only the cash method affects physical cash. |
| Profit | Display gross profit, received other income, active expenses and net result separately. Keep the existing unknown-cost warning. Exclude income from retail sales, merchandise margins, stock and customer balances. |

Use a single saved income record as the source of the movement. Prevent duplicate receipt creation after a retry. Never infer income from existing unmatched payments. Handle corrections to closed days through the [accounting plan](VYAPAR_ACCOUNTING_GAP_PLAN.md).

### End-to-end acceptance example

Start with ₹1,000 gross profit and phase 1's ₹420 active expenses. Record ₹150 commission by UPI and ₹50 other income in cash. The table covers these entries alone for movement totals. Gross profit is a separate report input.

| State | Other income | Day Book in | Day Book out | Cash change | Net profit |
|---|---:|---:|---:|---:|---:|
| Expenses only | ₹0 | ₹0 | ₹420 | −₹120 | ₹580 |
| Both receipts active | ₹200 | ₹200 | ₹420 | −₹70 | ₹780 |
| Commission voided | ₹50 | ₹50 | ₹420 | −₹70 | ₹630 |
| Commission restored | ₹200 | ₹200 | ₹420 | −₹70 | ₹780 |

Ensure screen and CSV agree after each change. A duplicate submit, cash-to-bank transfer or repayment against a customer invoice must add zero other income.

## 3. Support outstanding expenses · P1

Keep the immediate-payment shortcut. For deferred payment, store the expense obligation separately from settlement legs. Include payee, reference, date, due date, original total, allocations and reversal links. Check whether an existing supplier obligation covers the bill before creating another. Preserve the credit-method restriction on paid legs.

Proposed rule for deferred expenses is to recognize the full expense on its business date and move money only on settlement dates. Confirm the reporting basis with the product owner before enabling deferred entries. Ensure migration treats each existing paid expense as already settled and never creates a second outflow.

**Acceptance** — A ₹500 bill paid ₹200 by UPI today and ₹100 cash tomorrow leaves ₹200 due. The two days show ₹200 and ₹100 out respectively. Total expense remains ₹500. Reversing tomorrow's payment restores ₹300 due. Block excess payment and require reversal or reassignment before voiding a settled obligation.

## 4. Add item detail and supporting evidence · P1–P2

Offer optional expense and income lines with quantity, unit, price and saved amount. Require lines to reconcile to the header. Preserve historical prices and keep non-stock items out of inventory. Show unitemized amounts alongside item totals. Avoid multiplying header totals when joining lines and payments.

Add receipt attachments and creator filters after defining permissions, retention and backup behavior. Verify that a restricted user cannot retrieve files through an export or direct IPC call.

**Acceptance** — A ₹300 expense with two lines and two payments contributes ₹300 to the category total, ₹300 across item rows and ₹300 across payments. A later master price edit leaves historical amounts unchanged. A separate ₹50 unitemized expense raises the category total to ₹350 with ₹50 visibly unallocated.

## Rollout

Back up and test restoration before migrations. Compare expense and Day Book totals before and after upgrade. Pilot received income before enabling outstanding expenses. On a discrepancy, disable the new entry action, preserve existing receipts and audit history, and reconcile affected periods before resuming.
