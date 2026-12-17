# Advanced Pricing & Discount Management gap analysis

[Research](vyapar-pricing-discounts.md) · [StorePro baseline](VYAPAR_RESEARCH_PROGRESS.md) · [Plan](planning/VYAPAR_PRICING_DISCOUNTS_GAP_PLAN.md)

**Preserve StorePro's price precedence.** In `src/main/pricing/priceRules.test.ts` the customer list wins over Standard even if Standard is cheaper. Within a list the highest eligible quantity tier wins, then the latest start date. An offer applies to the winning price. Held bills retain their quoted prices.

In `src/main/reports/reportService.ts`, discounts already group by customer and variant. The percentage is total discount divided by gross, rounded to basis points. Zero gross yields no rate. Review whether the operator can trace the winning tier and offer from a report row before adding more price rules.
