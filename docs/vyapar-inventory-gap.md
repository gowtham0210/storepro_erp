# Vyapar vs StorePro — inventory management gap

Vyapar side: `vyapar-inventory.md` (static string read, app not run). StorePro side: current code on
`main` (first compared at migrations 0001–0026, gap rows rechecked on 2026-12-16 at 0001–0035; `src/main/catalog`, `src/main/inventory`, `src/main/electronics`,
`src/main/reports`) and docs `catalogue.md`, `inventory.md`, `electronics.md`, `purchasing.md`,
`reports.md`, `printing-and-hardware.md`.

Updated 2026-12-16 after Phase 1 of `plans/inventory-gaps.md`, which holds the plan for the remaining gaps.

Status: **Have** = equivalent exists · **Partial** = some of it · **Gap** = missing · **Ahead** = StorePro
does more or stricter.

## 1. Headline

- **Core stock model: StorePro is stricter.** Stock is a ledger view (`v_stock_on_hand` from
  `v_inventory_movements`), never a stored column; adjustments are append-only with reasons and audit.
  Vyapar keeps a mutable `item_stock_quantity` updated on each save.
- **Negative stock: StorePro stricter.** Blocks sale _and_ downward adjustment by default; Vyapar
  allows by default and only optionally blocks sale.
- **Biggest gaps:** batch / expiry tracking, multiple godowns + stock transfer, manufacturing / BOM, FIFO or average valuation.
- **StorePro-only:** physical stock count with variance approval, pack-size variants with
  multiple barcodes, variable-weight scale barcodes, ledger integrity checks, serial lifecycle with
  quarantine and warranty.

## 2. Item master

| Area                  | Vyapar                                                                                                     | StorePro                                                                                                                               | Status                                                             |
| --------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Item / variant model  | One item row; product or service                                                                           | Product + pack sizes (`product_variants`); each variant own SKU, unit, prices, reorder level                                           | **Ahead** (variants)                                               |
| Services              | Item type SERVICE, service period/reminders                                                                | `tracks_inventory = 0` covers non-stock items; no service type or reminder                                                             | Partial                                                            |
| Required fields       | Name only                                                                                                  | Name, tax class, unit, selling price; SKU auto (`ITEM-00042`)                                                                          | Have                                                               |
| Uniqueness            | (name, type); item code                                                                                    | SKU unique (nocase); barcode unique                                                                                                    | Have                                                               |
| Item code / barcode   | Barcode = item code; auto `386`+random                                                                     | Separate `barcodes` table, many per variant, max 64 chars                                                                              | **Ahead**                                                          |
| HSN                   | ≤10 digits, lookup dialog                                                                                  | 4/6/8 digits, no lookup                                                                                                                | Partial (no lookup)                                                |
| Categories            | Many-to-many, "not in any category" bucket, per-role category access                                       | One category per product, archivable                                                                                                   | Partial                                                            |
| Units                 | 29 defaults; add unit; base + secondary unit with conversion rate                                          | 8 seeded units with fraction rule; add unit; a larger pack size linked to a smaller one with a rate (1 Box = 12 pcs), one shared stock | Have                                                               |
| Prices                | Sale, purchase, MRP, wholesale + min qty, discount on MRP, tax-inclusive toggle per price, party-wise rate | Selling, MRP (sell ≤ MRP), cost; price lists (`0015`), offers (`0017`), held prices                                                    | Partial (no per-item wholesale qty break; price lists cover tiers) |
| Tax                   | Item-wise rate, cess per unit, MRP-based tax                                                               | Tax class with GST + cess %                                                                                                            | Partial (no per-unit cess, no MRP-based tax)                       |
| Custom fields         | 6 slots (Colour, Material, Size, Brand…)                                                                   | Up to 6 of the shop's own, searchable, in the CSV import                                                                               | Have                                                               |
| Images                | Up to 5                                                                                                    | None (`catalogue.md` §6)                                                                                                               | Gap                                                                |
| Location / shelf      | Free-text location                                                                                         | Free text per pack size; count sheet sorted by it                                                                                      | Have                                                               |
| Min stock             | Min stock to maintain                                                                                      | `reorder_level_milli` per variant                                                                                                      | Have                                                               |
| Opening stock         | On item form (qty, at price, as-of date)                                                                   | Adjustment reason `opening_stock`; CSV import                                                                                          | Have (not on item form)                                            |
| Active / inactive     | Bulk mark inactive (with "sold last 90 days")                                                              | Archive / restore one or many; "not sold in 90 days" filter                                                                            | Have                                                               |
| Delete                | Blocked if used                                                                                            | Never deleted, archived                                                                                                                | Have                                                               |
| Excel import          | Items + batch sheet, aliases, error grids                                                                  | CSV import with mapping, preview, error report                                                                                         | Have (CSV only, no batch sheet)                                    |
| Bulk update           | Grid tabs Pricing / Stock / Info + Excel round-trip                                                        | Grid for prices, cost, low-stock level, location, category; all or nothing, audited                                                    | Have (no Excel round-trip)                                         |
| Item library          | Online catalogue import (Firestore)                                                                        | None                                                                                                                                   | Gap (needs online)                                                 |
| Barcode labels        | CODE128; header + 4 configurable lines; many sheet/label sizes; from purchase bill; batch/serial on label  | CODE128; four roll sizes and two A4 sheets; six fields on or off; from a goods receipt                                                 | Have (no batch or serial on the label)                             |
| Unit change after use | Blocked                                                                                                    | Blocked                                                                                                                                | Have                                                               |

## 3. Stock quantity and movements

| Area                         | Vyapar                                                                        | StorePro                                                                                                                     | Status                                  |
| ---------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Stock source                 | Mutable column, updated on save                                               | Derived ledger view; integrity check at startup                                                                              | **Ahead**                               |
| Movements                    | Sale, purchase, both returns, adjustments, manufacture, consumption, transfer | Sale, void, sale return (restock), no-invoice return, GRN, purchase return (+ void), adjustment                              | Have (no mfg/transfer)                  |
| Free qty                     | Moves stock                                                                   | No free-qty field                                                                                                            | Gap                                     |
| Adjustment                   | Add / reduce, date, qty, unit, at price, details, store, batch/serial         | Multi-line, seeded reason codes, notes, `ADJ` numbering, audit before/after                                                  | **Ahead** (reasons, audit); no at-price |
| Physical count               | None found                                                                    | Count stock → variance → approve → `count_correction`                                                                        | **Ahead**                               |
| Movement history             | Item detail txn grid                                                          | Per-item movements with running balance + doc no.                                                                            | Have                                    |
| Negative stock               | Default allowed; optional block on Sale only; Reduce adj unchecked            | Default blocked for sale + adjustment; admin can allow                                                                       | **Ahead**                               |
| Low-stock warning at billing | Dialog on Sale / SO / DC                                                      | Badge on the bill line when the sale leaves the item at or below its level; banner on Inventory screen                       | Have (bill only, no dialog)             |
| Reserved / available qty     | Open sale orders, delivery challans, job-work challans                        | Open sale orders reserve stock (`v_reserved_stock`), shown on Inventory; a challan takes stock out; held bills don't reserve | Have                                    |
| Valuation                    | FIFO-style vs recent purchases, tax in/out setting                            | On hand × current standard cost (`cost_price_minor`, optionally updated on GRN post)                                         | **Gap** (no FIFO / avg)                 |
| Cost history                 | —                                                                             | Purchases → Cost history per item                                                                                            | Ahead                                   |
| Multi-godown / store         | Optional stores, per-store stock, stock transfer form + report                | One store per DB; multi-store deferred (M28)                                                                                 | **Gap**                                 |
| Manufacturing / BOM          | BOM, extra costs, manufacture + consumption adjustments, report               | None                                                                                                                         | **Gap**                                 |
| Job work                     | Challan + job-work purchase                                                   | None                                                                                                                         | Gap (niche)                             |
| Quarantine stock             | —                                                                             | Faulty serial returns / write-off dispositions kept out of stock                                                             | Ahead                                   |

## 4. Batch, serial, expiry

| Area               | Vyapar                                                                | StorePro                                                                                                                                                                    | Status    |
| ------------------ | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| Batch tracking     | Batch no, model no, MRP, mfg, exp, size, count; renamable labels      | None (only `expiry` adjustment reason)                                                                                                                                      | **Gap**   |
| Batch pick on sale | Auto if one batch; else dialog, one line per batch                    | —                                                                                                                                                                           | Gap       |
| Expiry             | Warn-and-continue on save; dashboard Expiring Stocks (7d…3m, expired) | None                                                                                                                                                                        | **Gap**   |
| Batch MRP          | Per-batch MRP                                                         | MRP per variant only                                                                                                                                                        | Gap       |
| Serial tracking    | Per item; serial rows; unknown serial accepted on sale                | Electronics module: per product, IMEI ×2, append-only event history, statuses (IN_STOCK, SOLD, FAULTY, WRITTEN_OFF), parity check, warranty, lookup by serial/phone/invoice | **Ahead** |
| Serial duplicates  | Case-insensitive in dialog; DB per item while qty > 0                 | Unique by trigger; can't sell or return twice                                                                                                                               | Ahead     |

## 5. Reports

| Vyapar report                                                                     | StorePro                                                                                                                        | Status                                     |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Stock summary (stock, reserved, available, value; by category, store, as-of date) | Stock tab: on hand now, value at cost, low/out counts, no-cost flag; search, category, level filters. A past date: Stock detail | Have (reserved is on the Inventory screen) |
| Stock summary by category                                                         | Stock tab: totals by category                                                                                                   | Have                                       |
| Stock detail (opening, in, out, closing for period)                               | Stock detail tab                                                                                                                | Have                                       |
| Item detail                                                                       | Per-item movements with running balance                                                                                         | Have                                       |
| Low stock summary                                                                 | Inventory screen low/out filter + banner                                                                                        | Have                                       |
| Item report by party / party report by item                                       | Items by party tab (customers and suppliers)                                                                                    | Have                                       |
| Sale/purchase by item category                                                    | Sales by category                                                                                                               | Partial (no purchase side)                 |
| Item-wise P&L                                                                     | Profit tab, by item                                                                                                             | Have                                       |
| Category-wise P&L                                                                 | Profit tab, by category                                                                                                         | Have                                       |
| Item-wise discount                                                                | Discounts tab, by item                                                                                                          | Have                                       |
| Order item report                                                                 | Orders and challans tab                                                                                                         | Have                                       |
| Manufacturing / consumption                                                       | —                                                                                                                               | Gap                                        |
| Stock transfer                                                                    | —                                                                                                                               | Gap                                        |
| Batch report / serial report                                                      | Serial: devices in stock tab + lookup; batch: —                                                                                 | Serial Have; batch Gap                     |
| Export (Excel + PDF + print)                                                      | CSV, Excel and PDF for every report                                                                                             | Have (no direct print)                     |

## 6. Gaps ranked for StorePro's retail target

| #   | Gap                                                       | Why it matters                                                   | Size (rough) |
| --- | --------------------------------------------------------- | ---------------------------------------------------------------- | ------------ |
| 1   | Batch + expiry tracking (+ expiring-stock view)           | Grocery, pharmacy, FMCG need it; Vyapar's headline stock feature | L            |
| 2   | ~~Unit conversion (buy in box, sell in pcs)~~             | **Done 2026-12-16** (linked pack sizes)                          | M            |
| 3   | ~~Stock detail report and as-of-date stock~~              | **Done 2026-12-16**                                              | S            |
| 4   | FIFO or weighted-average valuation                        | Stock value and profit use current standard cost only            | M            |
| 5   | ~~Bulk item update (prices, reorder level, category)~~    | **Done 2026-12-16**                                              | M            |
| 6   | ~~Item-wise / category-wise P&L, item-by-party reports~~  | **Done 2026-12-16** (P&L was already there)                      | S–M          |
| 7   | ~~Custom item fields, item location~~                     | **Done 2026-12-16**                                              | S            |
| 8   | ~~Barcode label layouts (sizes, fields, print from GRN)~~ | **Done 2026-12-16**                                              | S–M          |
| 9   | ~~Low-stock warning at billing~~                          | **Done 2026-12-16**                                              | S            |
| 10  | Multi-godown + stock transfer                             | Architecture change (one store per DB; M28)                      | XL           |
| 11  | Manufacturing / BOM, job work                             | Not core to retail POS                                           | L            |
| 12  | ~~Reserved stock~~                                        | **Already there** since migration 0030                           | M            |

## 7. Unresolved questions

- Batch tracking: own module (like electronics) or core?
- Expiry: warn only, or block sale of expired?
- Valuation: FIFO or weighted average?
- Unit conversion vs existing pack sizes: decided 2026-12-16, added on top.
- Multi-godown: in scope before M28 multi-store?
- Manufacturing: in scope at all?
