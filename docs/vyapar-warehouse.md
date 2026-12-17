# Multi-Godown & Warehouse Management

[Progress and evidence](VYAPAR_RESEARCH_PROGRESS.md) · [StorePro comparison](vyapar-warehouse-gap.md) · [Delivery plan](planning/VYAPAR_WAREHOUSE_GAP_PLAN.md)

**Availability depends on the selected source.** In `store-management_stock-transfer_index`, the item lookup reads the source store and subtracts reserved quantity from physical stock. Missing store detail yields zero in the observed lookup. The save flow checks `canAddStockTransfer` before the feature check.

1. Select the source, destination and date. Pick an item or scan its barcode.
2. Enter positive quantities. The [inventory study](vyapar-inventory.md) found a configurable warning when stock is insufficient. A confirmation may let the user proceed.
3. Review internal movement separately from customer sales. The earlier study found ordinary, opening and van-return transfer types. It also found older records without a location included in main-store quantities.

**Open question** — The item-level calculation cannot establish lot or serial ownership at each location. A test must follow the same serial through dispatch, receipt and reversal.
