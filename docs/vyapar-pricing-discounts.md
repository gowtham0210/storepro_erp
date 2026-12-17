# Advanced Pricing & Discount Management

[Progress and evidence](VYAPAR_RESEARCH_PROGRESS.md) · [StorePro comparison](vyapar-pricing-discounts-gap.md) · [Delivery plan](planning/VYAPAR_PRICING_DISCOUNTS_GAP_PLAN.md)

**Price selection and discount reporting answer different questions.** The [item form study](vyapar-inventory.md) found separate sale and wholesale prices, a minimum wholesale quantity and tax inclusion settings. Item discounts support amounts and percentages. When enabled, the MRP controls have distinct sale and wholesale percentage fields.

The `ItemwiseDiscountReportContainer` grid binds before-discount sale value, discount amount, quantity and after-discount value. It exposes average discount percentage, party filtering and a transaction-level detail query. The total row reads aggregate values.

**Open question** — The display alone does not show whether the average weights high-value transactions more heavily or whether wholesale price reductions count as discounts. Verify with unequal bills.
