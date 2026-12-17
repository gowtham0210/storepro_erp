# Online Store & E-commerce gap analysis

[Research](vyapar-online-store.md) · [StorePro baseline](VYAPAR_RESEARCH_PROGRESS.md) · [Plan](planning/VYAPAR_ONLINE_STORE_GAP_PLAN.md)

StorePro already has local sale orders, partial invoicing and stock commitments in `src/main/documents/documentConversion.test.ts`. Its checkout retry tests protect one local sale. The [sync study](vyapar-multi-device-sync-gap.md) shows the limits of local keys across databases.

No dedicated online order inbox surfaced in the reviewed source. The key missing link is a durable mapping from store and external order ID to a local order, its invoices and the acknowledgement state. Repricing an accepted order using today's price list could change what the customer was promised.
