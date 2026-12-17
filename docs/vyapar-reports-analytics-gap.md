# Reports & Analytics gaps in StorePro 1.3.0

17 December 2026 · [Vyapar research](vyapar-reports-analytics.md) · [Delivery plan](planning/VYAPAR_REPORTS_ANALYTICS_GAP_PLAN.md)

**Preserve historical categories and explain missing costs before adding party profit.** StorePro already has daily, product, category and bill profit groups. A new party view can share those calculations if it carries customer identity and the same return rules.

## Comparison

| Question | StorePro at 8af3f20 | Implication |
|---|---|---|
| Which items earn the most? | Groups variants by ID, ordered by profit then revenue. Uses sale-time cost and taxable revenue. | Vyapar's item result includes stock changes. Describe the StorePro measure as realized gross profit on costed lines. |
| Which categories perform best? | Groups by the current product category. Category and daily charts exist. | Reclassification can change a past report. Preserve historical attribution or explicitly offer current-category analysis. |
| Which bills lost money? | By-bill period groups sort by ascending profit. A single bill lookup separately reads original sale items. | A return in a later period can change the period view while the original bill lookup stays unchanged. Label both scopes. |
| Which customers are profitable? | Profit lines carry bill and variant identifiers. No customer key or customer profit grouping found. | Add a customer dimension. Keep anonymous and unattributed activity visible. |
| What did the business earn? | Gross profit on costed lines less recorded expenses. Uncosted sales are separate. | Document excluded amounts. Vyapar's traced P&L has additional income, financing, loyalty and stock components. |
| What does margin mean? | Profit divided by costed revenue, rounded in basis points. Null for zero or negative denominator. | Show the denominator and cost coverage. A total margin must use aggregate amounts. |

## Reproduced with the 1.3.0 report query

Extracted `profitLines` from `8af3f20:src/main/reports/reportRepository.ts`, substituted its existing item expression and ran the SQL in memory with minimal SQLite tables in place of the underlying tables and views. Timestamps 1, 2 and 3 were inside [0, 4). Values below convert integer paise to rupees.

| Event | Revenue returned | Cost returned | Profit contribution under service rules |
|---|---:|---:|---:|
| S1, two units at ₹100 taxable each, cost ₹60 each | ₹200 | ₹120 | ₹80 |
| Linked return, ₹118 tax-inclusive credit with ₹18 tax, one unit restocked | −₹100 | −₹60 | −₹40 |
| Unlinked return, ₹50 credited | −₹50 | Unknown | Excluded |

The SQL returned **₹50 net revenue across all lines**. Applying the service formula gives ₹100 costed revenue, ₹60 cost, ₹40 gross profit and 40% margin. The −₹50 is visible as uncosted revenue. A manager reading only gross profit could miss that exposure. Exclusion follows the current missing-cost policy. Assigning zero cost would imply an unsupported value.

Two further runs changed one input at a time.

1. Changing the product category from Grocery to Drinks moved all three historical rows into Drinks. The profit total stayed constant. This comes from joining the current product in all three branches.
2. Changing the linked return from restock to write-off produced zero cost reversal instead of −₹60. Applying the service arithmetic changes gross profit from ₹40 to −₹20. The goods did not re-enter inventory.

These are SQL-level observations. Derived totals follow the reviewed TypeScript formulas. This probe did not execute the service, renderer, full migrations or exports. The [Day Book omission](vyapar-accounting-gap.md) is distinct. This profit query already includes returns without an invoice.

## Source map

Read paths at local `origin/main` commit `8af3f20`, also verified against GitHub main at the start of this pass.

- `src/main/reports/reportRepository.ts` lines 826–875 and 956–983 cover period lines and original sale profit.
- `src/main/reports/reportService.ts` lines 634–674 and 750–827 cover permissions, expenses, profitability and grouping. Unlinked returns share a dedicated bill group.
- `src/shared/reports.ts` near line 211 defines `marginBp`.
- `src/renderer/src/reports/ProfitTab.tsx` shows daily and category charts, group tables and a limited bill list with full CSV available.
- `src/renderer/src/pages/ReportsPage.tsx` lists the broader reports including Sales by, Top items, Discounts, Stock movements, Returns and Profit.
