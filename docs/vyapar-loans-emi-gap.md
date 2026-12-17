# Loan & EMI Management gap analysis

[Research](vyapar-loans-emi.md) · [StorePro baseline](VYAPAR_RESEARCH_PROGRESS.md) · [Plan](planning/VYAPAR_LOANS_EMI_GAP_PLAN.md)

StorePro's [customer credit](vyapar-customer-credit.md) and [supplier dues](vyapar-supplier-dues.md) workflows track trade balances. A loan needs its own borrowing history. A transfer to a lender may include principal, interest and charges with distinct effects on the balance.

The reviewed `src/main/credit`, `purchasing` and `expenses` paths provide receipt, reversal and payment patterns. No dedicated loan schedule or lender reconciliation surfaced. Reuse transaction controls and payment references while keeping lender accounts separate from supplier bills.
