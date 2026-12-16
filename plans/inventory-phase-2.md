# Inventory Phase 2: item details, bulk changes and labels

Status: **approved 2026-12-16**, Part A built 2026-12-16. Part B built 2026-12-16. Part C built 2026-12-16.

Change during the build: the 50 × 30 mm label keeps its size and content, but its layout and barcode are the new ones, so all sizes look alike.

Change during the build: the shop's own fields are managed from **Products → Fields**, beside Categories and Units, and need
`product.manage` like those. The plan had put them in Settings.
Parent plan: `plans/inventory-gaps.md`. Closes gaps #5 (bulk update), #7 (location, custom fields) and #8 (labels).

Claude plans and reviews. agy writes the code, one task at a time.

## 1. What I found in the code

- An item (product) has one or more pack sizes. Prices, cost, low-stock level and SKU belong to the pack size. Name, category and
  tax belong to the product. A bulk change of the category therefore changes every pack size of that product.
- **Labels print on the receipt printer.** There is no setting for a label printer, so a shop with both must switch the printer each
  time. Phase 2 adds a label printer setting; without it, more label sizes are of little use.
- Labels work only when the Grocery module is on.
- `Database.transaction()` can be nested, so a bulk change can reuse the existing single-item rules and still save all or nothing.
- Item search uses the `variant_search` index, filled by five triggers. Searching custom fields means rebuilding it (task 2.4).

## 2. Design

**Location.** One optional text (up to 60 letters) per pack size, such as "Rack A3". Shown on the item form, the stock list and the
count sheet. The count sheet can be sorted by it, so staff can walk the shop in order. Not part of search.

**Custom fields.** Up to 6 fields, named once in Settings (Brand, Colour, Material). The value is text, up to 80 letters, on the
product, for all its pack sizes. A field can be renamed or switched off. Switching it off hides its values and deletes nothing.
Values are part of item search. They are not printed on bills in this phase.

**Bulk update.** A grid page for selling price, MRP, cost price, low-stock level, location and category. Only changed cells are
sent. Everything is saved or nothing is, and each wrong cell shows its own message. Stock is not editable here.

**Bulk archive.** Tick items on the Products page and archive or restore them together. A "Not sold in the last 90 days" filter
finds them. The confirmation says how many of them still have stock.

**Labels.** A label printer, a size and the fields to print, set in Settings. Sizes: 50 × 30 mm (as today), 50 × 25, 38 × 25 and
100 × 50 on a roll, and A4 sheets of 24 (64 × 34 mm) and 65 (38 × 21 mm). Fields: shop name, price, MRP, SKU, packed date,
location. "Print labels" on a posted goods receipt prints one label for each unit received, and the number can be changed.

**Change from the parent plan.** It said one audit entry for a whole bulk update. I now propose the usual entry for each item,
marked as part of a bulk update. Otherwise the history of one item would miss those price changes.

## 3. Database changes

| Migration            | Content                                                                                                                                                                                                  |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0036_item_location` | `product_variants.location`                                                                                                                                                                              |
| `0037_custom_fields` | `product_fields` (name, position, switched off) and `product_field_values` (product, field, value); `variant_search` rebuilt with a `details` column, its five triggers, and new triggers for the values |

Label settings belong to one computer, so they go in `app_settings` with the other printer settings and need no migration.

Both migrations only add to the database. Existing items keep their data, and each has an upgrade test from an older database. Once this phase is
released, an older StorePro version cannot open the database, as with every release that adds a migration.

## 4. Tasks

Branch: `feat/inventory-phase-2`, from `feat/inventory-phase-1`. One commit per task. The work stops after each part so the owner can
try it.

### Part A: item details

| Task | Content                                                                                         | Main files                                                                                           |
| ---- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 2.1  | Location: migration 0036, item service, stock list, audit wording                               | migrations, `catalog/*`, `inventory/inventoryRepository.ts`, contract, `schemas/catalog.ts`          |
| 2.2  | Location on screen: item form, Inventory list, count sheet with "Sort by location"              | `ProductFields.tsx`, `productForm.ts`, `InventoryPage.tsx`, `InventoryDialogs.tsx`                   |
| 2.3  | Custom fields: migration 0037 tables, service, permissions, audit                               | migrations, new `catalog/productFieldRepository.ts`, `productService.ts`                             |
| 2.4  | Custom values in item search: the index rebuild in migration 0037                               | migrations, `db/schema.test.ts`, `productRepository.ts` tests                                        |
| 2.5  | Custom fields on screen: a Settings card and the product form                                   | new `catalog/CustomFieldsSettings.tsx`, `ProductDialog.tsx`, `ProductFields.tsx`, `SettingsPage.tsx` |
| 2.6  | CSV import: an optional `location` column and one column for each custom field, matched by name | `productImportService.ts`, `shared/csv.ts`, `schemas/import.ts`, `ProductImportDialog.tsx`           |

Tasks 2.3 and 2.4 share one migration file and are committed together.

Done when tests prove:

- An upgraded database keeps every item and finds each one by name, SKU and barcode as before.
- A brand typed as a custom field finds the item on the bill screen; after the value changes, the old one no longer does.
- Switching a field off hides its values and removes them from search; switching it on brings them back.
- A seventh field is refused, and so are two fields with the same name.
- A CSV file without the new columns imports exactly as before.

### Part B: bulk changes

| Task | Content                                                                                                                 | Main files                                                         |
| ---- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 2.7  | `products:bulk-update`: up to 500 pack sizes, only the changed fields, all or nothing                                   | `productService.ts`, contract, schemas, handlers                   |
| 2.8  | Bulk update page: grid, changed cells marked, a message on each wrong cell, warning before leaving with unsaved changes | new `catalog/BulkUpdatePage.tsx`, `routes.tsx`, `ProductsPage.tsx` |
| 2.9  | `products:bulk-set-active`, last sale date and the "not sold in N days" filter                                          | `productService.ts`, `productRepository.ts`                        |
| 2.10 | Tick boxes, the filter and Archive / Restore on the Products page                                                       | `ProductsPage.tsx`, `DataTable.tsx`                                |

Done when tests prove:

- One wrong row among many changes nothing, and the error names the row and the field.
- A selling price above the MRP is refused, including when only the MRP was changed.
- Each changed item has its own audit entry with old and new values; an item that was not changed has none.
- A new item that was never sold is not listed as "not sold in 90 days" until it is 90 days old. Voided bills do not count as sales.
- Archiving every pack size of a product archives the product.
- A cashier is refused.
- 500 rows save in under 2 seconds in the 10,000-product test store.

### Part C: labels

| Task | Content                                                                  | Main files                                                                |
| ---- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| 2.11 | Label layouts: sizes, sheets and fields as pure functions                | `shared/label.ts`, new `shared/label.test.ts`                             |
| 2.12 | Label settings: printer, size, fields; printing several items in one job | `printerRepository.ts`, `printingService.ts`, `electronPrinterAdapter.ts` |
| 2.13 | Label settings card, and size and fields in the label window             | `PrintingSettings.tsx`, `PrintLabelDialog.tsx`                            |
| 2.14 | Print labels from a posted goods receipt                                 | `ReceiptDialogs.tsx`, new `printing/PrintLabelsDialog.tsx`                |

Done when tests prove:

- The 50 × 30 label with today's fields is the same as before.
- A sheet of 24 or 65 fills in order, starts a new page when full, and can start from a later position on a part-used sheet.
- Long item names are cut, not wrapped over the barcode.
- With no label printer chosen, labels print where they print today.
- From a receipt: 12 pcs gives 12 labels; 2.5 kg gives 1; serial-number items give one for each unit; more than 500 labels is refused.

A real label printer and a real label sheet cannot be tested here. I will check the pages as PDF files. **The owner needs to print one
label of each size in use and scan it** before release.

### Last task (Claude)

Update `docs/catalogue.md`, `docs/data-import.md`, `docs/inventory.md`, `docs/printing-and-hardware.md`, `docs/data-model.md`,
`CHANGELOG.md` and the gap list.

## 5. Checks

The same as Phase 1 for each task: the file list, the task's tests, type check, lint and the full test suite, with at most two
retries by agy. At the end of each part: the new screens in the real app at 1024, 1280 and 1920 pixels wide, and the related
end-to-end tests. At the end of the phase: speed tests, all end-to-end tests and the openqodex review.

Part A also opens a copy of the owner's real database, never the original, to check the upgrade.

## 6. Decision (owner, 2026-12-16: every shop)

| #    | Question                                                            | Recommendation                                             |
| ---- | ------------------------------------------------------------------- | ---------------------------------------------------------- |
| P2-1 | Should labels work for every shop, or only with the Grocery module? | Every shop. Electronics and general shops label goods too. |

## 7. Risks

- **The search index.** The bill screen depends on it. Task 2.4 is the riskiest one, so it has its own tests and a speed check against
  the existing limit for item search.
- **A wrong bulk price change** affects many items at once. Nothing is saved until the owner confirms, the confirmation shows how many
  prices change, and the audit log keeps the old values. There is no undo button.
- **Size.** 14 coding tasks, against 6 in Phase 1. The three parts can be released separately.
