# Inventory and stock ledger

How StorePro tracks stock on hand, movements, adjustments, physical counts and low-stock alerts
(PRD FR-050 to FR-055; module M14).

## 1. Ledger model (M14-01, M14-02, M14-08)

Stock is never edited in place. Every stock change comes from an immutable document line and is
projected through two SQL views (`docs/data-model.md` §3.3):

| View                    | What it is                                                                                    |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| `v_inventory_movements` | Every stock movement (`sale`, `sale_void`, `sale_return`, `goods_receipt`, `adjustment`)      |
| `v_stock_on_hand`       | Current stock (`sum(quantity_delta_milli)`) for every pack size with `p.tracks_inventory = 1` |

Because `v_stock_on_hand` is derived directly from `v_inventory_movements`, the stock balance
cannot drift from the ledger. `InventoryService.verifyLedgerConsistency()` and `checkIntegrity()`
(`stock_on_hand_mismatch`) verify this invariant at startup recovery and maintenance checks.

## 2. Negative-stock policy (M14-03)

- By default, `businesses.allow_negative_stock` is `0` (**No**): any outflow (a sale or a downward
  stock adjustment) that would leave a tracked item below zero is refused with `CONFLICT`, naming
  the item, how much is on hand and how much was needed.
- Duplicate lines for the same pack size in one transaction are summed before checking stock.
- Administrators can allow selling and adjusting below zero under **Manage → Settings → Stock**.
- Products with `tracks_inventory = 0` (such as carry bags or services) are never blocked.

## 3. Stock adjustments (M14-04)

`InventoryService.adjust()` (`inventory:adjust`) records manual stock changes inside a transaction:

- Requires `stock.adjust` (administrators, managers, inventory operators).
- Allocates the next document number from `document_sequences` (`ADJ000001`, `ADJ000002`, …).
- Requires a seeded reason (`opening_stock`, `count_correction`, `damage`, `expiry`, `theft_loss`,
  `other`) and optional notes.
- Checks that every item tracks stock, is not archived, obeys its unit's fraction rule, and obeys
  the store's negative-stock policy.
- Writes `stock_adjustments` and `stock_adjustment_items` (both append-only via database triggers)
  and records `stock.adjusted` in the audit log with the before/after quantities.

## 4. Physical stock counts (M14-06)

`InventoryService.reconcile()` (`inventory:reconcile`) reconciles physical shelf counts against
recorded stock:

1. In **Stock → Inventory → Count stock**, the user enters the physical quantity on the shelf for
   any items they counted (leaving uncounted items blank).
2. StorePro shows the live variance (`counted − recorded`) per item.
3. On **Approve count**, `InventoryService.reconcile()` recomputes each item's variance inside a
   database transaction, writes a `count_correction` stock adjustment for items with a non-zero
   variance, and records `stock.counted` in the audit log with recorded, counted and delta
   quantities. If every counted item already matches recorded stock, no adjustment row is created.

- The sheet loads every active tracked item before it opens (`loadAllStock`), or shows an error: it never opens with part of them. It shows 100 at
  a time, keeps typed counts across pages and searches, and saves at most 5,000 items in one count. 11,000 items load in about 3 seconds.
- The audit entry of a count or an adjustment lists the first 15 items and how many more there are (`summariseLines`). Every line is in
  `stock_adjustment_items`.

## 5. Low-stock alerts and movement history (M14-05, M14-07)

- Each pack size has an optional `reorder_level_milli`. An active tracked item is flagged as **Out
  of stock** when `on_hand_milli <= 0` and **Low stock** when `on_hand_milli <= reorder_level_milli`.
- **Stock → Inventory** shows a summary banner when any items are low or out of stock and filters by
  search (`variant_search` FTS5), category, and stock level (`all`, `low`, `out`).
- **On a bill**, a line shows "Low: N left" when the sale would leave the item at or below its low-stock level
  (`stockAfterBill` in `src/renderer/src/sales/cart.ts`). It only informs. Goods that already left on a delivery challan are not
  counted again. When the quantity is more than the stock, the "Stock" badge turns to a warning instead.
- **Reports → Stock detail** gives opening, in, out and closing stock for any period (`docs/reports.md` §2).
- An item's **location** (Rack A3) shows after its SKU here and on the count sheet. **Sort by: Location** on the count sheet puts A2 before A10
  and items without a location last.
- Clicking any row or **Movements** opens the item's movement history (`inventory:movements`),
  newest first, with the running balance (`SUM(...) OVER (...)`) after each movement, the source
  document number (`INV…`, `CN…`, `GRN…`, `ADJ…`), the reason or note, and who recorded it.

## Linked pack sizes (inventory Phase 3)

A larger pack size can be linked to a smaller one of the same product (`pack_links`: 1 Box = 12 pcs). The smaller pack holds the stock for both.

- **Lines keep their own rate.** Every line that moves stock saves `stock_variant_id` and `pack_factor_milli` when it is written; a goods receipt
  saves them when it is posted. `v_inventory_movements` counts such a line on the smaller pack. A changed or removed link never changes past stock.
  The columns are not read through `coalesce()`: that stops SQLite from using the indexes.
- **A linked pack has no stock of its own.** `v_stock_on_hand` leaves it out, and the startup check `linked_pack_has_own_stock` reports any. When a
  line from before the link comes back (a void, a return, a changed or cancelled challan, a purchase return), `PackLinkService.settle` moves it to the
  smaller pack in the same transaction, with a stock adjustment.
- **Reading stock.** Use `src/main/catalog/packStock.ts`. `onHandMilli` is the number of whole packs that can be made; `packStock` has the stock of the
  smaller pack. Open orders (`v_reserved_stock`) follow the link as it is now.
- **Stock check.** `InventoryService.assertOutflowAllowed` adds up boxes and pieces of one bill. Adjusting or counting the larger pack is refused.
- **Rules:** one level only; no items with serial numbers; the larger pack is sold in whole numbers; the smaller pack cannot be archived alone.
- **Costs** follow each other (`PackLinkService.syncCosts`), except those given in the same action.
