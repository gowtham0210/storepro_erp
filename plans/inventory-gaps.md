# Inventory gaps: implementation plan

Status: **Phase 1 built 2026-12-16** on branch `feat/inventory-phase-1`. **Phase 2 built 2026-12-16** on `feat/inventory-phase-2` (`plans/inventory-phase-2.md`). **Phase 3 built 2026-12-16** on `feat/inventory-phase-3` (`plans/inventory-phase-3.md`). Phases 4 and 5 are not approved yet.
Source: `docs/vyapar-inventory-gap.md`, checked against the code on `main` at `34ece48` (2026-12-16).

Claude plans and reviews. agy writes the code. Phase 1 is ready to build. Phases 2 to 5 are outlines: each gets its own
detailed plan file, and its own approval, before work starts.

## 1. What is really still missing

The gap document is older than some of the code. These items are listed there as missing or partial, but exist today:

| Listed gap                                | What the code has                                                  |
| ----------------------------------------- | ------------------------------------------------------------------ |
| Reserved stock (#12)                      | `v_reserved_stock` (migration 0030), shown on the Inventory screen |
| Profit by item and by category (#6, part) | Profit report: `byProduct`, `byCategory`, `byBill`                 |
| Discount by item                          | Discounts report                                                   |
| Order item report                         | Orders and challans report                                         |
| Excel and PDF export                      | Every report                                                       |

What remains, and where it goes:

| Gap                                                                                     | Phase       |
| --------------------------------------------------------------------------------------- | ----------- |
| Stock detail (opening, in, out, closing) and stock on a past date (#3)                  | 1           |
| Stock totals by category                                                                | 1           |
| Items by customer, items by supplier (#6, rest)                                         | 1           |
| Low-stock warning on the bill (#9)                                                      | 1           |
| Item location and custom fields (#7)                                                    | 2           |
| Bulk item update (#5)                                                                   | 2           |
| Label sizes, label fields, labels from a goods receipt (#8)                             | 2           |
| Unit conversion: buy in boxes, sell in pieces (#2)                                      | 3           |
| Batch and expiry (#1)                                                                   | 4           |
| Stock valuation (#4)                                                                    | 5           |
| Several godowns, manufacturing, job work, item pictures, online item library (#10, #11) | Not planned |

## 2. Phase order

| Phase | Content                                 | Database change              | Size | Needs a decision |
| ----- | --------------------------------------- | ---------------------------- | ---- | ---------------- |
| 1     | Stock reports and the low-stock warning | None                         | S    | No               |
| 2     | Item details, bulk update, labels       | Yes                          | M    | No               |
| 3     | Unit conversion                         | Yes                          | M    | D1               |
| 4     | Batch and expiry                        | Yes, includes the stock view | L    | D2, D3           |
| 5     | Weighted-average valuation              | Yes                          | M    | D4               |

Phase 1 goes first because it changes no stored data and needs no decisions. It also shows how well the agy workflow does on
low-risk work before batches touch sales, returns and purchases. Phase 4 can move ahead of 2 and 3 if a pharmacy or grocery
customer is waiting for it.

## 3. Phase 1 tasks

Branch: `feat/inventory-phase-1`, from `main`. One commit per finished task.

### Rules sent to agy with every task

- Edit only the files listed for the task. Run no shell commands. Do not commit.
- Copy the pattern of the Discounts report (commit `d8ee9fa`): the same layers, naming and comment style.
- Money is whole minor units (paise). Quantities are thousandths (`QUANTITY_SCALE` = 1000). No floating-point arithmetic on either.
- Stock comes only from `v_inventory_movements` and `v_stock_on_hand`. Never store a stock figure.
- Change no migration file, and add no dependency.
- Days are the store's own days: use `businessDayRange`.
- Screen text is short, plain English. Every figure on a report has a definition in `src/shared/reports.ts`.
- Do not weaken, skip or delete an existing test.

### Task 1.1: Stock detail report, main process

Goal: for each tracked item in a period, show opening stock, stock in, stock out and closing stock. Choosing a past **To** date
also answers "what was my stock on that day".

Files:

- `src/shared/ipc/contract.ts`, `src/shared/schemas/reports.ts`, `src/shared/reports.ts`, `src/shared/reportCsv.ts`
- `src/main/reports/reportRepository.ts`, `src/main/reports/reportService.ts`
- `src/main/ipc/handlers/reports.ts`, `src/main/ipc/accessControl.test.ts`
- New: `src/main/reports/stockDetail.test.ts`
- `src/main/servicePerformance.perf.test.ts`: one new case

Steps:

1. Add channel `reports:stock-detail` (`report.view`) with `from`, `to`, `search?`, `categoryId?`, `movedOnly?`, `offset?`, `limit?`.
2. Per item: opening = sum of movements before `from`; in = sum of positive movements in the period; out = sum of negative
   movements in the period, shown as a positive number; closing = opening + in − out.
3. A cancelled sale or challan counts as stock in on the day it was cancelled, as it does on the Stock movements report.
4. Include archived items only when one of their figures is not zero. `movedOnly` keeps items with any in or out.
5. Closing value = closing × today's cost price, rounded like `STOCK_VALUE`; empty when closing is zero or less, or there is no
   cost. Its definition must say it uses today's cost price, not the cost on that date.
6. Totals cover the whole filter, not just the page: item count, closing value, items without a cost. Do not add quantities
   across items, because units differ.
7. Add the `stock-detail` export (CSV, Excel and PDF come from the same table), refused above `MAX_EXPORT_ROWS`.

Done when the new tests prove:

- Opening +10 the day before; in the period received 5, sold 3, that sale voided, sold 4, damaged 1; then +2 the day after.
  Result: opening 10, in 8, out 8, closing 10. With cost 40.00 the closing value is 400.00.
- For a period ending today, closing equals `v_stock_on_hand` for every item.
- Closing of one period equals opening of the next.
- A movement at store midnight falls in the day that starts then.
- Search, category, `movedOnly`, paging and archived items work as described; a user without `report.view` is refused.
- The export has the same rows and figures as the report.
- One month over the 10,000-product test store takes under 3 seconds, the same limit as the stock report.

### Task 1.2: Stock detail screen

Files: new `src/renderer/src/reports/StockDetailTab.tsx`, new `src/renderer/src/reports/stockDetailTab.test.tsx`,
`src/renderer/src/pages/ReportsPage.tsx`.

Steps: add a **Stock detail** tab after **Stock**, using the page's period. Columns: Item, Opening, In, Out, Closing, Closing
value. Add search, category, "Only items that moved", paging and the export button.

Done when tests show the figures with units, filters go back to page 1, an empty result has a message, and a backwards period
asks for nothing.

### Task 1.3: Stock totals by category

Files: `src/shared/ipc/contract.ts`, `src/shared/reportCsv.ts`, `src/main/reports/reportRepository.ts`,
`src/main/reports/reportService.ts`, `src/main/reports/reportService.test.ts`, `src/renderer/src/reports/StockTab.tsx`,
`src/renderer/src/reports/reports.test.tsx`.

Steps: add `byCategory` to the stock report, following the same filters: category ("No category" when empty), items, low or out
of stock, value at cost, items without a cost. Show it as a table on the Stock tab and as a second table in the export.

Done when the category rows add up exactly to the report's totals, with and without filters.

### Task 1.4: Items by customer and by supplier, main process

Files: the same shared, report, handler and access-test files as 1.1. New: `src/main/reports/partyItems.test.ts`.

Steps:

1. Add channel `reports:party-items` (`report.view`) with `side` (`sales` or `purchases`), `from`, `to`, `partySearch?`,
   `itemSearch?`, `offset?`, `limit?`.
2. Sales side: one row per customer and item, with quantity sold less returned and amount billed less refunded. Returns count on
   the day of the return and include returns without an invoice. Voided bills are left out. No customer shows as
   "Walk-in customers". Use the same amounts as `salesBreakdown` and `refundsBreakdown` by category.
3. Purchases side: one row per supplier and item from posted receipts, with quantity and amount. Use `RECEIPT_LINE_TOTAL`.
   Drafts are left out. Goods sent back are not taken off, the same as the Purchases report.
4. Sort by amount, largest first. Add the `party-items` export.

Done when tests prove:

- Sales rows add up to the category breakdown: billed less refunds.
- Purchase rows add up to the Purchases report total.
- A voided bill, a return on an invoice, a return without an invoice and a walk-in bill are each handled as described.

### Task 1.5: Items by customer and by supplier, screen

Files: new `src/renderer/src/reports/PartyItemsTab.tsx`, new `src/renderer/src/reports/partyItemsTab.test.tsx`,
`src/renderer/src/pages/ReportsPage.tsx`.

Steps: add an **Items by party** tab with a Customers / Suppliers switch, a name search
(the existing dropdown lists stop at 200 names), item search, paging and export.

Done when tests show that the switch changes the request and column names and clears the name search, and that paging works.

### Task 1.6: Low-stock warning on the bill

Today the bill marks a line only when the quantity is more than the stock. This adds a warning when the bill would leave the item
at or below its low-stock level.

Files: `src/shared/ipc/contract.ts` (`ItemLookup`), `src/main/catalog/productRepository.ts`, `src/main/catalog/productService.test.ts`,
`src/main/sales/salesRepository.ts`, `src/main/sales/salesService.test.ts`, `src/renderer/src/sales/cart.ts`,
`src/renderer/src/pages/BillingPage.tsx`, new `src/renderer/src/sales/lowStock.test.tsx`.

Steps:

1. Add optional `reorderLevelMilli` to `ItemLookup`, filled by item search, barcode lookup and held bills.
2. Add a pure function in `cart.ts` that returns what would be left after the bill, and whether that is at or below the level. The
   cart has one line per item. Goods already out on a delivery challan are not taken off again.
3. Show a "Low: 3 left" badge on the line. The existing "more than in stock" warning wins over it.
4. It only informs. It must not stop the sale, open a dialog or move the keyboard focus.

Done when tests cover: exactly at the level (warns), one above (does not), a line made from a delivery challan, no level set, an item that
does not track stock, and a held bill that is opened again.

### Task 1.7: Documents (Claude)

Update `docs/reports.md`, `docs/inventory.md`, `CHANGELOG.md`, and correct the out-of-date rows in
`docs/vyapar-inventory-gap.md`.

## 4. How each task is run and checked

Delegate, from the repository root:

```
agy -p "<task + files + acceptance + rules>" --mode accept-edits --output-format json --print-timeout 300s
```

`accept-edits` lets agy change files but refuses its shell commands, so Claude runs every check:

1. Read `denied_actions` and the status in agy's JSON answer.
2. Run `git status` and `git diff`. Undo anything outside the task's file list.
3. Run the task's own tests: `npx vitest run <test files>`.
4. Run `npm run typecheck`, `npx eslint .`, and `npx prettier --check <changed files>`.
5. Run the full `npm test` before each commit. Starting point: 2,601 tests in 267 files, all passing in about 80 seconds.
6. If something fails, send agy the error, at most twice. After that, stop and tell the owner.

Tasks 1.1 and 1.4 may not fit in 300 seconds. If one times out, split it into (a) shared types and query and (b) service,
export and tests.

End of phase: run `npm run test:perf` and `npm run test:e2e`, try the new screens in the running app, and review with openqodex
before any push. Pushing waits for the owner's approval.

## 5. Phases 2 to 5 in outline

**Phase 2: item details, bulk update, labels**

1. Location per pack size: item form, stock list, count sheet, CSV import.
2. Up to 6 custom fields: names set once in Settings, values on the product, searchable, in the CSV import.
3. Bulk update: a grid for selling price, MRP, cost, low-stock level and category. All rows are saved or none, with one audit
   entry listing old and new values. Stock is not editable here; that stays with adjustments and counts.
4. Archive many items at once, with a "not sold in the last 90 days" filter.
5. Labels: several sizes, a choice of fields, and printing from a posted goods receipt with one label per unit received.

**Phase 3: unit conversion**

1. A purchase unit per pack size, such as 1 box = 12 pcs. The rate is copied onto each document line, so later changes do not
   alter old documents.
2. Purchase orders and receipts accept boxes. Stock and cost are always kept in the base unit.
3. Selling by the box on the bill, with its own price.

**Phase 4: batch and expiry**

1. Switch on per product. Batch number, expiry, manufacture date and batch MRP.
2. Batches on every stock movement: receipts, sales, returns, adjustments, counts and challans. Batch stock is calculated from the
   movements, and a startup check confirms that batches add up to the item's stock.
3. On the bill: pick the batch that expires first, and let the cashier change it.
4. Expiring-soon view and a batch report. Batch and expiry on the invoice and the label.
5. A step for existing stock: put what is on hand into batches when tracking is switched on.

**Phase 5: weighted-average valuation**

1. Average cost per item, calculated from receipts and adjustments, and copied onto each sale line.
2. The stock and profit reports use it. Past sales keep the cost recorded when they were made.

## 6. Decisions needed before later phases

None of these hold up Phase 1.

| #   | Question                                                            | Recommendation                                                                       |
| --- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| D1  | Should unit conversion replace pack sizes or be added to them?      | Add it. Pack sizes stay for packs with their own barcode and price.                  |
| D2  | Are batches part of the Pharmacy module or available to all stores? | All stores, switched on per product. Grocery needs expiry too.                       |
| D3  | Should selling an expired batch be warned about or blocked?         | Block it, with one-time manager approval. Warn when expiry is near.                  |
| D4  | FIFO or weighted average?                                           | Weighted average: simpler to explain and check. Confirm with the store's accountant. |
| D5  | Are several godowns and manufacturing in scope?                     | No. Keep godowns with the multi-store work (M28).                                    |

## 7. Risks

- **Report speed.** Opening stock adds up the whole history. Task 1.1 must use one grouped query, not one per item, and the
  end-of-phase speed test must include it.
- **Shared files.** Tasks 1.1 to 1.5 change the same report files, so they run one after another, never at the same time.
- **Tests written by agy.** The expected figures are set in this plan, and Claude checks that the tests use them.
