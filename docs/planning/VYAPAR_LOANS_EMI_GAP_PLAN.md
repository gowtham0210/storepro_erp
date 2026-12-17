# Loan & EMI Management delivery plan

[Research](../vyapar-loans-emi.md) · [Gap analysis](../vyapar-loans-emi-gap.md) · [Progress](../VYAPAR_RESEARCH_PROGRESS.md)

1. Capture opening principal, lender, currency and a reference to the agreed schedule. Import explicit instalments before introducing optional calculations.
2. Record drawdowns, repayments, fees and reversals as dated events. Require payment allocations to sum to the amount paid. Show scheduled versus actual payments.
3. Reconcile closing principal, cumulative interest, charges and payment totals against a supplied statement. Flag differences for review.

**Fixture** — Start at ₹20,000 and draw another ₹5,000. Enter a ₹3,200 payment with the supplied split of ₹3,000 principal and ₹200 interest. Expect ₹22,000 principal remaining. A separate ₹50 fee paid immediately leaves that principal unchanged in this fixture. Reverse the payment and verify ₹25,000 plus a traceable reversal.
