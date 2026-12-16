# Inventory Phase 3: buy in boxes, sell in pieces

Status: **approved 2026-12-16** (P3-1: add linking; P3-2: turn existing boxes into pieces). Part A built 2026-12-16. Part B not started.
Parent plan: `plans/inventory-gaps.md`. Closes the unit conversion gap.

Claude plans and reviews. agy writes the code, one task at a time.

## 1. The problem

Today a box and a piece are two pack sizes with separate stock. Buying 5 boxes does not add pieces, so the shop must adjust stock by
hand before it can sell loose pieces.

## 2. How it will work

A pack size can be **linked** to another pack size of the same product: "1 Box = 12 pcs". The box keeps its own barcode, SKU, price and
MRP. Only its stock is shared, and it is always kept in the smaller pack size.

Example: 5 boxes of 12 are received, so stock is 60 pcs. A sale of 1 box and 3 pcs leaves 45 pcs, shown as "45 pcs (3 Box + 9 pcs)".

Rules:

1. Both belong to the same product, and the product tracks stock. Items with serial numbers cannot be linked.
2. One level only. A carton and a box are each linked straight to the piece.
3. The larger pack is sold in whole numbers. The rate may have decimals only when the smaller one is sold in fractions
   (1 Sack = 50 kg, 1 Packet = 0.25 kg). Stock is then always an exact number.
4. **Linking moves the stock the box already has.** 5 boxes become 60 pcs through one stock adjustment, which is in the history.
5. **The rate is saved on every line.** Changing 12 to 10 affects new bills and purchases only. Cancelling a bill gives back exactly
   what that bill took.
6. Removing a link leaves the stock in pieces. The box starts again at zero.
7. The smaller pack cannot be archived while a pack is linked to it.
8. If the shop does not allow negative stock, a box is sold only when there are enough pieces. One bill with boxes and pieces is
   checked as a total.
9. The low-stock level is set on the smaller pack only. Linked boxes are not in the stock list, the count sheet or the low-stock
   count, because their stock is already in the pieces.
10. **Cost.** Receiving a box at ₹1,200 with "update cost" sets the box to ₹1,200 and the piece to ₹100. Receiving or editing the
    piece cost updates the linked boxes. A cost that does not divide evenly is rounded to one paisa per piece.

Not in this phase: linking through CSV import, links between different products (combos), and average cost (Phase 5). Sales reports
still show boxes and pieces as separate rows, because their prices differ.

## 3. Database change: `0038_pack_links`

- New table `pack_links`: pack size, smaller pack size, rate. One row for each linked pack.
- Two empty columns, `stock_variant_id` and `pack_factor_milli`, on the five line tables that move stock: `sale_items`,
  `goods_receipt_items`, `stock_adjustment_items`, `sales_document_items`, `no_invoice_return_items`. Each gets a small index that
  covers linked lines only. Sale returns and purchase returns read them from the original line.
- `v_inventory_movements` is split: normal lines work as today, linked lines count on the smaller pack. `v_reserved_stock` uses the
  link as it is now, because an open order has not moved stock yet.
- `v_stock_on_hand` leaves linked packs out.
- A new startup check: a linked pack must have no stock of its own.

Nothing changes for existing items until the owner links one. After the update, older StorePro versions cannot open the database.

**Already tried** on a test shop with 10,000 products and 214,655 stock movements. Results matched a separate calculation each time.

| Reading                            | Today   | 50 links | 1,500 links |
| ---------------------------------- | ------- | -------- | ----------- |
| Stock of one item                  | 0.07 ms | 0.10 ms  | 0.10 ms     |
| Stock of an item with a linked box | –       | 0.58 ms  | 0.29 ms     |
| Stock of the whole shop            | 289 ms  | 293 ms   | 301 ms      |

I rejected two other designs. Deciding by date would hide stock when the computer's clock is wrong. One calculated column was
too slow.

## 4. Tasks

Branch: `feat/inventory-phase-3`, from `feat/inventory-phase-2`. One commit per task. The work stops after Part A for the owner to try.

**Part A: linking, stock and billing**

| #   | Task                                                                                  | Main files                                                                                                                                                                                                        | Done when                                                                                                                                                                                                             |
| --- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.1 | Migration, views, startup check                                                       | `db/migrations/0038_pack_links.sql`, `index.ts`, `db/integrity.ts`                                                                                                                                                | Upgrade test: stock of every item is identical before and after. Each of the ten movement types is tested with a linked line.                                                                                         |
| 3.2 | Link, change rate, remove link                                                        | new `catalog/packLinkRepository.ts`, `packLinkService.ts`; contract, schemas, handlers                                                                                                                            | Rules 1 to 7 tested. Needs `product.manage`, and also `stock.adjust` when stock moves. Audit entry for each.                                                                                                          |
| 3.3 | Save the rate on lines; stock check for a whole bill; move stock left on a linked box | `salesRepository.ts`, `purchaseRepository.ts`, `purchaseService.ts`, `inventoryRepository.ts`, `inventoryService.ts`, `salesDocumentRepository.ts`, `noInvoiceReturnRepository.ts`, `supplierReturnRepository.ts` | Rules 5 and 8 tested. A box sold **before** linking and returned **after** it adds 12 pcs. The same for cancelled bills, cancelled challans and purchase returns. Rate on a draft receipt is taken when it is posted. |
| 3.4 | Costs                                                                                 | `purchaseService.ts`, `productService.ts`, `productImportService.ts`                                                                                                                                              | Rule 10 tested for receipt, product form, bulk update and import.                                                                                                                                                     |
| 3.5 | "Contains" on the product form                                                        | `catalog/ProductDialog.tsx`, `productForm.ts`                                                                                                                                                                     | Choose the smaller pack and the rate. The window says what will happen to existing stock before saving.                                                                                                               |
| 3.6 | Billing and documents                                                                 | `productRepository.ts`, billing and document screens                                                                                                                                                              | A box shows how many can be sold ("3 Box + 9 pcs"). The "Low" badge uses the piece. The error says "1 Box needs 12 pcs, only 10 pcs left".                                                                            |

**Part B: purchases, stock screens and reports**

| #    | Task                                     | Main files                                                                   | Done when                                                                                                                      |
| ---- | ---------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 3.7  | Purchases                                | `purchasing/LineEditor.tsx`, `ReceiptDialogs.tsx`, `SupplierReturnForms.tsx` | A box line shows "= 60 pcs". The purchase return limit counts the boxes in stock.                                              |
| 3.8  | Stock list, count sheet, adjust, history | `inventoryRepository.ts`, `InventoryDialogs.tsx`, stock page                 | Stock also shown as boxes + pieces. The history names the pack: "1 Box sold, −12 pcs".                                         |
| 3.9  | Reports and "Not sold in 90 days"        | `reportRepository.ts`, `productRepository.ts`                                | A piece sold only by the box counts as sold. Stock value is not counted twice. Stock detail is right for dates before linking. |
| 3.10 | Documents and final checks               | `CHANGELOG.md`, `docs/`                                                      | See section 5.                                                                                                                 |

Tasks 3.1 and 3.3 carry the most risk, because every bill uses them. I will review their SQL line by line.

## 5. Checks

After each task: `npm run typecheck`, `npm run lint`, `npm test`.
After each part: `npm run test:perf`, `npm run test:e2e`, and the real app with a sample shop. Part A also upgrades a **copy** of the
owner's database and compares every item's stock. The original is never opened by a test.

A new end-to-end test: link a box, receive 5 boxes, sell 1 box and 3 pieces, cancel the bill, and check the stock at each step.

## 6. Decisions

| #    | Question                                                         | My recommendation                                                   |
| ---- | ---------------------------------------------------------------- | ------------------------------------------------------------------- |
| P3-1 | Should linking be added beside pack sizes, or replace them? (D1) | **Add it.** Packs that are not linked work as today.                |
| P3-2 | What happens to boxes already in stock when a link is made?      | **Turn them into pieces automatically**, after showing the numbers. |
