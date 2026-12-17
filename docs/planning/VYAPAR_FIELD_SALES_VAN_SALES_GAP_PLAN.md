# Field sales and van sales delivery plan

17 December 2026 · [Research](../vyapar-field-sales-van-sales.md) · [Gap analysis](../vyapar-field-sales-van-sales-gap.md)

Start with a dispatcher operating one StorePro computer. Treat a van as a stock location and a trip as the period during which one person takes responsibility for its goods and collections. A van may still hold goods after a trip closes.

## 1. Establish stock custody

- Assign existing balances to a default warehouse during migration. Verify the business totals before and after migration for each variant and tracked serial.
- Record each transfer as a linked decrease and increase in one transaction. Reject an unavailable quantity at the source even when another location has enough. Retrying the same transfer must leave quantities unchanged.
- Give the dispatcher a preview showing source, destination, quantity, units and balances after transfer. Recheck availability when either location changes and again at commit.
- Define who can dispatch, sell, accept returns, write off damage and approve discrepancies. Log the operator and the responsible salesperson separately.

## 2. Start and operate a trip

Assign an available van and salesperson. Reject overlapping active assignments for either. Record opening quantities, retained stock and any opening cash float. Block reassignment until a supervisor records a handover.

Link sales, delivery challans, refunds, debt receipts, reversals and expenses to the trip and their original documents. A sale from a challan must retain the existing single stock deduction. A task for collecting payment is complete only when linked to a receipt or closed with an explicit outcome such as customer unavailable.

## 3. Reconcile the return

**Stock example** — Start with 50 in the warehouse and an empty van. Load 20, sell 12, accept one resalable return and write off two damaged units. Expected van stock is 20 − 12 + 1 − 2 = **7**. The business owns 37 saleable units.

| Closing choice | Warehouse | Van | Total saleable |
|---|---:|---:|---:|
| Retain for next trip | 30 | 7 | 37 |
| Return to warehouse | 37 | 0 | 37 |

Require a destination for a return. Reject damage exceeding stock and prevent a second write-off when the close request is retried. Carry retained goods into the next opening count.

**Cash example** — With zero opening float, collect ₹900 cash and ₹300 by bank from sales, receive ₹200 cash against an old invoice, refund ₹100 in cash and pay ₹50 cash for fuel. Expected physical cash is ₹900 + ₹200 − ₹100 − ₹50 = **₹950**. Show the ₹300 bank receipt separately. The ₹200 reduces receivables without adding sales revenue.

If the salesperson hands over ₹930, show a ₹20 shortage. Require a reason and supervisor decision. Preserve the original receipt amounts and record the counted cash, variance, approver and receiving cashier.

## Release checks

| Scenario | Expected result |
|---|---|
| Duplicate close after a lost response | Return the recorded result without repeating transfers, damage or cash acceptance. |
| A second operator posts a receipt during review | Refresh changed totals and require another confirmation. |
| A write fails midway through close | Roll back the close and related movements. Leave the trip available for retry. |
| Closed trip needs correction | Preserve the original settlement. Link an authorized correction and explain its effect. |
| Remote counter reconnects with pending sales | Reconcile accepted documents and allocated quantities before final close. |

## 4. Extend to field devices

Add assigned visits, follow-ups, orders and receipt links after the local workflow reconciles. Use the [multi-device plan](VYAPAR_MULTI_DEVICE_SYNC_GAP_PLAN.md) for offline stock limits, role changes and replay. Defer location collection until the business defines its purpose, visibility, working hours and retention. The initial workflow should work without GPS.
