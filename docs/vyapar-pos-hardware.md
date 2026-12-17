# POS Hardware & EDC Integration

[Progress and evidence](VYAPAR_RESEARCH_PROGRESS.md) · [StorePro comparison](vyapar-pos-hardware-gap.md) · [Delivery plan](planning/VYAPAR_POS_HARDWARE_GAP_PLAN.md)

**Terminal setup, payment confirmation and printing have distinct checks.** An EDC terminal is the card payment device at the counter.

| Step | Observed desktop behavior |
|---|---|
| Setup | `EDCPayments_EdcSetupDetails` uses vendor-specific device fields, checks display name conflicts, calls a verification helper and surfaces verification failure. It also references a PhonePe consent form. |
| Receipt | The thermal printer bundle filters for a successfully completed terminal payment. The bank detail section reads payment mode, transaction ID and card ending digits and checks for a transaction ID before rendering. |
| Reporting | `paymentTransactionHelper.shouldAddEdcColumnsToReport` queries whether EDC transactions exist and reads the result to decide whether to include columns. |

The [printing study](vyapar-invoice-printing.md) covers other layouts. This review did not connect a terminal, run a payment or establish the provider's timeout, cancellation or settlement rules.
