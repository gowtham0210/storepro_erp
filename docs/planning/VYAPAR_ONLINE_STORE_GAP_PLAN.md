# Online Store & E-commerce delivery plan

[Research](../vyapar-online-store.md) · [Gap analysis](../vyapar-online-store-gap.md) · [Progress](../VYAPAR_RESEARCH_PROGRESS.md)

1. Pilot a read-only catalogue with explicitly published variants, online price, availability timestamp and delivery rules. Hide internal costs and unpublished goods.
2. Import orders into a review queue. Match the customer and variants, retain original amounts and flag price, tax, charge or quantity differences before acceptance.
3. Link one external order to one local order. Record invoice links and pending acknowledgements durably. Retry acknowledgement independently of checkout.

**Acceptance** — Receive the same order twice. Invoice two of three units and lose the response. A retry must find the existing invoice and one remaining unit. Cancel that remainder and release only its reservation. Route any paid amount requiring refund to a separate review.
