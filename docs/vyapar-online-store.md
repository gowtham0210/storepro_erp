# Online Store & E-commerce

[Progress and evidence](VYAPAR_RESEARCH_PROGRESS.md) · [StorePro comparison](vyapar-online-store-gap.md) · [Delivery plan](planning/VYAPAR_ONLINE_STORE_GAP_PLAN.md)

**The online order and its local sale have separate identities.** The `OnlineOrders_OnlineOrders` bundle contains an online order ID, vendor status, sale-converted flag and an acknowledgement helper. It also references saving a party, calculating order tax and reloading the list. These identifiers suggest a conversion handoff. Their presence cannot establish the order in which the server and local database commit.

The `OnlineStore_StoreSettings` component receives delivery charge controls, percentage and non-percentage values, tax settings and custom charges. The [inventory research](vyapar-inventory.md) identified a separate online price and description.

**Unknowns** — The reviewed UI does not settle when stock is reserved, whether every retry is deduplicated or how a cancelled paid order is refunded. Test these independently of catalogue publication.
