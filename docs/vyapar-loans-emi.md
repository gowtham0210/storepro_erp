# Loan & EMI Management

[Progress and evidence](VYAPAR_RESEARCH_PROGRESS.md) · [StorePro comparison](vyapar-loans-emi-gap.md) · [Delivery plan](planning/VYAPAR_LOANS_EMI_GAP_PLAN.md)

**A loan account supports several kinds of activity.** In `loan-accounts_index`, the account menu conditionally adds Make Payment after a numeric value check. Take More Loan and Charges on Loan open separate dialogs. The landing page advertises automatic EMI calculation, meaning an estimated periodic instalment.

The `LoanStatementReportHTMLGenerator` references principal and interest amounts, loan charges, ending balance and separate totals for principal and interest paid. This gives the operator more detail than a single payment amount.

**Unknowns** — The labels do not specify how interest accrues, whether charges alter principal, how early repayments change future instalments or how rounding is handled. Do not use a guessed formula to reproduce a lender statement.
