# Multi-Godown & Warehouse Management gap analysis

[Research](vyapar-warehouse.md) · [StorePro baseline](VYAPAR_RESEARCH_PROGRESS.md) · [Plan](planning/VYAPAR_WAREHOUSE_GAP_PLAN.md)

StorePro's initial `v_stock_on_hand` groups by variant. The inventory service tests cover counts, adjustments, running balances and a pack location label. A rack label cannot hold separate quantities or reservations for two warehouses.

For example, A has 12 units including 4 reserved. B has 5. Moving 6 from A leaves A with 6 physical and 2 available, B with 11 and the company with 17. A customer challan would reduce company stock. See the [van comparison](vyapar-field-sales-van-sales-gap.md).

**Priority** — Establish the location ledger before adding vans. Define where existing orders reserve stock and which warehouse supplies an invoice.
