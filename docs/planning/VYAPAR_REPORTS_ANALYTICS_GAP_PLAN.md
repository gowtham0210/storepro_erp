# Reports & Analytics delivery plan

17 December 2026 · Proposed changes to StorePro 1.3.0

[Vyapar evidence](../vyapar-reports-analytics.md) · [StorePro comparison and fixture](../vyapar-reports-analytics-gap.md)

## 1. Make profit explainable · P0

Use the comparison fixture in repository, service, UI and CSV tests. Keep the original bill result distinct from activity in a chosen period. Explain the treatment of tax, refunds, missing cost and expenses next to the figures.

- Expose costed revenue, missing-cost sale and return amounts separately, and the count of affected lines. Equal uncosted sales and returns can otherwise cancel and hide missing data.
- Calculate margin from aggregate profit and costed revenue. Display an unavailable value when costed revenue is zero or negative. Preserve the distinction between zero recorded cost and unknown cost.
- Reconcile the same range and timezone across totals, charts and CSV. Verify `report.profit` on screen and export.

**Acceptance** — The fixture shows ₹50 overall revenue, ₹100 costed revenue, −₹50 uncosted returns, ₹40 gross profit and 40% margin. Write-off changes gross profit to −₹20. A return-only period has no percentage margin. A later return changes the activity for its own date and leaves the original invoice amount intact.

## 2. Preserve category history · P0

Capture the category ID and display label on new sale lines. Attribute linked returns to the original sale category. Capture the category at intake for unlinked returns. Distinguish a known uncategorized item from an unknown historical category. Use reliable historical evidence for backfill and expose unresolved legacy rows as such. Keep an optional current-category view separately labelled.

**Acceptance** — Move Tea from Grocery to Drinks and rename the product. A previous saved period still groups the original sale under Grocery. A subsequent sale falls under Drinks. A later linked return follows the original sale. Report totals reconcile before and after migration, including legacy rows. Verify backup restoration before deployment.

## 3. Add customer profitability · P1

Extend the existing profit lines with stable customer IDs for sales and linked returns. For unlinked returns use the recorded customer when present. Separate anonymous walk-ins from unattributed returns. Group the same period lines by customer, then drill down to bills and adjustments. Do not calculate period profit by summing original invoice lookups.

Require both profit and customer access for identified results and exports. Omit phone numbers by default. Keep the general profit report available under its existing permission. Include revenue, costed revenue, cost, gross profit, margin and missing-cost indicators.

**Acceptance** — Two customers with identical names remain separate. One has two bills and a later return. The other has an uncosted sale. Add a walk-in and an unlinked return. All groups together reproduce report totals, including uncosted amounts. Filtering one customer restricts both screen and CSV. Verify denied access through direct IPC.

## 4. Explain the business result · P1

Show a reconciliation from costed gross profit to recorded expenses and the current net result. Link each amount to its source. Keep additional income, financing and inventory valuation changes outside the calculation until their sources and accounting treatment are defined in the [accounting plan](VYAPAR_ACCOUNTING_GAP_PLAN.md).

**Acceptance** — With ₹40 gross profit and ₹15 active expenses the result is ₹25. Archived expenses contribute zero. The period and expense drill-down agree. Report an incomplete basis whenever material inputs are unavailable.

## Further research

Prioritize sales trends by day and payment method, then stock turnover and slow-moving inventory. For each metric establish the source, date basis, exclusions, denominator and export behavior before adding a dashboard tile.
