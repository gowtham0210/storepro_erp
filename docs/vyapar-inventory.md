# Vyapar — inventory management (reference)

Research only. Static read of Vyapar desktop `app.asar` strings. No StorePro comparison, no design advice. Companion to `vyapar-sales-transaction-types.md` (txn type ids, effects).

Tags: **OBS** = observed literal (bundle cited) · **INF** = inferred (confidence; alternative) · **UNK** = not found. Not found ≠ does not exist.

## Scope, method, limits

| Item | Detail |
|---|---|
| Target | `C:\Users\GowthamS\AppData\Local\Programs\Vyaparapp\resources\app.asar` (same build as sales doc, sha256 `ef7a8ede…4266`) |
| Corpus | Reused the statically decoded bundles from the sales/txn research (asar parsed in Python; obfuscator string arrays decoded and inlined; no bundle JS executed; app not run). |
| Work split | Four parallel passes: A item master, B stock qty and movements, C batch/serial/expiry, D inventory reports. Each part keeps its own bundle short-name legend. |
| Limits | Labels and SQL/logic strings show features and rules exist. Runtime order and edge cases not verified. Some parts cite earlier scratch extracts (`D.md`, `D_*.txt`, `errmap.txt`): settings and error-map dumps from the KMP/constants bundles, not kept in repo. |

## Summary

- **Item master.** Items table `kb_items`; type INVENTORY 1 / EXPENSE 2 / SERVICE 3 / INCOME 4 / FIXED_ASSET 5. Unique (name, type) and item code. Only Item Name required. Units: 29 defaults, one base + one secondary unit per item with conversion rate. Categories many-to-many (32-char names). 6 fixed custom-field slots (JSON). Opening stock stored as adjustment (txn 10), not a column (INF high). Barcode = item code (CODE128; auto code `386`+random).
- **Stock qty.** `item_stock_quantity` kept in base unit, updated on every save. Sale / purchase return / consumption / reduce adj subtract; purchase / sale return / opening / add / manufacture add; free qty counts. Reserved is computed, not stored: open delivery challans + open sale-order balance + open job-work consumption. Available = stock − reserved.
- **Negative stock.** Off by default. `PREVENTNEGATIVESTOCKSALE` blocks Sale only ("Item Unavailable"); low-stock dialog warns on Sale, SO, DC. No negative check on Reduce adjustment (INF).
- **Valuation.** FIFO-style: remaining stock valued against newest purchases / add / manufacture / opening, fallback item purchase price; tax in/out by setting. No average-cost option found.
- **Godowns/stores.** Optional (`STORE_MANAGEMENT_AND_STOCK_TRANSFER_ENABLED`). Tables `stores`, `store_transactions`, `store_line_items`; per-store stock computed in memory; untagged rows = main store. "Godown" in India/Gulf, "Store" elsewhere. Batches have no store column.
- **Manufacturing.** BOM per item; extra costs Labour / Electricity / Packaging / Logistics / Other; unit cost = (raw + extra + job-work charge) ÷ qty. Job-work challan only reserves; job-work purchase bill moves stock.
- **Batch / serial.** Item is NORMAL, BATCH or SERIAL (exclusive). Batch fields: batch no, model no/IMEI, MRP, mfg, exp, size, count, labels renamable. Single batch auto-picks; else dialog, one line per batch; no FEFO order. Serial duplicates blocked case-insensitively; unknown serial on sale accepted as manual.
- **Expiry.** Warn-and-continue only on save; no hard block, no near-expiry warning at billing. Dashboard "Expiring Stocks" card (7d / 15d / 1m / 3m / Expired).
- **Low stock.** qty ≤ min stock qty (stock, not available). No reorder level found.
- **Reports.** 15 entries under "Item/ Stock report": stock summary (+ by category), stock detail, item detail, low stock, item/party cross reports, sale/purchase by category, item-wise and category-wise P&L, item-wise discount, order items, manufacturing/consumption, stock transfer, batch, serial.

---


## Part A — Item master

Tags: OBS = literal seen (bundle cited), INF = inference (confidence + alternative), UNK = not found (not proof of absence).

Bundle short names:
- FORM = components-...POSBannerEDC_tsx-components-9e9463 (holds Add/Edit Item form, offsets ~1.48M–1.73M)
- KMP = default-packages_kmp-shared-core...df7dcc (schema DDL, settings defaults)
- BIZ = bizLogic-BizLogic_AccountInfo...db3159 (ItemLogic, import validators)
- CONST = constants-Constants_Accounting_ChartOfAccount...d137ef (error text; also errmap.txt in scratchpad root)
- UTIL = utilities-AgGridComponentRenderer-ApiUtility-8eec98
- ITEMS = components-components_items_Items_jsx; IDET = uijsx-UIComponent_jsx_ItemDetail_jsx-...ServiceDetail_jsx
- UNITJSX = uijsx-UIComponent_jsx_AddConversionButton_jsx-...AddUnitButton...a58cca; UNITCTL = uicontroller-UIControllers_newItemUnit_js
- BULK = uijsx-UIComponent_jsx_BulkUpdateItems_Container_tsx; IMP = uijsx-UIComponent_jsx_ExcelImport_ImportItems_index_jsx
- BAR = uijsx-UIComponent_jsx_barcode-generator_index_tsx; BDAL = dbManager-DBManager_DALLayer_barcode_BarcodeDAL_ts
- CACHE = caches-Cache_CustomFieldsCache...ItemCategoryCache...d9b725; LIB = uijsx-...ItemLibrary_ItemLibraryContainer_jsx + services-Services_ItemLibrary_categoryBrandMapping...3e0cc0
- SET = settings-UIComponent_jsx_Settings_Settings_jsx...7e75a4; D = findings/D.md + D_*.txt/tsv (earlier settings extraction, reused here)

---

### 1. Add/Edit Item form (Product & Service)

#### 1.1 Layout
| Element | Finding | Tag |
|---|---|---|
| Title | 'Add Item' / 'Edit Item' | OBS FORM |
| Product/Service toggle (header) | Labels 'Product' / 'Service'; shown only when SETTING_ITEM_TYPE == settingProductAndService (3) and prop shouldHideItemTypeToggle is false. Switching to Service blocked if item is used as raw material → ERROR_ITEM_USED_AS_RAW_MATERIAL "Unable to convert Product to Service. This Product is being used as Raw Material." | OBS FORM, CONST |
| Tabs | 'Pricing' (always); 'Stock' (if URP can view purchase price AND modify stock; id stockTab); 'Online Store' (URP ONLINE_STORE modify); 'Manufacturing' (URP ITEM_MANUFACTURE view; not for service) | OBS FORM |
| Footer | 'Save & New', 'Save'/'Update', 'delete' (edit mode); 'Learn how to use Manufacturing' + 'Watch Video' | OBS FORM |
| Settings shortcut | Gear opens Settings at tab activeIndex 5 (item settings) after discard-changes confirm | OBS FORM |

#### 1.2 Header fields (in render order)
| Field (label) | State key → DB col | Visibility / rules | Tag |
|---|---|---|---|
| Item Name / Service Name * | itemName → item_name varchar(256) | always; `required:true`, autoFocus | OBS FORM, KMP |
| Item HSN / Service HSN | itemHSN → item_hsn_sac_code varchar(32) | only if getHSNSACEnabled(); input filter numeric, max 10 chars (`inputTextFilterForNumber(..,0xa)`); search icon opens HSN lookup | OBS FORM |
| Category | category multi-select (CategoryMultiSelect, "Search Category", "Add New Category") | only if isItemCategoryEnabled() | OBS FORM |
| Description (label = setting SETTING_ITEM_DESCRIPTION_VALUE, default 'Description', truncated 20 chars) | itemDescription → item_description varchar(256) | only if isAdditionalItemDetailsEnabled(SETTING_ENABLE_ITEM_DESCRIPTION) | OBS FORM, KMP |
| Item Code / Service Code | itemCode → item_code varchar(32) UNIQUE | always; max 30 chars (`inputTextFilterForLength(..,0x1e)`); 'Assign Code' button when empty | OBS FORM, KMP |
| Service Period (days) | ITEM_SERVICE_PERIOD → service_period | only if service reminder enabled + plan access + URP | OBS FORM, KMP |
| Unit button ('Select Unit') + selected text e.g. "1 BAG = 10 PCS" | baseUnitId/secondaryUnitId/unitMappingId | only if getItemUnitEnabled() (SETTING_IS_ITEM_UNIT_ENABLED) | OBS FORM |
| Item images | itemImageList → kb_item_images | max 5 (`UPLOAD_MAX_IMAGES_COUNT_IN_ITEM=5`); delete confirm "Are you sure you want to delete this image?"; URP ITEM_IMAGE canDel/canModify | OBS FORM |
| Item custom fields (up to 6) | itemCustomFields → icf_values (JSON varchar) | one text input per ICF slot with enabled=true; label = fieldName | OBS FORM, KMP |
| Batch Tracking checkbox | isBatchChecked → item_ist_type=BATCH | product only, if isAnyAdditionalItemDetailsEnabled(); tooltip "Track items in set of batches with specific batch no. Mfg date, Expiry date etc." | OBS FORM |
| <Serial header> Tracking checkbox | isSerialChecked → item_ist_type=SERIAL | product only, if serial tracking enabled; tooltip "Track each item by assigning a unique number to it. (Eg: IMEI no. etc)" | OBS FORM |
| 'Clear Tracking' | resets batch/serial (URP ITEM_STOCK modify in edit mode) | OBS FORM |

#### 1.3 Pricing tab
| Section | Fields | Rules | Tag |
|---|---|---|---|
| MRP (if SETTING_ITEM_MAIN_MRP) | 'MRP' (label from SETTING_ITEM_MRP_VALUE, default 'MRP'); 'Disc. On MRP For Sale (%)' and 'Disc. On MRP For Wholesale (%)' (if SETTING_ITEM_CALCULATE_SALE_FROM_MRP_AND_DISCOUNT; wholesale one also needs wholesale on); checkbox MRP_TAX_ENABLED_HEADING (tax on MRP) if getMRPTaxEnabled() | amount / percentage filters; on blur MRP or discount recomputes sale/wholesale price = exclusive price from MRP minus discount | OBS FORM |
| Sale Price | 'Sale Price' + tax type select 'Without Tax'/'With Tax' (only if itemwise tax); 'Disc. On Sale Price' + type 'Percentage'(1)/'Amount'(2) (only if itemwise discount) | disabled if URP cannot modify ITEM_SALE_PRICE | OBS FORM |
| Wholesale (license-gated feature SETTING_ITEM_WHOLE_SALE_PRICE) | '+ Add Wholesale Price' link → 'Wholesale Price' + tax type; 'Minimum Wholesale Qty' (tooltip: "For items equal to or more than this quantity, the billing will be done on the Wholesale Price entered. Sale Price will be used for lower quantities."); 'Remove' | shown when SETTING_WHOLESALE_PRICE on | OBS FORM |
| Purchase Price | 'Purchase Price' + 'Without Tax'/'With Tax' (itemwise tax) | product only; hidden if item type setting = service-only; URP ITEM_PURCHASE_PRICE | OBS FORM |
| Taxes | 'Tax Rate' select ('None'=0 + tax codes); 'Additional Cess Per Unit' (if additional cess enabled, product) | section only if itemwise tax or cess enabled | OBS FORM |

#### 1.4 Stock tab
| Label | State → DB | Rules | Tag |
|---|---|---|---|
| Opening Quantity | itemOpeningQuantity → opening adj (kb_item_adjustments) | button 'Batch'/serial header opens batch/serial modal; disabled when disableOpeningQuantity | OBS FORM |
| At Price | itemAtPrice → item_adj_atprice (default -1 = not set) | amount filter | OBS FORM, KMP |
| As Of Date | itemAsOfDate, format dd/mm/yy | warning dialog if shouldShowOpeningBalDateWarning(date) | OBS FORM |
| Min Stock To Maintain | itemMinimumStockQuantity → item_min_stock_quantity | quantity filter | OBS FORM |
| Location | itemLocation → item_location varchar(256) | max 100 chars (`inputTextFilterForLength(..,0x64)`) | OBS FORM |

Online Store tab: 'Online Store Price', 'Description' (itemCatalogueDescription). OBS FORM.

#### 1.5 Defaults on new item (getDefaultState)
OBS FORM: itemTaxRate 0; sale/purchase/wholesale tax type EXCLUSIVE (ITEM_TXN_TAX_EXCLUSIVE=2, INCLUSIVE=1 per CONST); prices 0; discountType 1 (%); openingQty 0; atPrice ''; asOfDate = getDefaultOpeningBalanceDateString() (value UNK); minStock 0; unit = default unit mapping if SETTING_IS_ITEM_DEFAULT_UNIT_ENABLED; isWholesalePriceOn = getWholesalePriceEnabled(); itemType = prop or ITEM_TYPE_INVENTORY.
Item type ids (CONST): INVENTORY 1, EXPENSE 2, SERVICE 3, INCOME 4, FIXED_ASSET 5. DEFAULT_CATEGORYNAME 'General', DEFAULT_CATEGORYID 1.

#### 1.6 Mandatory fields & validation (save path)
| Check | Message | Tag |
|---|---|---|
| URP save access | ERROR_URP_ACCESS_ERROR | OBS FORM |
| As-of date valid (empty invalid) | ERROR_TXN_INVALID_DATE | OBS FORM |
| Discount fields (validatePriceFieldsWithDiscount, validateDiscountInPercentage, isPercentageDiscountValid); amount discount must be ≤ sale price w/o tax and ≤ online store price | 'Invalid discount amount' | OBS FORM |
| MRP required when tax-on-MRP (validateMrpWhenTaxEnabled) | sets mrpFieldError; ERROR_ITEM_MRP_REQUIRED_WHEN_TAX_ENABLED "MRP based tax calculation requires MRP." | OBS FORM, CONST |
| Wholesale qty given but no wholesale price | 'Wholesale price is required' | OBS UTIL |
| Wholesale price given but qty 0 | 'Wholesale quantity is required' (+ red border) | OBS UTIL |
| Manufacturing assembly validate() (product only) | statusCode from validate | OBS FORM |
| Opening qty < batch/serial total | 'Opening quantity is updated because quantity entered is less than the total quantity of batches.' / '...less than the number of serials.' | OBS FORM |
| Name blank (trim) | ERROR_ITEM_NAME_EMPTY "Item name can not be left empty" | OBS BIZ, CONST |
| Non-numeric sale/purchase/min stock | ERROR_TXN_INVALID_AMOUNT | OBS BIZ |
| Edit: code changed & exists | ERROR_ITEM_CODE_ALREADY_EXISTS "This code already exists as an item code or asset code." | OBS BIZ, CONST |
| Edit: name exists for same item type | ERROR_ITEM_ALREADY_EXISTS "This item name already exist. Create a new item name." | OBS BIZ, CONST |
| Edit: base unit change after use | ERROR_ITEM_UNIT_CANT_CHANGE "You can not change the unit for this item as unit has already been used in transaction." | OBS BIZ, CONST |
| New: name/code matches inactive item | native confirm "Item already exists and is inactive. Do you want to activate it?" → reactivates | OBS FORM |
| DB uniqueness | unique(item_name, item_type); item_code unique | OBS KMP |
| Success | ERROR_ITEM_SAVE_SUCCESS "New item saved successfully." / ERROR_ITEM_UPDATE_SUCCESS_STATUS "Item updated successfully" | OBS CONST |
| HSN entered + MRP-tax prompt | shouldShowMrpTaxEnablePromptOnItemSave(hsn) opens prompt before persist | OBS FORM; condition UNK |
- Only Item Name is marked `required` in UI. INF (high): all other fields optional. Alt: hidden rules in performItemPersist not read.

#### 1.7 Item code auto-generate ('Assign Code')
OBS UTIL/CONST: code = ITEM_BARCODE_PREFIX '386' + randomInt(0, 100000000); retries up to 20 until findItemByCode is empty. Event 'item_code_auto_generated'.

---

### 2. Units & conversions
| Topic | Finding | Tag |
|---|---|---|
| Tables | kb_item_units(unit_id, unit_name varchar(50) unique, unit_short_name varchar(10) unique, unit_full_name_editable def 1, unit_deletable def 1); kb_item_units_mapping(unit_mapping_id, base_unit_id, secondary_unit_id, conversion_rate double) | OBS KMP |
| Default unit list (29, id order) | BAGS/Bag, BOX/Box, BOTTLES/Btl, BUNDLES/Bdl, CANS/Can, CARTONS/Ctn, DOZENS/Dzn, GRAMMES/Gm, KILOGRAMS/Kg, LITRE/Ltr, MILILITRE/Ml, METERS/Mtr, NUMBERS/Nos, PACKS/Pac, PIECES/Pcs, PAIRS/Prs, QUINTAL/Qtl, ROLLS/Rol, SQUARE FEET/Sqf, SQUARE METERS/Sqm, TABLETS/Tbs, HOUR/Hur, DAY/Day, UNIT/Unit, SET/Set, TON / METRIC TON/Ton, CUBIC METER/Mtq, KILOMETER/Kmt, SERVICE/Ser | OBS KMP (enum), CONST (array) |
| Item-form unit modal | 'base unit' / 'secondary unit' selects, 'Conversion Rates' list of existing mappings, 'Save' | OBS FORM |
| Item-form unit errors | 'Please select Base Unit.'; 'Base Unit and Secondary Unit can not be same.'; 'Base and secondary Unit can not be same. Please select different unit.'; 'Please enter conversion rate.' | OBS FORM |
| Units screen | menu 'Add Units'; 'New Item Unit' dialog fields 'Unit Name' + 'Short name'; 'Save'/'Save & New'; edit opens 'View Unit'; 'Full name cannot be edited for this unit.' (when unit_full_name_editable=0 and name changed) | OBS UNITJSX, UNITCTL |
| Unit add validation (ItemUnitLogic.addNewUnit) | URP ITEM_UNIT canAdd; full name empty → "Unit full name can not be left empty."; short empty → "Unit short name can not be left empty."; dup short → "Item unit with the same short name exists..."; dup full → "Item unit with the same name exists..." | OBS BIZ, CONST |
| Conversion dialog ('Add Conversion', 'Set New Unit Conversion Open') | 'Please select base and secondary Unit.'; 'Please base and secondary Unit can not be same.'; 'Mapping already exists.'; 'Invalid conversion rate.' | OBS UNITJSX |
| Delete rules | 'This unit cannot be deleted.'; ERROR_UNIT_IS_DEFAULT "...set as a Default Unit."; ERROR_UNIT_IS_USED; ERROR_UNIT_MAPPING_IS_USED "This mapping is used in one of the transaction..." | OBS UNITJSX, CONST |
| Bulk assign units | Items list 'Assign Units' → select items without units (loadAllItemsWithoutUnits) → choose unit/mapping → addMappingToItems; "Successfully applied units to selected items." | OBS ITEMS, CONST |
| Default unit setting | SETTING_IS_ITEM_DEFAULT_UNIT_ENABLED + PRIMARYUNITID/SECONDARYUNITID/MAPPINGID prefill new items | OBS FORM, D |
| Conversion semantics | Import header "Conversion Rate (n) (x = ny)" with Base Unit (x), Secondary Unit (y); form text "1 BASE = rate SECONDARY" | OBS BIZ, FORM |

---

### 3. Item categories
| Topic | Finding | Tag |
|---|---|---|
| Tables | kb_item_categories(item_category_id, item_category_name varchar(1024) unique); kb_item_categories_mapping(id, item_id, category_id, FK cascade delete) → many-to-many | OBS KMP |
| Legacy col | kb_items.category_id still present | OBS KMP; INF (med) legacy single-category, superseded by mapping table |
| Add Category dialog | 'Enter Category Name', placeholder 'e.g., Grocery', 'Create'/'Update' | OBS FORM |
| Validation | max 32 chars (MAX_LENGTH_CATEGORY=0x20): 'Character limit exceeded.' / "Item category name is too long. Please use less than 32 characters."; contains '<>' → "'<>' is invalid category name."; equals 'Items not in any Category' or existing (case-insens.) → 'This name already exist'; empty → 'This name is empty.' | OBS FORM, ITEMS, CONST |
| Category screen | cols NAME, memberCount; 'Move to this category', "Remove selected items from existing category", "You can't perform this operation for this category." | OBS ITEMS |
| Virtual bucket | 'Items not in any Category' (getItemsNotAllocatedAnyCategory) | OBS CONST, CACHE |
| Cache API | getItemCategoriesList, getCategoriesForItemId, getItemCategoryNamesForExcel, categoryExists, reload... | OBS CACHE |
| URP | urp_item_category_access table (category-level user access) | OBS KMP; INF (med) restricts role view by category |
| Messages | ERROR_ITEMCATEGORY_* (saved/updated/deleted/already exists/"Category name can not be left empty.") | OBS CONST |

---

### 4. Item custom fields (ICF)
- 6 fixed slots; setting SETTING_ITEM_CUSTOM_FIELDS (VYAPAR.ITEMCUSTOMFIELDS) JSON default: 1 Colour, 2 Material, 3 Mfg. Date, 4 Exp. Date, 5 Size, 6 Brand; each {enabled:false, fieldName, printEnabled:false, printColWidthRatio:0.8}. OBS KMP (D_defaults_switch.txt).
- Settings popup: 'Add Custom Fields', inputs 'Custom Field 1..6', 'Show in print', 'Cancel'/'Save'. Reports: 'Show item custom fields', 'Select Custom Fields', 'Select All'. OBS CONST.
- Values stored per item in kb_items.icf_values (JSON text); spaces trimmed (removeSpacesFromICF) and empty removed (removeEmptyICF). OBS FORM, BIZ, KMP.
- Print header ids ICF_1..6 → 5..10. OBS CONST. Type is free text only. INF (high); alt: per-slot data types not seen.

---

### 5. Item list screen (ITEMS, IDET)
| Topic | Finding | Tag |
|---|---|---|
| Left list cols | ITEM, QUANTITY (itemStockQuantity); also 'Quantity Sold in Last 90 Days' (select-items modal) | OBS ITEMS |
| Category list cols | CATEGORY, NAME/memberCount; units tab: CONVERSION | OBS ITEMS |
| Detail header (product) | 'SALE PRICE: ', 'PURCHASE PRICE: ', 'STOCK QUANTITY: ', 'STOCK VALUE: ', 'RESERVED QUANTITY: ', 'Available for Sale: ', 'Low Stock' badge, 'Secondary Unit' | OBS IDET |
| Detail actions | 'ADJUST ITEM' (Stock Adjustment: 'Add Stock'/'Reduce Stock', 'Adjustment Date', 'At Price', 'Total Qty'), 'MANUFACTURE ITEM'; share item details by email | OBS IDET, FORM |
| Txn grid in detail | TYPE, INVOICE/REF. NO, NAME, DATE, QUANTITY, PRICE/ UNIT, STATUS; row menu View/Edit, Delete, Open PDF, Print, Preview, Return, Receive Payment, Payment History, Cancel Invoice, Download Attachments, View History | OBS ITEMS, ProductDetailsContainer |
| Row actions | 'View/Edit', 'Delete' ("This Item will be Deleted."); delete blocked if used: ERROR_ITEM_DELETE_FAILED "...already used in transactions..." | OBS ITEMS, CONST |
| Bulk actions | 'Bulk Inactive', 'Bulk Active', 'Bulk Assign Code', 'Mark as Inactive', 'Mark as Active', 'Assign Code', "Are you sure you want to mark {count} items as Inactive?", 'Please select at least one item.' | OBS ITEMS |
| Filters | 'Showing only active items', 'Showing only inactive items', "Showing items that don't have item code"; stock filters 'In Stock', 'Out of stock', 'Show items not in store' | OBS ITEMS, FORM |
| Top buttons | 'Add Item'/'Add Service', 'Import Items', 'Bulk Items Update' ("Update/Edit multiple items at a time."), 'Add Category', 'Assign Units' | OBS ITEMS |
| Empty states | 'Add Your First Product' / 'Add Your First Service' | OBS ITEMS |
| Active flag | kb_items.item_is_active default 1 | OBS KMP |

---

### 6. Item DB schema (kb_items, OBS KMP)
item_id PK; item_name varchar(256); item_sale_unit_price; item_purchase_unit_price; item_stock_quantity def 0; item_min_stock_quantity def 0; item_location varchar(256); item_stock_value def 0; item_date_created/modified; item_type def 1; category_id; item_code varchar(32) unique; base_unit_id; secondary_unit_id; unit_mapping_id; item_hsn_sac_code varchar(32); item_tax_id; item_tax_type def 2; item_additional_cess_per_unit; item_description varchar(256); item_is_active def 1; item_tax_type_purchase def 2; item_catalogue_status/sale_unit_price/description/stock_status; item_ist_type; item_discount_type def 1; item_discount def 0; created_by; updated_by; item_mrp; item_dis_on_mrp_for_sp; item_dis_on_mrp_for_wp; item_wholesale_price; item_min_wholesale_qty; item_tax_type_wholesale_price def 2; service_reminder_status; service_period; icf_values; tax_basis def 0; UNIQUE(item_name,item_type).
Related (OBS KMP): kb_item_images(item_image_bitmap BLOB, catalogue sync flags); kb_item_stock_tracking(ist_batch_number varchar(30), ist_serial_number varchar(30), ist_mrp, ist_expiry_date, ist_manufacturing_date, ist_size varchar(100), ist_current/opening_quantity, ist_type); kb_serial_details(serial_number varchar(256), serial_current_quantity); kb_serial_mapping; kb_item_adjustments(item_adj_type, qty, date, atprice def -1, unit, store_id, ...); kb_party_item_rate(item, party, sale_price, purchase_price; unique pair, on conflict replace); kb_catalogue_items (default category 'General'); item_def_assembly(+additional costs).
- No opening-stock column on kb_items: opening stock kept as adjustment (TXN_TYPE_ADJ_OPENING). INF (high) from setAdjustmentIdForOpeningTxn/getAdjObjForOpening; alt: derived column not seen.
- No barcode table: barcode = item_code (and serial numbers). INF (high); 'kb_barcode' not found (UNK).

---

### 7. Barcode
| Topic | Finding | Tag |
|---|---|---|
| Symbology | CODE128 only literal seen | OBS BAR |
| Generator grid cols | Item Name, Item Code, No of Labels, Header, Line 1..4 | OBS BAR |
| Line field options | Company Name, Item Name, Sale Price, Discount, MRP, Batch No, Model No, Mfg Date, Exp Date, Serial Number (DROPDOWN_VALUE 1..10) | OBS BAR |
| Regular printer sizes | 65 Labels (38*21mm), 48 (48*24), 24 (64*34), 12 (100*44) | OBS BAR |
| Label printer sizes | 2 Labels (50*25), 1 Label (100*50), 1 Label (50*25), 2 Labels (38*25); custom size dialog ('Create Custom Size'); TVS/Kores "support coming soon" | OBS BAR |
| Errors | 'Please Enter Item Name'; 'Please Enter Item Code'; 'Please Enter No of Labels to be printed'; "Item Name, Code and No of Labels can't be left empty"; 'Item Code Already Exists'; 'Duplicate Item Code'; code > 15 chars → "Please update the Item Code for selected Item upto 15 characters from Item Menu"; no code → "The Item selected does not have an Item Code..."; 'Items are disabled from Settings...' | OBS BAR |
| Extras | 'Save Sale Price of Item' checkbox; batch picker ('Select Batch for barcode generation', 'Show out of stock batches'); serial picker; 'Save png'; generate from purchase bill (fetchPurchaseLineItemsForBarcode; BDAL query returns itemName, itemCode, qty, mrp, batchNumber, expDate, mfgDate, serialNumber) | OBS BAR, BDAL |
| Settings keys | BARCODE_QUICK_SETTINGS default {printerType:"Label Printer", size:"2 Labels (50x25mm)", all additionalFields enabled}; BARCODE_CUSTOM_LABELS '[]'; BARCODE_FIELD_MAPPING, BARCODE_LABEL_DESIGN, BARCODE_DEFAULT_PRINTER_SIZE (defaults UNK) | OBS D/KMP |
| Scanning in txns | SETTING_BARCODE_SCANNING_ENABLED ('Barcode Scan', default 0); SETTING_DIRECT_BARCODE_SCANNING_MODE_ENABLED ('Direct Barcode Scan'); SETTING_BARCODE_SCANNER_TYPE ('Barcode Scanner Type', default 0/1 variant; values UNK); serial picker 'Scan code/serial' | OBS D, UTIL, FORM |

---

### 8. Excel import (IMP + BIZ ItemFieldValidators)
- UI: 'Import Items From Excel File', steps, 'Download Sample', xlsx/xls, 'Select Excel Sheet to Import', grids 'Primary Errors'/'Batch Errors', 'Import N Valid Items', 'See N Items with Error'. Blank sheet → "Please download the template excel file and enter data to continue." OBS IMP.
- Item columns (header → rule): Item name* (required: IMPORT_ITEM_NAME_EMPTY), Item code, Description, Category, HSN (positive int else "Only numbers/ numeric digits are allowed in HSN."), Default MRP (+ve), Disc % on MRP for Sale Price (+ve ≤ MAX), Sale price (+ve), Purchase price (+ve), Wholesale price (+ve), Minimum wholesale quantity (+ve), Disc % on mrp for wholesale price, Discount Type ('discount %'/'discount percent(age)' → %, else amount), Sale Discount, Opening stock quantity (alias current stock…; ≥0), Minimum stock quantity (alias min stock…), Item Location, Tax Rate, Inclusive Of Tax ('inclusive'/'y' → Inclusive else Exclusive), Base Unit (x), Secondary Unit (y), Conversion Rate (n) (x = ny). Headers matched case-insensitive. OBS BIZ.
- Batch sheet: Item name*, Batch No, Model No, Size, Mfg date, Exp date, Opening stock quantity, MRP. OBS BIZ.
- Other errors: duplicate name/code (IMPORT_ITEM_NAME_DUPLICATE / IMPORT_ITEM_CODE_DUPLICATE), secondary unit needs base+rate, base≠secondary, date formats dd/mm/yyyy or mm/yyyy, batch missing, note on batch vs item opening qty. OBS CONST.

### 9. Bulk update items (BULK)
- Two modes: in-grid tabs 'Pricing' / 'Stock' / 'Item Information', and 'Update Items via Excel' (download current list, edit, re-upload, map rows). OBS BULK.
- Pricing cols: ITEM NAME*, CATEGORY, ITEM HSN, PURCHASE PRICE, TAX TYPE, MRP, DISCOUNT ON MRP FOR SALE (%), DISCOUNT ON MRP FOR WHOLESALE (%), WHOLESALE PRICE, TAX TYPE, MIN. WHOLESALE QTY, SALE PRICE, TAX TYPE, DISCOUNT ON SALE PRICE, DISCOUNT TYPE, TAX RATE, ADDITIONAL CESS PER UNIT. Item Information: ITEM NAME*, CATEGORY, ITEM HSN, ITEM CODE, DESCRIPTION. Stock: ITEM NAME*, OPENING QUANTITY, AT PRICE, AS OF DATE, CURRENT QUANTITY, MIN. STOCK TO MAINTAIN, LOCATION. OBS BULK.
- Tax-rate change dialog: 'Update Sale price / Purchase Price / MRP according to new tax rates', 'Also Update Batch MRPs'; backup recommended. OBS BULK.
- Rules/errors: "Item code cannot be more than 30 characters."; "Current Quantity cannot go below 0 while negative stock is turned off in settings."; "Current Quantity is not changed. Adjustment quantity should be non-zero." (INF high: current-qty edit creates adjustment); 'Discount type must be Percentage or Amount.'; 'Tax type must be Included or Excluded.'; 'Enter an existing category.'; 'Enter each category only once.' (INF: multi-category cell); 'Select an existing tax rate.'; "This field is not applicable to service items."; stale-file checks ("This file is outdated", "...downloaded with different item settings."). OBS BULK.

### 10. Item library
- 'Import From Vyapar Library': filter by industry/category/brand, search, 'Edit Price', 'Add'; data from Firestore collections Item-library / Category-industry-mapping / brand-category-mapping; ITEM_LIMIT 25, BRAND_LIMIT 100, max 10 brands selected. Imported items: no code, type INVENTORY, tax = 'GST@x%' (or matching rate), sale price tax INCLUSIVE, unit matched by name/short name. OBS LIB, CONST, BIZ.

---

### 11. Item-related settings (key → db key → default)
Defaults from KMP default switch (see D.md caveat: some keys return A for new company vs B otherwise; shown "A/B"). Labels from SET (D_settings_help.tsv).
| SETTING_* | DB key | Default | UI label | Tag |
|---|---|---|---|---|
| ITEM_ENABLED | VYAPAR.ITEMENABLED | 1 | Enable Item | OBS D |
| ITEM_TYPE | VYAPAR.ITEMTYPE | 3 (product+service; 1 product, 2 service) | What do you sell? | OBS D, CONST |
| STOCK_ENABLED | VYAPAR.STOCKENABLED | 1 | Stock Maintenance | OBS D |
| ITEM_CATEGORY | VYAPAR.ITEMCATEGORY | 1 | Item Category | OBS D |
| IS_ITEM_UNIT_ENABLED | VYAPAR.ITEMUNITENABLED | 1 | (units) | OBS D |
| IS_ITEM_DEFAULT_UNIT_ENABLED (+PRIMARY/SECONDARY/MAPPING ids) | VYAPAR.ITEMDEFAULTUNIT* | 0/'' | Default Unit | OBS D |
| PARTY_ITEM_RATE | VYAPAR.PARTYWISEITEMRATE | 0 | Party Wise Item Rate | OBS D |
| ENABLE_ITEM_DESCRIPTION / ITEM_DESCRIPTION_VALUE | VYAPAR.ITEMDESCRIPTIONENABLED / ...VALUE | 0 / 'Description' | Description | OBS D |
| HSN_SAC_ENABLED | VYAPAR.HSNSACENABLED | India?1:0 (INF g6w=isIndia, per D) | Enable HSN/SAC Code | OBS D |
| ITEMWISE_TAX_ENABLED / ITEMWISE_DISCOUNT_ENABLED | VYAPAR.ITEMWISE* | 0 | Item wise Tax / Item wise Discount | OBS D |
| ENABLE_ADDITIONAL_CESS_ON_ITEM | VYAPAR.ADDITIONALCESSONITEMENABLED | 0 | Additional Cess On Item | OBS D |
| ITEM_MAIN_MRP / ITEM_MRP_VALUE | VYAPAR.ITEMMAINMRP / ITEMMRPVALUE | 0 / 'MRP' | MRP | OBS D |
| ITEM_CALCULATE_SALE_FROM_MRP_AND_DISCOUNT | VYAPAR.ITEMCALCULATESALEFROMMRPANDDISCOUNT | 0 | Calculate Sale Price From MRP & Disc. | OBS D |
| ENABLE_ITEM_MRP | VYAPAR.ITEMMRPENABLED | 0 | Use MRP for Batch Tracking | OBS D |
| MRP_TAX_ENABLED | mrp_based_tax_enabled | '' (not in switch) | Calculate Tax based on MRP | OBS D |
| DISCOUNT_ON_MRP_ENABLED | VYAPAR.DISCOUNT_ON_MRP_ENABLED | 0/'' | — | OBS D |
| WHOLESALE_PRICE | VYAPAR.WHOLESALEPRICE | 0 | Wholesale Price | OBS D |
| TXN_WHOLESALE_PRICING_OPTION (=POS_WHOLESALE_PRICING_TOGGLE) | VYAPAR.POSWHOLESALEPRICINGTOGGLE | null/'' | wholesale toggle in billing | OBS D |
| ENABLE_ITEM_BATCH_NUMBER / EXPIRY_DATE / MANUFACTURING_DATE / MODEL_NUMBER / SIZE / COUNT | VYAPAR.ITEM*ENABLED | 0 | Batch No. / Exp Date / Mfg Date / Model No./ IMEI / Size / Count | OBS D |
| *_VALUE labels | | 'Batch No.', 'Exp. Date', 'Mfg. Date', 'Model No.', 'Size', 'Count' | | OBS D |
| EXPIRY_DATE_TYPE / MANUFACTURING_DATE_TYPE | VYAPAR.ITEMEXPIRYDATETYPE / ...MANUFACTURINGDATETYPE | 2 / 1 | INF (med): 2=mm/yyyy, 1=dd/mm/yyyy; alt reversed | OBS D |
| ITEM_SERIAL_TRACKING_ENABLED / SERIAL_NUMBER_HEADER | VYAPAR.ITEM_SERIAL_TRACKING_ENABLED / SERIALNUMBERHEADER | null/0 / 'Serial No.' | Serial no. tracking | OBS D |
| ITEM_CUSTOM_FIELDS | VYAPAR.ITEMCUSTOMFIELDS | JSON (§4) | Item Custom Fields | OBS D |
| ITEM_MANUFACTURE_ENABLED | VYAPAR.MANUFACTURINGENABLED | 0 | Manufacturing | OBS D |
| SHOW_LOW_STOCK_DIALOG | VYAPAR.SETTING_SHOW_LOW_STOCK_DIALOG | 1 | Show Low Stock Dialog | OBS D |
| PREVENT_NEGATIVE_STOCK_SALE | VYAPAR.PREVENTNEGATIVESTOCKSALE | 0/'' | Stop Sale on Negative Stock | OBS D |
| BLOCK_INSTANT_ITEM_CREATION | VYAPAR.BLOCKINSTANTITEMCREATION | 0/'' | Block New Items from Txn Form | OBS D |
| BARCODE_SCANNING_ENABLED | VYAPAR.BARCODESCANNINGENABLED | 0 | Barcode Scan | OBS D |
| UPDATE_SALEPRICE_FROM_TXN_ENABLED | VYAPAR.UPDATESALEPRICEFROMTXNENABLED | 0 | Update Sale Price from Transaction | OBS D |
| SHOW_ITEM_CODE / CATEGORY / HSN_SAC_CODE_IN_LINE_ITEM | VYAPAR.SHOW_ITEM_*_IN_LINE_ITEM | 0/'' | — | OBS D |
| SHOW_PURCHASE_PRICE_IN_ITEM_DROP_DOWN | VYAPAR.SHOWPURCHASEPRICE | 1 | Display Purchase Price of Items | OBS D |
| FREE_QTY_ENABLED | VYAPAR.FREEQTYENABLED | 0 | Free Item Quantity | OBS D |
| STORE_MANAGEMENT_ENABLED | VYAPAR.STORE_MANAGEMENT_AND_STOCK_TRANSFER_ENABLED | 0 | — | OBS D |
| QUANTITY_DECIMAL | VYAPAR.QUANTITYDECIMALNUMBER | 2 | Quantity (upto Decimal Places) | OBS D |
| 'batchTracking' (UI-only toggle) | — | — | Batch tracking | OBS D |
- Wholesale and some features are license-tiered (isFeatureAllowed(FEATURE_LIST_ID_MAP.SETTING_ITEM_WHOLE_SALE_PRICE), LicenseIcon). OBS FORM.
- Item Table Customization (print item table): columns Item Name, Item Code, Unit Of Measurement, Taxable Price/Unit, Final Price/Unit, Discount Percent, Additional Cess, Taxable Amount, Total Amount, Item Serial Number; "Drag and Drop Columns to Re-Order". OBS settings-ItemTableCustomization.

### 12. Gaps (UNK)
- Default As-Of date value; barcode scanner type enum values; HSN-triggered MRP-tax prompt condition; per-field max lengths for description/ICF in UI (DB: description 256, ICF none); full performItemPersist flow (stock adjustment creation details); default category behaviour for new items when category on.

---

## Part B — Stock quantity and movements

Tags: OBS = literal seen (bundle cited, short name); INF = inference (confidence + alternative); UNK = not found.
Bundle short names: POS = components-…POSBannerEDC…9e9463 (item/adjust/manufacture UI); BIZ = bizLogic…db3159; DAL = dbManager…AuditTrailsDAL…d32572; QG = dbManager…QueryGenerator…52c9b3; CL = dbManager…creditLineDAL…27e00c; CACHE = caches…d9b725; KMP = kmp-shared-core…df7dcc; CONST = constants…d137ef; SPC = salePurchaseContainer…8fc74e; ST = uijsx store-management_stock-transfer; ERR = scratchpad errmap.txt (ERROR_* key → text); DT = findings/D_table.md / D_settings_help.tsv (earlier agent).

### 1. Txn / adjustment type ids relevant to stock (OBS KMP)
| id | const | stock effect (global item_stock_quantity) |
|---|---|---|
| 10 | ADJ_OPENING | + (BIZ updatItemStockQuantity) |
| 11 | ADJ_ADD | + |
| 12 | ADJ_REDUCE | − |
| 52 | ADJ_MANUFACTURE | + (finished good) |
| 53 | ADJ_CONSUMPTION | − (raw material) |
| 62/63/64 | ADJ_OPENING_FA / APPRECIATE / DEPRECIATE | FA only (+/+/−) |
| 72 | ADJ_MANUFACTURE_CHALLAN | none (excluded from stock update, BIZ addItemAdjustment) |
| 73 | ADJ_CONSUMPTION_CHALLAN | none; counted as **reserved** |
| 1 SALE, 23 PURCHASE_RETURN, 60 SALE_FA | − (qty+free) |
| 2 PURCHASE, 21 SALE_RETURN, 61 PURCHASE_FA | + (qty+free) |
| 24 SALE_ORDER, 30 DELIVERY_CHALLAN | no stock change; reserved |
| 28 PO, 27 ESTIMATE, 83 PROFORMA | none |
| 65 CANCELLED_SALE | stock reset to DB value (re-read) |
| 66 STOCK_TRANSFER | store-level only (store_transactions) |
| 70 JOB_WORK_OUT_CHALLAN | via ADJ 72/73 (no stock; 73 reserved) |
| 71 JOB_WORK_OUT ("Purchase Bill (Job Work)") | via ADJ 52/53 (stock moves) |
Sources: BIZ `ItemLogic.updateItemStockQuantity` switch (sale −, purchase/sale-return +, purchase-return −, DC/SO → `reservedQty += qty`, PO/estimate/proforma no-op, FA ±, cancelled sale = DB qty); BIZ `updatItemStockQuantity` (adj types). Line items pass `getTotalQuantityIncludingFreeQuantity()` (OBS BIZ ~201841) → **free qty moves stock**.

### 2. DB schema (OBS KMP create-table strings)
- `kb_items`: `item_stock_quantity double default 0`, `item_min_stock_quantity double default 0`, `item_location varchar(256)`, `item_stock_value double default 0`, `base_unit_id`, `secondary_unit_id`, `unit_mapping_id`, `item_ist_type` (batch/serial), `item_type` (1 inventory…), `item_catalogue_stock_status`. **No reserved-qty column** (reserved computed, §3).
- `kb_item_adjustments`: item_adj_id, item_adj_item_id, item_adj_type, item_adj_quantity, item_adj_date, item_adj_description(1024), item_adj_date_created/modified, `item_adj_atprice double default -1`, item_adj_ist_id, item_adj_is_serialized, item_adj_unit_id, item_adj_unit_mapping_id, item_adj_ist_type, `item_adj_mfg_adj_id` (self-FK: consumption rows → manufacture row), `store_id` (FK stores), `item_adj_txn_id` (FK kb_transactions, job work), `trip_id` (van).
- `kb_item_stock_tracking` (batches/serial IST): ist_batch_number, ist_serial_number, ist_mrp, ist_expiry_date, ist_manufacturing_date, ist_size, ist_item_id, ist_current_quantity, ist_opening_quantity, ist_type.
- `kb_adjustment_ist_mapping`: ist_id, adjustment_id, qty. `kb_serial_details` (serial_current_quantity), `kb_serial_mapping` (serial→lineitem or →adj).
- `kb_lineitems`: quantity, `lineitem_free_quantity`, lineitem_unit_id, lineitem_unit_mapping_id, lineitem_ist_id, batch/expiry/mfg/serial/size/count, lineitem_fa_cost_price. **No store column** (store on txn).
- `kb_transactions.store_id` (FK stores).
- `stores`: id, type, name (UNIQUE NOCASE), phone_number, email, gstin, pincode, address, created/modified, additional_details.
- `store_transactions`: id, from_store_id, to_store_id, txn_date, created_date, created_by, sub_type. `store_line_items`: id, store_txn_id (cascade), item_id, quantity.
- `item_def_assembly` (BOM): assembled_item_id, def_assembly_item_id, def_assembly_item_qty, unit_id, unit_mapping_id.
- `item_def_assembly_additional_costs`: assembled_item_id, def_assembly_payment_type, def_assembly_ac_1..5.
- `item_mfg_assembly_additional_costs`: mfg_adj_id (FK adj), mfg_assembly_payment_type, payment_ref_no, mfg_assembly_ac_1..5, mfg_txn_id.
- `kb_item_units_mapping`: base_unit_id, secondary_unit_id, conversion_rate.
- No per-store stock table. Per-store qty computed in memory (§5). (OBS: absence in DB_TABLE_* list, KMP.)

### 3. Quantity model
- **Stock qty** = `kb_items.item_stock_quantity`, updated incrementally on each save (OBS BIZ). Stored in **base (primary) unit**.
- **Reserved qty** (OBS DAL `getReservedQtyForItems`, loaded into item cache `setReservedQuantity`):
  - open Delivery Challans (status ≠ ORDER_COMPLETE): Σ(qty+free)
  - + open Job-Work-Out challans: Σ ADJ_CONSUMPTION_CHALLAN qty
  - + open Sale Orders: per SO/item max(SO qty+free − qty+free of linked Sales, 0)
- **Available** = stock − reserved (OBS BIZ `getAvailableQuantity`). UI labels: "Stock Quantity", "Reserved Quantity", "Available Quantity for Sale" (OBS StockSummaryReportController / StockSummaryReport_tsx).
- **Opening stock**: item form Stock tab fields "Opening Quantity", "At Price", "As Of Date", "Min Stock To Maintain", "Location" (OBS POS ~1700845). Saved as ADJ_OPENING row (INF high; `ERROR_OPENING_STOCK_ADJ_TXN_UPDATE_SUCCESS` "Opening stock adjustment transaction updated successfully", ERR). Tooltip (FA form): "The average price (without tax) at which you bought the opening stock." (OBS POS).
- **Secondary unit**: qty entered in secondary unit is divided by conversion_rate before save; at-price multiplied (OBS POS adjustment onSave). Display `formatStockQuantity` → "N <primary> M <secondary>" (fraction × rate) (OBS utilities stock-unit-display).
- **Free qty**: counted in stock and reserved (OBS above). Setting `SETTING_FREE_QTY_ENABLED` / `VYAPAR.FREEQTYENABLED` "Free Item Quantity", default '0' (DT).
- Stock maintenance master switch: `SETTING_STOCK_ENABLED` / `VYAPAR.STOCKENABLED` "Stock Maintenance", default '1' (DT, CACHE `getStockEnabled`).

### 4. Stock adjustment dialog (OBS POS ~1383000–1410000)
| Element | Detail |
|---|---|
| Title | "Stock Adjustment" / "Edit Stock Adjustment" |
| Toggle | "Add Stock" ↔ "Reduce Stock" (ADJ_ADD/ADJ_REDUCE) |
| Item Name | read-only |
| Store dropdown | only if store mgmt on; excludes "All"; main store tagged; default = store selected on Items page else main store; edit keeps original store |
| Adjustment Date | dd/mm/yy; invalid → today |
| Batch grid / Serial list | when item tracks batch/serial; reduce shows checkbox "Show out of stock batches" |
| Total Qty | numeric filter |
| Unit | dropdown if item units on; locked to primary for serials |
| At Price | amount filter (stored `item_adj_atprice`, default −1 = unset) |
| Details | free text (description) |
| Save | Ctrl+S |
Validations / messages:
- No URP add/modify on ITEM_STOCK → ERROR_URP_ACCESS_ERROR.
- qty ≤ 0 or "." → "Adjustment quantity should be greater than 0." (ERROR_ITEM_ADJ_QUANTITY_EMPTY).
- Total < selected batch/serial qty → auto-raised: "Entered total quantity is updated because it cannot be less than the batches|serials selected."
- Serial: "Selected unit changed to primary unit because serials can only be tracked in terms of primary unit"; "Unit can't be changed because serials can only be tracked in terms of primary unit".
- Date before books-beginning → BBD warning dialog (`shouldShowBBDWarning`) then continue.
- Success/fail: "Item adjustment saved successfully." / "Failed to save the item adjustment…", update/delete variants, "Stock adjustment has been successfully deleted!" (ERR).
- **No negative-stock check on Reduce** (INF med: none seen in onSave; alt: check deeper in BIZ not found).

### 5. Multi-store / godown
- Setting `SETTING_STORE_MANAGEMENT_ENABLED` = `VYAPAR.STORE_MANAGEMENT_AND_STOCK_TRANSFER_ENABLED`; effective only if Items setting also on (OBS CACHE `isStoreManagementAndStockTransferEnabled`).
- Wording: "Godown" for India/Gulf, else "Store" (OBS CACHE `getStoreString`); full string set in CONST `StoreMngmtTxt` (e.g. "Godown management & Stock transfer", "Main Godown", "All Godowns", "The main godown will be your company…cannot be changed").
- Store types (OBS CONST): 1 MAIN_STORE, 2 Godown, 3 Retail Store, 4 Wholesale Store, 5 Assembly Plant, 6 Others, 7 Van Store. ALL_STORES_ID=0. Store fields: name (<50 chars, unique "This name already exists!"), type, phone/email (one required "Please enter phone or email address"), GSTIN, pincode, address.
- Per-store qty (OBS BIZ `getStoreItemDetailMappingCache`): aggregated in memory from store_transactions (from −, to +), adjustments by `store_id` (opening/add/manufacture +; reduce/consumption −; consumption-challan → reserved), line items by txn `store_id` (sale/purchase-return −; purchase/sale-return +; SO/DC → reserved). Uses lineitem quantity (free qty inclusion UNK there). Job work line items not in this list (INF med).
- Legacy/NULL `store_id` rows count toward **main store** (OBS CL expected-stock query: `store_id = main OR store_id IS NULL`).
- Txn store default: last used per direction — `SETTING_LAST_USED_STORE_ID_ON_INWARD_TXN` (purchase, PO, purchase return) / `…_OUTWARD_TXN` (sale, SO, estimate, DC, sale return) (OBS SPC `getLastUsedStoreIdForTxnType`).
- Manufacturing cache update always uses main store (OBS POS ~1468000) → INF high: manufacture/consumption post to main store.
- Stock transfer form (OBS ST + CONST): From store, To store, "Transfer Date", item picker (cols ITEMS / STOCK / UNIT), "Quantity To Transfer", grid "ITEM CODE / ITEM NAME / AVAILABLE QTY / quantity", footer "Total no of Items", "Total Quantity", Save (Ctrl+S), barcode add. Available = store stock − store reserved.
  - Errors: "Please enter To Godown/Store."; qty empty/0/negative → "Quantity for all items cannot be zero, negative or empty"; invalid date → ERROR_INVALID_DATE; URP `canAddStockTransfer`. Success "Items Transferred Successfully"; fail "Items Transfer Failed".
  - Low/insufficient check (if Show Low Stock Dialog on): "Confirm" popup — "Your stock for following items is not sufficient to fulfil this Transfer. Do you want to continue?" / min-stock / mixed variants; item list truncated 80 chars; checkbox writes SETTING_SHOW_LOW_STOCK_DIALOG. **Warn only, not block** (OBS).
  - Services: "No products found in inventory for stock transfer. Services cannot be transferred."
  - Sub types: 0 regular, 1 OPENING_STOCK_TRANSFERS, 2 TRIP_CLOSE_RETURN (van).
  - Listing: filters date range + store, Excel/Print, share (Email/WhatsApp/SMS), delete ("Are you sure you want to delete this transaction?"; van trip warning). Print "Stock Transfer Details" (SNo., Date, Number of Items, Transferred Quantity).
  - Disabling: "Disabling stock transfer will revert all existing stock transfers to the company's stock. Stock transfer history will be retained…".

### 6. Negative stock
- Setting `SETTING_PREVENT_NEGATIVE_STOCK_SALE` / `VYAPAR.PREVENTNEGATIVESTOCKSALE`, label "Stop Sale on Negative Stock": "stops all users of the company to create a sale if any item is becoming less than 0 quantity after the sale." Default '0' (DT).
- Check (OBS SPC `checkInventoryAvailability` + save flow): applies **only to TXN_TYPE_SALE** with stock enabled; per item (merged duplicate rows, unit-converted, qty+free) final = available(store-level if store mgmt) − qty (+ old qty on edit/convert when same store). Final < −0.000001 → block toast **"Item Unavailable" / "A few item quantities are not available in your stock. Please update them to save this sale"**. Services skipped.
- Setting off: sale saves; event TXN_SAVED_WITH_NEGATIVE_STOCK logged.
- Other txns / adjustments / transfers: no block (INF med).

### 7. Low stock
- `item_min_stock_quantity` ("Min Stock To Maintain").
- Txn warning: `SETTING_SHOW_LOW_STOCK_DIALOG` "Show Low Stock Dialog", default '1' (DT). On Sale, Sale Order, Delivery Challan: item flagged if final available < min stock. Messages (OBS SPC): "Your stock for following item(s) is not sufficient to fulfil this sale." / "Stock for the following items is going to become less than the specificed Minimum Stock Quantity." / "Some items will have minimum stock / insufficient quantity after this transaction." Modal "Low Stock", "Do not show next time.", "Do you want to continue ?", Yes/No (OBS van-sales/lite-sale consts).
- Low Stock Summary report (OBS LowStockSummaryReportController): inventory items with stock ≤ min stock; store filter; "Show items in stock" option drops stock ≤0; cols Item Code, Item Name, ICF, Category, Unit, Minimum Stock Quantity, Stock Quantity, Stock Value. Uses stock qty, not available (INF high).
- Item cache `getLowStockItemList`: stock ≤ min AND active, sorted by stock (OBS CACHE). Dashboard card "Low Stocks Items" / "View Items Low on Stock"; "Expiring Stocks" card (OBS Dashboard).
- Reorder qty / reorder alerts / notifications: UNK (only AI-assistant prompt text in Index1).

### 8. Valuation
- `item_stock_value` recomputed on every stock change (OBS BIZ `updateItemStockValue`).
- Method = **FIFO-style**: remaining qty valued against most recent inflows first (query `order by txn_date desc, txn_id desc` over purchases (type 2), ADJ_ADD, ADJ_MANUFACTURE, ADJ_OPENING) (OBS QG/CL `getQueryForPuchaseLineItemList`, DAL `getPurchaseLineItemList`). Per-unit cost = line total/(qty+free). Adjustment with at-price <0 (unset) takes cost of nearest earlier purchase; leftover qty → oldest purchase rate, or item purchase price if no purchases; stock ≤0 → value 0.
- Tax treatment: `SETTING_STOCK_CALCULATION_USE_TAX_CALCULATION` (`STOCKCALCULATIONUSETAX`, default on): applies txn discount %, adds tax if ITC ineligible, removes line tax+cess if ITC eligible (OBS DAL). UI label UNK.
- Average cost / weighted-average option: UNK (not found). Last-price option: UNK.
- Manufacturing raw material cost via `getPurchasePriceForManufacturingRawMaterials` (stock on date + purchase lists; flag `shouldFetchFifoPurchasePrice`) (OBS DAL/BIZ) → INF high FIFO cost.

### 9. Manufacturing / BOM
- Setting `SETTING_ITEM_MANUFACTURE_ENABLED` / `VYAPAR.MANUFACTURINGENABLED` "Manufacturing" (DT). Disable blocked: "You already have manufacturing transactions, this setting cannot be disabled." Gate: "To proceed, please enable \"Manufacturing\" in settings." (ERR).
- Default BOM per item (`item_def_assembly`), default additional costs.
- Manufacture form (OBS POS ~1462000–1484000): "Manufacturing" header, "Manufactured Quantity", batch/serial data, date, raw material grid ("Item Name", "In Stock", qty, unit, price/estimated cost), "Add Row", "Add Additional Cost", additional cost grid with payment type + "Reference No.", "TOTAL:", footer "Total Estimated Cost (Raw Material + Additional Cost) = ", buttons Update/Manufacture, attachments.
- Additional cost types (OBS CONST/AgGrid): 1 "Labour Cost", 2 "Electricity Cost", 3 "Packaging Charge", 4 "Logistics Cost", 5 "Other Charges" → ac_1..ac_5. Max rows = 5.
- Stock effect: one ADJ_MANUFACTURE (+qty finished) + one ADJ_CONSUMPTION per raw material (−qty, `item_adj_mfg_adj_id` → manufacture row) (OBS BIZ fetchRawMaterials/getConsumedAdjustmentsForMfgAdjId).
- Finished-good at-price = (Σ raw material cost + Σ additional cost + jobWorkCharge) / qty (OBS BIZ ManufacturingAssembly.create).
- Validations (ERR/BIZ): qty ≤0 → "Manufacturing quantity cannot be zero. Please enter some quantity."; "At least one raw material or additional cost should be added…"; raw material = service → "Raw Material can't…"; duplicate → "Raw material already exist in the assembly…"; same as product → "Raw material cannot be same as the item being assembled…"; unknown name → "The raw material name entered does not exist"; "Please fix issues on the form first."; product→service blocked if used as raw material.
- Report "Manufacturing Consumption": tabs Manufacture Report / Consumption Report, cols ITEM NAME, QTY MANUFACTURED / QTY CONSUMED, Total Qty, Excel/print (OBS reports bundle).

### 10. Job work
- 70 "Job Work Out (Challan)": ManufacturingAssembly with ADJ_MANUFACTURE_CHALLAN (72) + ADJ_CONSUMPTION_CHALLAN (73); no stock change; 73 qty counted as reserved while challan open (OBS BIZ/DAL).
- 71 "Purchase Bill (Job Work)": ADJ_MANUFACTURE/ADJ_CONSUMPTION → stock moves; jobWorkCharge in unit cost; party balance + like purchase (OBS BIZ). Messages: "Job work charge cannot be lesser than zero.", "Conversion to Job work out successful", "Job work out challan closed successfully" (ERR).

### 11. Gaps / UNK
- Reorder level / reorder qty field: UNK.
- Average-cost valuation option: UNK.
- Negative-stock check for reduce adjustment / DC / SO: not found.
- Store-level treatment of free qty and job work: UNK.
- UI label for stock-value-with-tax setting: UNK.

---

## Part C — Batch, serial, expiry tracking

Tags: OBS = literal seen (bundle cited); INF = inference (confidence + alternative); UNK = not found (not proof of absence).

Bundle short names:
- KMP = default-packages_kmp-shared-core...df7dcc (schema, error-code map)
- CONST = constants-Constants_Accounting_ChartOfAccount...d137ef (also mirrored in constants-...bb5125)
- EDC = components-...POSBannerEDC...9e9463 (item form, batch dialog, serial dialog, stock adjustment)
- SPC = salePurchaseContainer-...PaymentTransaction...8fc74e (sale/purchase form + line item)
- DAL = dbManager-DBManager_DALLayer_AuditTrails...d32572 (SQL read/write helpers)
- BIZ = bizLogic-BizLogic_AccountInfo...db3159
- QGB = dbManager-...QueryGeneratorBatches...b00afa
- SET = settings-UIComponent_jsx_Settings_Settings_jsx...7e75a4
- POS = uijsx-...AddEditFirmDialog...2d3d3a (PoS billing)
- DASH = dashboardPage-UIComponent_jsx_Dashboard_Dashboard_tsx
- RPT-B / RPT-S = reports-...ItemBatchReportComponent_tsx / ItemSerialReportComponent_tsx
- UIC-B / UIC-S = uicontroller-UIControllers_ItemStockTrackingReport_js / SerialNumberReport_js
- HTML-B / HTML-S = printing-ReportHTMLGenerator_ItemStockTrackingReportHTMLGenerator / SerialNumberHTMLGenerator
- Prior work reused: findings/D_kmp_pairs.txt, D_labels.txt, D_settings_help.tsv, D_defaults_switch.txt

### 0. Key concept (important)
- Two separate mechanisms. OBS (KMP schema, EDC item form):
  - **Batch** = row in `kb_item_stock_tracking` holding batch no, "model no", MRP, exp, mfg, size, qty.
  - **Serial** = row in `kb_serial_details` (one serial number per row, qty).
- Per item `item_ist_type`: NORMAL 0, BATCH 1, SERIAL 2. OBS CONST (`{'NORMAL':0,'OPENING':1,'CLOSED':2,'BATCH':1,'SERIAL':2}`).
- In the item form, the Batch and Serial checkboxes cancel each other: one item cannot use both. OBS EDC (`isBatchChecked: field!='isSerialChecked' && v`, and the reverse). A "Clear Tracking" button resets both. OBS EDC.
- Naming trap: setting `SETTING_ENABLE_ITEM_MODEL_NUMBER` maps to key `VYAPAR.ITEMSERIALNUMBERENABLED` (UI label "Model No./ IMEI"). Its value is stored in `ist_serial_number` / `lineitem_serial_number`. Real serial tracking is the separate setting `VYAPAR.ITEM_SERIAL_TRACKING_ENABLED` and uses `kb_serial_details`. OBS D_kmp_pairs, KMP.
- `ist_type` uses OPENING=1 for opening-stock batches (DAL query `COL_IST_TYPE = OPENING`). INF (high): CLOSED=2 is used by close-books. Alternative: BATCH/SERIAL values reused.

### 1. Settings (keys, defaults, labels)
| Const | DB key | Default | UI label / help | Tag |
|---|---|---|---|---|
| (group) 'batchTracking' | — | — | "Batch tracking": "Track items in set of batches with specific batch no. Mfg date, Expiry date etc" | OBS SET |
| SETTING_ENABLE_ITEM_BATCH_NUMBER | VYAPAR.ITEMBATCHNUMBERENABLED | '0' | "Batch No." / "Batch Number of Items." | OBS defaults switch, SET |
| SETTING_ENABLE_ITEM_EXPIRY_DATE | VYAPAR.ITEMEXPIRYDATEENABLED | '0' | "Exp Date" / "Expiry Date of Items." | OBS |
| SETTING_ENABLE_ITEM_MANUFACTURING_DATE | VYAPAR.ITEMMANUFACTURINGDATEENABLED | '0' | "Mfg Date" | OBS |
| SETTING_ENABLE_ITEM_MODEL_NUMBER | VYAPAR.ITEMSERIALNUMBERENABLED | '0' | "Model No./ IMEI" / "Model Number or IMEI of Item." | OBS |
| SETTING_ENABLE_ITEM_SIZE | VYAPAR.ITEMSIZEENABLED | '0' | "Size" | OBS |
| SETTING_ENABLE_ITEM_MRP | VYAPAR.ITEMMRPENABLED | '0' | "Use MRP for Batch Tracking": "Add & manage your inventory with batches having different MRP's." | OBS |
| SETTING_ITEM_MAIN_MRP | VYAPAR.ITEMMAINMRP | '0' | "MRP" (item-level MRP; help mentions batches of different MRPs) | OBS |
| SETTING_ITEM_SERIAL_TRACKING_ENABLED | VYAPAR.ITEM_SERIAL_TRACKING_ENABLED | `equals(x)? null : '0'` | "Serial no. tracking": "Track each item by assigning a unique number to it. (Eg: IMEI no. etc)" | OBS. The condition is UNK (INF: a country or flavour check) |
| SETTING_SERIAL_NUMBER_HEADER | VYAPAR.SERIALNUMBERHEADER | 'Serial No.' | Custom serial label. Used in item form as "<header> Tracking" and in messages | OBS |
| SETTING_ITEM_BATCH_NUMBER_VALUE | VYAPAR.ITEMBATCHNUMBERVALUE | 'Batch No.' | custom label | OBS |
| SETTING_ITEM_EXPIRY_DATE_VALUE | VYAPAR.ITEMEXPIRYDATEVALUE | 'Exp. Date' | custom label | OBS |
| SETTING_ITEM_MANUFACTURING_DATE_VALUE | VYAPAR.ITEMMANUFACTURINGDATEVALUE | 'Mfg. Date' | custom label | OBS |
| SETTING_ITEM_MODEL_NUMBER_VALUE | VYAPAR.ITEMSERIALNUMBERVALUE | 'Model No.' | custom label | OBS |
| SETTING_ITEM_SIZE_VALUE | VYAPAR.ITEMSIZEVALUE | 'Size' | custom label | OBS |
| SETTING_ITEM_MRP_VALUE | VYAPAR.ITEMMRPVALUE | 'MRP' | custom label | OBS |
| SETTING_EXPIRY_DATE_TYPE | VYAPAR.ITEMEXPIRYDATETYPE | '2' (= monthYear, MM/yyyy) | date-format picker on Exp Date row | OBS defaults switch + CONST `dateMonthYear:'1', monthYear:'2'` |
| SETTING_MANUFACTURING_DATE_TYPE | VYAPAR.ITEMMANUFACTURINGDATETYPE | '1' (= dateMonthYear, dd/MM/yyyy) | date-format picker on Mfg Date row | OBS |
| SETTING_PRINT_BATCHNO_ENABLED / _ITEMEXPIRYDATE_ / _ITEMMANUFACTURINGDATE_ / _ITEMMRP_ / _ITEMSIZE_ / _ITEMMODELNUMBER_ (→PRINTITEMSERIALNUMBERENABLED) / _IST_SERIAL_TRACKING_SERIAL_NUMBER (→VYAPAR.PRINT_IST_SERIAL_TRACKING_SERIAL_NUMBER) | — | '1' (shared case group) | regular + thermal print toggles | OBS D_labels, defaults switch |
| *_COLUMNRATIO_VALUE (batch, exp, mfg) | — | '0.8'; size '0.7' | print column width | OBS |
- Settings list (SET): batch-field rows in order Batch No., Exp Date (dateFormat), Mfg Date (dateFormat), Model No., Size. Each row has `editValueKey` (label) and `dateFormatKey`. OBS.
- The settings help name for the serial field is "Serial No./ IMEI No. etc". OBS SET.
- Item-form defaults (EDC): `DefaultItemAdditionalFields {BATCH:'Batch No.', EXP_DATE:'Exp. Date', MFG_DATE:'Mfg. Date', MODEL:'Model No.', SIZE:'Size'}`. Tailored onboarding overrides: MODEL → 'Manufacturer Name', SIZE → 'Dosage'. Item-form field id label: 'Batch Field # Name'. OBS EDC.
- Item-form help: "If you have more information to be entered & track items in a set of batches with specific details like Batch no. Mfg date, Expiry date etc you can enable these fields & name them based on your business requirement". OBS EDC.
- Custom tracking fields: only the 5 fixed fields plus MRP can be relabelled. No other custom batch fields were found. Free-form "Item Custom Fields" is a separate feature (SETTING_ITEM_CUSTOM_FIELDS). OBS SET. Arbitrary extra batch fields: UNK.

### 2. DB schema (KMP create-table strings)
- `kb_item_stock_tracking`: ist_id PK, ist_batch_number varchar(30) '', ist_serial_number varchar(30) '' (holds Model No.), ist_mrp double 0, ist_expiry_date datetime null, ist_manufacturing_date datetime null, ist_size varchar(100) '', ist_item_id → items, ist_current_quantity double 0, ist_opening_quantity double 0, ist_type int 0. OBS KMP.
- `kb_serial_details`: serial_id PK, serial_item_id → items, serial_number varchar(256) '', serial_current_quantity double 0. OBS KMP.
- `kb_serial_mapping`: serial_mapping_id PK, serial_mapping_serial_id → serial_details, serial_mapping_lineitem_id → lineitems, serial_mapping_adj_id → item_adjustments. OBS KMP.
- `kb_adjustment_ist_mapping`: adjustment_ist_mapping_id PK, _ist_id → ist, _adjustment_id → item_adj, _qty double. OBS KMP.
- kb_lineitems: lineitem_ist_id (FK → ist), lineitem_mrp, lineitem_batch_number varchar(30), lineitem_expiry_date, lineitem_manufacturing_date, lineitem_serial_number varchar(30), lineitem_size varchar(100), lineitem_is_serialized double 0. OBS KMP.
- kb_items: item_ist_type int null. Item adjustments: item_adj_ist_id, item_adj_is_serialized. OBS KMP.
- No store or godown column on ist or serial tables. OBS (absence in DDL). INF (medium): batch qty is company-wide. Alternative: store split is derived from the store_line_items tables.
- Dates are stored as 'yyyy-mm-dd' (`getDateObj(...,'yyyy-mm-dd','-')`). OBS DAL.
- Batch identity / reuse (`loadISTWithParameters`): match on item_id + lower(batch) + lower(model no) + mrp + exp (or null) + mfg (or null) + lower(size). INF (high): identical details reuse the same batch row instead of creating a new one.
- Batch qty by date (QGB `getSelectQueryForBathesQuantityByDate`): sums lineitem qty (sign by txn type) plus adjustment-mapping qty, grouped by itemId, istId. OBS QGB.
- Audit-trail short keys: bno = batch no, edt = exp date, slno = serial list, isln = item serial list, bnl / edl / snl = labels. OBS CONST.

### 3. Entry flows
#### Item form / opening stock (EDC)
- Checkboxes: "Batch Tracking" and "<SerialHeader> Tracking", which cancel each other, plus "Clear Tracking". Both need URP ITEM_STOCK modify rights, else ERROR_URP_ACCESS_EDIT_ERROR. OBS EDC.
- Opening batches are entered in the "Add Stock - Batches" dialog (txnType ADJ_OPENING), with an "Add Batch" button. Opening serials go in the serial list dialog. OBS EDC.
- Opening-quantity validation. If the item opening qty is below the batch or serial total, the opening qty is raised automatically, with these messages (OBS EDC):
  - "Opening quantity is updated because quantity entered is less than the total quantity of batches."
  - "...less than the number of serials."
- KMP codes ERROR_OPENING_QUANTITY_LESS_THAN_BATCHES / _SERIALS. OBS KMP.
- A batch row counts only if MRP + batch + model + mfg + exp + size are not all blank and qty ≠ 0. OBS EDC.
- Serials must use the primary unit: "Selected unit changed to primary unit because serials can only be tracked in terms of primary unit" and "Unit can't be changed because serials can only be tracked in terms of primary unit". OBS EDC.
- KMP errors (OBS KMP):
  - ERROR_IST_NOT_EDITABLE "This batch cannot be edited/deleted because it is used in transaction."
  - ERROR_IST_CANNOT_BE_ADDED "One or more batch cannot be added since it is already present and being used."
  - ERROR_IST_USED_IN_ITEMADJ "Batch used in item adjustment"
  - Success messages: "Opening batches/serials updated/deleted successfully".
- Implicit switch: if a NORMAL item gets batch details or serials on a line item, its item_ist_type is updated to BATCH or SERIAL on save. OBS BIZ (`setItemISTType` after line-item compare). INF: purchase is the main trigger.

#### Purchase / sale line item (SPC)
- The batch dialog title depends on the txn type, e.g. "Sale Item - Batches", "Purchase Item - Batches", "Sale Return…", "Purchase Return…", "Sale Order…", "Purchase Order…", "Estimate…", "Proforma Invoice…", "<DC header> Item - Batches", "Select Batches" (manufacture / consumption). OBS EDC.
- Sale, SO, DC, Estimate and Proforma map to ADJ_REDUCE. Purchase, PO and Sale Return map to ADJ_ADD. OBS EDC.
- Batch dialog columns (EDC):
  - Shown per enabled setting: MRP, Batch, Model, Mfg, Exp, Size.
  - Always: CURRENT QTY and QTY.
  - Also: "Show out of stock batches" toggle, "Add Batch", and "This row cannot be deleted".
  - Multi-currency note: `batchPopup.mrpBaseCurrencyNote`.
  - Mfg and exp date pickers use MM/yyyy or dd/MM/yyyy per the settings.
- On item select (SPC):
  - Batches are loaded with `getBatchesList`.
  - If exactly 1 batch exists, it is auto-filled into the line (istId, batchNo, mfg, exp, model, size, MRP).
  - For outward types (SALE, SO, EST, PROFORMA, DC): if exactly 1 batch has qty > 0, that one is auto-filled.
  - If more than 1 batch, the batch dialog opens.
  - OBS SPC.
- Each selected batch becomes its own line item (`addItemStockTrackingInLineItem`, then the remaining lines are pushed). OBS SPC.
- FIFO / expiry ordering: **none found**.
  - The batch SELECT has no ORDER BY. INF (high): rows come in ist_id insertion order.
  - No FEFO auto-allocation across batches. Only the single-batch auto-fill exists. OBS DAL `getBatchesList`.
- Outward txns: the query first checks that some batch with current_qty > 0 exists, else it returns an empty list. OBS DAL.
- Sale return / purchase return: the list is limited to batches used in earlier SALE / PURCHASE lines, and to the same party when a party is set. OBS DAL.
- In-row inputs for batchNo / mfgDate / expDate / slNo (model) / size let the user type batch details directly. OBS SPC (`istBatchEnterPressed`, isMfgDatePressed, isExpDatePressed; date format 'dd/mm/yy' vs 'mm/yy').
- Line columns are driven by ARIA keys LINE_ITEM_ARIA_BATCH_NUMBER, _EXPIRY_DATE, _MANUFACTURING_DATE, _MRP, _SERIAL_NUMBERS, _BATCH_SERIAL_NO. OBS SPC.
- Blocked txns: "Items with batch or serial details cannot be added in this transaction." (toastConstants.hasBatchNoSerialNoItem, in Vyapar Network invoice convert). OBS EDC.
- Price-list bulk update: "Also Update Batch MRPs". OBS uijsx BulkUpdateItems.

#### Serial entry / selection (EDC serial dialog, SPC)
- Input "Enter/Scan" with an "Add" button, and an "Enter … Entered" counter. OBS EDC.
- Inward (ADJ_ADD / opening): the typed serial is added. Duplicates are checked case-insensitively with trim inside the dialog list, and rejected with "<SerialHeader> already exist". OBS EDC `addSerialNumber`.
- Outward (ADJ_REDUCE):
  - The in-stock serials list shows with checkboxes. Quantity = count of checked serials.
  - Typing an existing serial checks it. An already-checked one gives "<SerialHeader> already selected".
  - A typed serial not in stock is **added as a new manual serial**, unless return goods (`isReturnGoods`). OBS EDC `checkSerialNumber`.
  - Barcode tool text agrees: "…You can add stock or enter a serial number manually." OBS barcode-generator.
- Empty input: "Please enter <SerialHeader>". OBS EDC.
- DB duplicate rule (`isSerialNumberExist`): same serial_number + same item_id + current_qty > 0. OBS DAL.
  - INF (medium): the same serial is allowed on different items, and again once sold (qty 0).
  - No UI caller of isSerialNumberExist was found. Its usage is UNK.
- Save-time check (SPC): "Quantity entered is less than the number of serials, either increase quantity or delete some serials." It blocks save (`isSerialQuantityMismatch`). OBS SPC.
- Serial dialog on item select:
  - For SERIAL items on outward types, it opens only if serials exist.
  - For inward types it always opens.
  - OBS SPC.
- Global scan ("Scan code/serial"):
  1. Resolves an item code, or a batch by its Model No. (`lower(ist_serial_number)=x`, BATCH items only), or a serial (SERIAL items).
  2. One match: it is added and qty++.
  3. Several matches: the "Select batches/ serials" picker opens.
  - OBS EDC, DAL.

#### Stock adjustment (EDC)
- "Stock Adjustment" / "Add Stock" / "Reduce Stock" dialog with batchList / serialList.
- Rows are stored in kb_adjustment_ist_mapping and kb_serial_mapping.
- Message: "Entered total quantity is updated because it cannot be less than the …(batches/serials)". OBS EDC.
- Manufacturing / consumption use "Select Batches". OBS EDC.

### 4. Expiry handling
- **Expired-items confirm on save** (SPC sale/purchase form and POS):
  - `checkExpiredItems(lineItems)` collects lines whose `expDate` is past.
  - Dialog: "The following item(s) have passed their expiration date:", then the item name and exp date list, then "Do you want to continue?". Buttons Yes / No.
  - Has a don't-show-again option (settingKey). OBS CONST EXPIRED_ITEMS_DIALOG_HEADER / _FOOTER, SPC, POS.
- Expired rule (OBS SPC):
  - MM/yyyy format: expired if exp year < current year, or same year and month < current month. A batch expiring this month is not expired.
  - dd/mm/yyyy format: expired if exp ≤ today 00:00, so a batch expiring today counts as expired.
- Toggle (OBS CONST/SPC):
  - electron-store key `TransactionsKeys.EXPIRED_ITEMS_DIALOG_ENABLED`, boolean, default true.
  - Not a DB setting.
  - Ticking "don't show" sets it to false.
- Gate: skipped when the company has never created a purchase (`isPurchaseTxnCreated()` = count of purchase txns ≥ 1). OBS SPC, DAL.
- INF (medium): the check is not limited by txn type in that save path, unlike the low-stock dialog which is gated to SALE / SO / DC. Alternative: other txn types skip it upstream.
- Hard block on selling expired stock: **not found** (UNK). Only the warn-and-continue dialog was seen.
- Near-expiry warning in the sale form: **not found** (UNK).
- Dashboard card "Expiring Stocks" (DASH):
  - Secondary text "View Soon-to-Expire Items".
  - Filters: In 7 days, In 15 days, In 1 Month, In 3 Months, Expired. Default and minimum is IN_7_DAYS.
  - Shows the top 3 with "see more". The query has LIMIT 4.
  - Click opens ItemStockTrackingReport.html. OBS DASH.
  - SQL `getExpiringStocks`: ist ⨝ items where active=1, ist_current_quantity > 0, exp within range, ORDER BY ist_expiry_date. OBS DAL.
- AI assistant tool `STOCK_BATCHES` (UIComponent__Index1.js): args itemId, batchNumber, stock (in_stock / all), expiryFrom / expiryTo, mfgFrom / mfgTo. Columns include Batch no., Model no., MRP… Its eval prompt: "Total stock value leaving out expired batches and zero stock." OBS Index1.
- Van sales: a separate "Damaged/Expired Qty" (" marked as damaged/expired. "). OBS features_van-sales. Not IST.
- "BBD warning" (`shouldShowBBDWarning`) is a txn-date warning, not about expiry. OBS EDC / SPC. INF (high): "books/backup-before-date".

### 5. Reports
#### Item Batch Report (ItemStockTrackingReport.html; RPT-B, UIC-B, HTML-B)
- Names: "Item Batch Report". Key `ITEM_BATCH_REPORT` maps to 'ItemStockTrackingReport.html'. OBS CONST.
- Data: `getAllItemStockTrackingDataForReport`, which selects every ist row where any of batch / model / mrp / exp / mfg / size is non-empty. OBS DAL.
- Columns (OBS UIC-B / HTML-B):
  - Item Name (12%).
  - Then, each only if its setting is on, with the custom label: Batch No., Model No., MRP, Exp. Date, Mfg. Date, Size.
  - Current Quantity (11%).
  - Dates are shown in m/y or d/m/y per the settings.
- Filters (OBS RPT-B, UIC-B):
  - Text: Item name, batch no, model / serial no, size.
  - Mfg date range and Exp date range (From / To; month-year inputs when the format is MM/yy).
  - Checkboxes "Show only items in stock" and "Show Inactive Items".
- Sort: item name ascending, then current qty descending. OBS UIC-B.
- Export: "Excel Export" (column widths 40 / 30 / 30) and "Print & Share" (PDF). Print options: "Print item details", "Print description". OBS RPT-B, UIC-B.
- HTML title "Item Batch Report". OBS HTML-B.

#### Item Serial Report (SerialNumberReport.html; RPT-S, UIC-S, HTML-S)
- Names: "Item Serial Report" / "Serial Number Report". Key ITEM_SERIAL_REPORT maps to 'SerialNumberReport.html'. OBS CONST, RPT-S.
- Data: `select * from kb_serial_details`. OBS DAL `getSerialNumberDataForReport`.
- Layout: rows grouped by item, with a collapsible header row (expand / collapse icons). Columns are Serial Number and Quantity. OBS UIC-S.
- Filters: Item name, and "Show only serial numbers in stock" (qty > 0). OBS RPT-S, UIC-S.
- Export: Excel and Print & Share. The HTML title is "Item Serial Report". OBS.
- Movement history per serial (which invoice sold it): **not in this report**. UNK elsewhere. kb_serial_mapping makes it possible.

#### Other related
- Barcode generator:
  - "Select Batch for barcode generation", "Show out of stock batches", "No batches found for this item."
  - "Select Serial No.", "Oops! No serial numbers found in stock…"
  - OBS uijsx barcode-generator.
- Excel item import, batch sheet (OBS uijsx ExcelImport, CONST):
  - Screens and labels: "Batch Details", "View Batch Details", "Batch Errors", "Contains Batch Errors".
  - Validations:
    - IMPORT_ITEM_BATCH_MISSING "Cannot import item stock without providing at least one of the batch details."
    - "Only positive numbers are allowed in MRP."
    - "Valid Format of expiry date is - dd/mm/yyyy | mm/yyyy"
    - "Valid format of manufacturing date is - dd/mm/yyyy | mm/yyyy"
    - "Only positive numbers/ numeric digits are allowed in Opening Stock Quantity."
    - "Primary item details are not available for this item batch"
    - Note: "** If opening quantity in item details is less than the sum of opening quantities at batch level, opening quantity at item level will be replaced with batch quantity."
- Analytics props: Batch_count, Serial_count, Batch_MRP_count, Expiry_date_count, No_of_batches. OBS CONST.

### 6. Unknowns / not found
- FEFO / FIFO auto-pick by expiry: not found (UNK). Only the single-batch auto-fill exists.
- Hard block on expired sale; near-expiry alert at billing: UNK.
- Whether selling more than a batch's qty is blocked: UNK. The global "Prevent negative stock" is item-level (SPC `shouldPreventNegativeStockSale`).
- Batch stock per store: UNK. There is no store column in the IST table.
- Condition for the serial-tracking default (null vs '0'): UNK.
- Licence / plan gating of batch or serial: UNK. An "IST_EXPERIMENT" post-expiry upsell popup exists (Ist_exp_buy_now / Ist_exp_get_demo) (EDC).

---

## Part D — Inventory reports

Scope: stock and item reports. Batch and serial reports are out of scope (another agent covers them).
Tags: **OBS** means the literal was seen (bundle cited in short form). **INF** means inferred (confidence and alternative given). **UNK** means not found, which does not mean it doesn't exist.

Short bundle names:
- `VRC` = uicontroller-UIControllers_ViewReportController_js
- `VRComp` = uijsx-UIComponent_jsx_ViewReportsComponent_tsx
- `DAL` = dbManager-DBManager_DALLayer_AuditTrails_AuditTrailsDAL_ts-...-d32572 (holds SqliteDBReadHelper and DataLoader wrappers)
- `QG` = dbManager-DBManager_SQLite3_DBOpsHelperForDataImport_ts-...-52c9b3 (query generator)
- `CONST` = constants-Constants_Accounting_ChartOfAccount_...-d137ef
- `*Ctl` = uicontroller-UIControllers_<Name>
- `*HTML` = printing-ReportHTMLGenerator_<Name>
- `bizLogic` = bizLogic-BizLogic_AccountInfo_ts-...-db3159
- `e846b2` = components-..._HomeScreenEDCBanner_tsx-com-e846b2 (it also carries the item-category P&L logic and TABLE_CONSTANTS)

---

### 0. Report menu: "Item/ Stock report" section (OBS VRComp)
Menu label and `data-url`, in order:

| Menu label | data-url / route | Visibility rule (OBS VRC) |
|---|---|---|
| Stock summary | StockSummaryReport.html | item enabled AND stock enabled |
| Item Serial Report | SerialNumberReport.html | (out of scope) serial tracking on |
| Item Batch Report | ItemStockTrackingReport.html | (out of scope) any additional item details on |
| Item Report By Party | ItemReportByParty.html | always (INF: no toggle found) |
| Item Wise Profit And Loss | ItemWiseProfitAndLoss.html | always (INF) |
| Item Category Wise Profit And Loss | CategoryWiseProfitAndLoss | always (INF) |
| Low Stock Summary | LowStockSummaryReport.html | item and stock enabled |
| Stock Detail | StockDetailReport.html | item and stock enabled |
| Item Detail | ItemDetailReport.html | item and stock enabled |
| Sale/ Purchase Report By Item Category | ItemCategorySalePurchaseReport.html | item category enabled |
| Stock Summary Report By Item Category | stockSummaryByItemCategory.html | stock enabled AND item category enabled |
| Item Wise Discount | ItemwiseDiscountReport | no toggle found (INF: always shown; alternative: hidden elsewhere) |
| Manufacturing Report | manufacturingReport | isItemManufactureEnabled |
| Consumption Report | consumptionReport | isItemManufactureEnabled |
| Stock Transfer Report (`StoreMngmtTxt.general.stockTransferReports.stockTransfer`) | stockTransferReport | isStoreManagementAndStockTransferEnabled |

Other menu sections, in order (OBS VRComp):
- Transaction report
- Party report
- GST reports
- Item/ Stock report
- Van Sales Report
- Business Status
- Taxes
- Expense report
- Sale/ Purchase Order report
- Other Income report
- Loan Accounts

The "Party Report By Item" entry sits under **Party report**. The "Sale/ Purchase Order Item" entry (OrderItemReport.html) sits under **Sale/ Purchase Order report**, which shows when `isOrderFormEnabled` is on (OBS VRC).

`REPORT_NAME_MAP` (OBS CONST) maps routes to formal names:

| Route | Formal name |
|---|---|
| StockSummaryReport.html | 'Stock Summary Report' |
| ItemReportByParty.html | 'Item Report By Party' |
| ItemWiseProfitAndLoss.html | 'Item Wise Profit and Loss' |
| LowStockSummaryReport.html | 'Low Stock Summary Report' |
| StockDetailReport.html | 'Stock Detail Report' |
| ItemDetailReport.html | 'Item Detail Report' |
| ItemCategorySalePurchaseReport.html | 'Sale Purchase Report By Item Category' |
| stockSummaryByItemCategory.html | 'Stock Summary Report By Item Category' |
| ItemwiseDiscountReport | 'Item Wise Discount Report' |
| manufacturingReport | 'Manufacturing Report' |
| consumptionReport | 'Consumption …' (cut off in the captured excerpt) |
| CategoryWiseProfitAndLoss | 'Item Category Wise Profit and Loss Report' |
| PartyReportByItem | 'Party Report By Item' |

Other constants (OBS CONST):
- Report-type constant names include `ITEM_CATEGORY_WISE_P_L_REPORT: 'Item Category Wise Profit & Loss Report'`.
- `ICFText.eventValues` has stockSummary and lowStockSummary.

Lazy-loaded bundle sets per report are in the VRC switch (OBS). For example, StockSummaryReport.html loads:
- StoreFilterOptions
- ProductDetailsContainer
- ProductServiceDetailsWrapperForReport
- icfReportsFilter
- StockSummaryReport_tsx
- stock-unit-display
- ShareWithCA
- ItemDetail_jsx
- StockSummaryReportController
- StockSummaryReportHTMLGenerator

Common UI pattern (OBS in all jQuery-style reports):
- "Excel Export" and "Print & Share" buttons.
- Print / Excel option dialogs with checkboxes.
- Excel is written with XLSX `aoa_to_sheet` to `report.xlsx`, then `saveExcel`.
- PDF goes through `previewByHTML(getHTMLText…)`.
- Double-clicking a row opens item details (`ProductServiceDetailsWrapperForReport`, title "Item Details").

---

### 1. Stock Summary (StockSummaryReport_tsx, StockSummaryReportCtl, StockSummaryReportHTML)
- **Purpose:** per-item stock quantity and value, now or as of a date. OBS.
- **Columns (screen, OBS Ctl):**
  - Item Name
  - [enabled item custom fields]
  - Sale Price
  - Purchase Price
  - Stock qty
  - Available qty for sale
  - Reserved qty
  - Stock value
- **Print headings (OBS HTML):**
  - Item Name
  - [ICF]
  - Sale Price
  - Purchase Price
  - Stock Quantity
  - Available Quantity for Sale
  - Reserved Quantity
  - Stock Value
  - Footer row "Total". When a store is chosen, the store name is printed (`getStoreString`).
- **Print/Excel option checkboxes (OBS tsx):**
  - Sale price
  - Purchase price
  - Stock quantity
  - Available quantity for sale
  - Reserved quantity
  - Stock value
  - The stock-related boxes are hidden if stock is disabled (OBS Ctl).
- **Filters (OBS tsx/Ctl):**
  - Category select: "All Categories" plus the categories (`#stockSummaryCategoryFilter`, shown if categories are enabled).
  - Store select (`StoreFilterOptions`).
  - "Date filter" checkbox plus a single date (`#itemSummaryFilterDate`, dd/MM/yyyy).
  - "Show items in stock" (`#zeroStockFilter`). When checked, rows with qty ≤ 0.000001 are dropped.
  - "Show Inactive items" (shown only if any item is inactive).
  - "ICF" item-custom-field column selector (ICFReportsFilter).
- **Totals (OBS Ctl):** sums of stock qty, available qty, reserved qty and stock value are shown in the footer.
- **Store rules:**
  - When a specific store is selected, the Stock value column and its print/Excel option are hidden and unchecked (OBS Ctl: `storeId<1` shows them, otherwise hides them).
  - Qty and reserved qty come from `getItemDetailsByStore(storeId,itemId).stockQty/reservedQty` (OBS).
- **Available qty** = stockQty − reservedQty (OBS bizLogic getAvailableQuantity).
- **Data path:**
  - *No date filter:* item cache list (inventory and service items). Qty = item stock qty (or the store qty). Value = `item.getItemStockValue()`, a stored column (`COL_ITEM_STOCK_VALUE`; services return 0, OBS bizLogic). Category filter uses `item.getItemCategoryList().includes(cat)`. Sorted by name, case-insensitive (OBS Ctl).
  - *Date filter on:* `getItemStockSummaryReportData(date, categoryId, showOnlyActive, storeId)` (OBS DAL). This selects inventory-type items (`ITEM_TYPE_INVENTORY`) with optional category join and `is_active=1`, then takes as-of qty from `getItemExpectedData(date, storeId)`.
- **As-of qty formula** (OBS QG getSelectQueryForItemExpectedData): sum over line items with txn_date ≤ date 23:59:59.
  - Sale and Purchase Return count −(qty+free).
  - Purchase and Sale Return count +(qty+free).
  - Plus item adjustments of types OPENING, ADD, MANUFACTURE count +, and REDUCE, CONSUMPTION count −, up to the date.
  - Store filter is `txn_store_id = X`, or for the main store `(= X OR IS NULL)`.
  - When a store is given, stock-transfer lines are applied: −qty if from_store = X, +qty if to_store = X (OBS DAL getItemExpectedData).
  - INF (high): delivery challan, job work and similar types are not in the as-of qty query.
- **Stock value basis** (OBS DAL getItemStockValue(itemId, qty, date)):
  - Walks the item's inward rows (`getPurchaseLineItemList`) newest-first, taking qty from latest purchases until the closing qty is covered. INF (high): this is a FIFO-style "remaining stock = most recent receipts" valuation.
  - Purchase rows use line amount ÷ (qty+free).
  - Adjustment rows of type ADD, OPENING and MANUFACTURE use their at-price. If the at-price is negative, the cost of the nearest earlier purchase is used.
  - Any leftover qty is valued at the oldest purchase in the list, or else at the "first purchase price after date" (`getFirstPurchasePriceAfterDate`).
  - Optional tax handling in purchase cost (OBS DAL getPurchaseLineItemList):
    - Applies when setting `SETTING_STOCK_CALCULATION_USE_TAX_CALCULATION` is on (default true, OBS d9b725 `includeTaxCalculationInStockValue`).
    - Amount is reduced by the txn discount %.
    - Txn-level tax is added when ITC is ineligible.
    - Line tax and cess are subtracted when line ITC is eligible.
  - UI label for that setting: UNK.

### 2. Stock Summary by Item Category (StockSummaryByItemCategory_tsx, stockSummaryByItemCategoryCtl, …HTML)
- **Columns (OBS):** Item Category | Stock quantity | Stock Value. Totals: `#totalStockQuantity` and `#totalStockValue`.
- **Filters:** none seen in the tsx. Ctl references `#firmFilterOptions` (INF: leftover; firm filter not rendered).
- **Data** (OBS DAL getItemCategoryStockList):
  - `SUM(item.stock_quantity)` and `SUM(item.stock_value)` grouped by category, inventory items only, ordered by name.
  - Uses current stored values, with no date filter.
  - INF (high): an item mapped to several categories is counted in each, and uncategorised items are absent.
- **Print title:** "Stock Summary By Item Category Report". Excel export is supported. OBS.

### 3. Stock Detail (StockDetailReport_tsx, StockDetailReportCtl, …HTML)
- **Purpose:** per-item movement over a period. OBS.
- **Columns (OBS Ctl):**
  - Item Name
  - Begining Quantity (sic)
  - Quantity In
  - Purchase Amount
  - Quantity Out
  - Sale Amount
  - [Transfer Quantity, only when a store is selected]
  - Closing Quantity
  - Plus a Total row.
- **Print headings (OBS HTML):** Item Code, Item name, Unit, [Category], Quantity In, Purchase Amount, Quantity Out, … Transfer Quantity. Print is grouped by "Item Category:" headers.
- **Excel:** an "Item Code" / "Category" / "Unit" option (ExcelCustomItemDetails). OBS.
- **Filters:**
  - From/To dates (default first of month to today).
  - "Filter by Item Category" (All Categories).
  - Store.
  - "Show Inactive Items".
- **Formulas (OBS DAL getStockDetailReportData):**
  - *Opening* = before fromDate: (purchase + sale return − sale − purchase return) qty incl. free, ± adjustments. Additions are OPENING, ADD, MANUFACTURE; deductions are REDUCE, CONSUMPTION. Excluded are OPENING_FA, APPRECIATE, DEPRECIATE, MANUFACTURE_CHALLAN, CONSUMPTION_CHALLAN. Store transfers are included when a store is set.
  - *Qty In* = purchase qty+free − purchase-return qty+free, plus adjustments ADD, OPENING, MANUFACTURE.
  - *Qty Out* = sale qty+free − sale-return qty+free, plus adjustments REDUCE, CONSUMPTION.
  - *Purchase Amount* = Σ line total of purchases − purchase returns.
  - *Sale Amount* = Σ line total of sales − sale returns.
  - *Closing* = Opening + In − Out + Transfer (OBS Ctl). Opening and Closing are blanked for service items.
  - Store filter: `store_id = X`, or for the main store `OR IS NULL`.

### 4. Item Detail (ItemDetailReport_tsx, ItemDetailReportCtl, …HTML)
- **Purpose:** day-by-day ledger for one item. OBS.
- **Columns (OBS):** Date | Sale Quantity | Purchase Quantity | Adjustment Quantity | Closing Quantity.
  - Free qty is shown as "+N" after sale and purchase qty (`quantityDoubleToStringWithSignExplicitly`).
  - The first row is "Beginning stock" (forwarded closing before the start date).
- **Filters:**
  - From/To (default this month).
  - "Item name" autocomplete (required; returns empty if no item).
  - "Hide inactive dates" (drops dates with no movement; INF high).
  - Store (StoreFilterOptions).
- **Print/Excel:** title "Item Detail Report" with "Item name:" header. Print options "Print item details" and "Print description". OBS.
- **Calc** (OBS Ctl module `getItemDetailReportObjectList`): running balance = −(sale+saleFree) + (purchase+purchaseFree) + adjustment, per date ascending.

### 5. Low Stock Summary (LowStockSummary_tsx, LowStockSummaryReportCtl, …HTML)
- **Row rule (OBS Ctl):** item shown when all of these hold:
  - inventory type;
  - qty ≤ `itemMinStockQuantity`;
  - passes the category filter;
  - if "Show items in stock" is checked, qty > 0.
- Qty is the store qty when a store is selected. Sorted by name.
- **Screen columns:** Item Name | [ICF] | Stock qty | Stock value. Print adds Minimum Stock Quantity (OBS Ctl/HTML).
- **Print/Excel columns (OBS):** Item Code | Item Name | [ICF] | Category | Unit (if units enabled) | Minimum Stock Quantity | Stock Quantity | Stock Value.
- **Print options:** "Stock quantity", "Stock min. quantity" / "Minimum stock Quantity", "Stock value". Stock value is hidden when a specific store is chosen (OBS Ctl).
- **Filters:** All Categories, Store, "Show items in stock", "Show Inactive Items", ICF selector. OBS.
- **Stock value** = stored `item.getItemStockValue()`. Totals: UNK.

### 6. Item Report By Party (ItemReportByParty_tsx, ItemReportByPartyCtl, …HTML)
- **Purpose:** items traded with one party. OBS.
- **Columns:** Item Name | Sale Quantity | Sale Amount | Purchase Quantity | Purchase Amount, plus a Total row. Free qty is shown as "+N". Print title "Item By Party Report", "Party name:". OBS.
- **Filters:** "Party filter" (name autocomplete; 0 means all, with label 'All parties' in Ctl), Firm ("All Firms", multi-firm only), From/To. No store or category filter (OBS tsx).
- **Calc** (OBS DAL getItemReportByPartyList):
  - Per item, net values: sale = SALE − SALE_RETURN, purchase = PURCHASE − PURCHASE_RETURN.
  - Covers qty, free qty and amount (Σ lineitem total).
  - Ordered by `lower(item_name)`.
- Excel has an "Item Details" option. Ctl also contains a txn-type label list (Sale, Purchase, Payment-In, …), INF unused here.

### 7. Party Report By Item (PartyReportByItemContainer_jsx, PartyReportByItemHTML)
- **Purpose:** parties who bought or sold a given item or category. React and AG-Grid. OBS.
- **Columns:** # | PARTY NAME | SALE QUANTITY | SALE AMOUNT | PURCHASE QUANTITY | PURCHASE AMOUNT. Pinned bottom "Total:" row. Quick-filter search also matches phone number. OBS.
- **Filters (OBS):**
  - Period menu: Today, This Month, Last Month, This Quarter, This Year, Financial Year, Custom; plus From/To.
  - Firm (All Firms).
  - Item ("All Items" or a specific item; "Multiple Items" label).
  - Item Category (All Categories).
  - Store (only if store management is on).
- **Calc** (OBS DAL): same netting as §6, grouped by party. Party type only (`NAME_TYPE_PARTY`). Category join is used only when no specific item is given. Store filter uses main-store-or-NULL logic.
- **Excel:** "Party Report By Item". **Print:** "Party By Item Report", "Item category:". OBS.

### 8. Sale/Purchase Report By Item Category (SalePurchaseReportByItemCategory_tsx, ItemCategorySalePurchaseReportCtl, …HTML)
- **Columns:** Item Category | Sale Quantity | Total Sale Amount | Purchase Quantity | Total Purchase Amount, with totals `#totalSaleQuantity`, `#totalSaleAmt`, `#totalPurchaseQuantity`, `#totalPurchaseAmt`. OBS.
- **Filters:** Firm, "Party name" (optional), From/To. OBS.
- **Calc** (OBS DAL getListForItemCategorySalePurchaseReport plus Ctl): grouped by category and txn type; net values sale − sale return and purchase − purchase return, for qty, free qty and amount.
- **Excel/Print header block:** Party Name / Contact / Email / Address / GSTIN (or TIN) and Duration. Optional "Item Details" Excel sheet (`#ExcelPartyItemDetails`). OBS.

### 9. Item-wise Profit & Loss (ItemWiseProfitAndLoss_tsx, ItemWiseProfitAndLossCtl, …ReportGenerator)
- **Columns (OBS Ctl/HTML):**
  - Item Name
  - Sale Amount
  - Cr. Note / Sale Return Amount
  - Purchase Amount
  - Dr. Note / Purchase Return Amount
  - Opening Stock
  - Closing Stock
  - Tax Receivable
  - Tax Payable
  - Mfg. Cost
  - Consumption Cost
  - Net Profit/Loss
  - Footer "Total Amount:" (`#totalPAndLAmount`).
- **Filters:** From/To, "Items Having Sale" (`#showOnlySale`), "Show Inactive Items", item name autocomplete. A firm chooser is populated, but firm is not passed to the data call (OBS Ctl args: from, to, showOnlySale, onlyActive), so INF: firm is ignored.
- **Formula (OBS bizLogic calculateProfitAndLossAmount):** Net = round(Closing − Opening + (Sale − SaleReturn) − (Purchase − PurchaseReturn) + TaxReceivable − TaxPayable) + ConsumptionCost − MfgCost.
- **Value inputs (OBS DAL getItemTxnValuesListForItemWiseProfitAndLossReport):**
  - Line total × (1 − txn discount%) + txn tax.
  - Tax Payable = line tax + cess + txn tax on sales (minus on sale returns), plus purchases under reverse charge.
  - Tax Receivable = ITC-eligible tax on purchases (minus on purchase returns).
- **Opening/closing stock** (OBS DAL getProfitAndLossReportDataForStockValue): stock value at (fromDate − 1 day) and at toDate. Uses opening qty plus `getItemQtyWithOutOpeningStock` and the same purchase-layer valuation (`getItemStockValueForProfitAndLoss`).
- **Mfg/consumption cost:** from `getItemConsumptionOrManufacturingList` (ADJ_MANUFACTURE / ADJ_CONSUMPTION) in the period. OBS.

### 10. Item Category-wise P&L (reports/item-category-wise-profit-loss/index_ts, ItemCategoryProfitLossController_ts, ItemCategoryWiseProfitLossReportGenerator_ts)
- **New React/AG-Grid tree layout** (category rows expand to item rows). OBS.
- **Columns (OBS e846b2 TABLE_CONSTANTS):**
  - Category Name
  - Item Name
  - Sale
  - Cr. Note / Sale Return
  - Purchase
  - Dr. Note / Purchase Return
  - Opening Stock
  - Closing Stock
  - Tax Receivable
  - Tax Payable
  - Consumption Cost
  - Mfg. Cost
  - Net Profit/Loss
- **Filters:** "Filter by :" date period (DateFilter), plus an inactive-items select with "All Items", "Active Items", "Inactive Items" (shown if any item is inactive). "Search Category" box. OBS.
- **Sort menu:** "Default (A-Z)", "Category Wise High to Low Profit", "Item Wise High to Low Profit". OBS.
- **Stat cards:** statSection, statCard. Labels: UNK.
- **Data** (OBS e846b2 getReportData):
  - Reuses `getItemWiseProfitAndLossReportObjectList(from, to, false, onlyActive, onlyInactive)` and `calculateProfitAndLossAmount`.
  - Aggregates each item into every category it belongs to.
  - Uncategorised handling: UNK.
- **Empty states:** "No Categories to Show" / "You haven't added any categories yet." and "No Category Found". Print and Excel (sheet base name "Item_Category_P&L"). Profit is coloured positive, negative or zero in the PDF. OBS.

### 11. Item-wise Discount (ItemwiseDiscountReportContainer_jsx, ItemwiseDiscountReportHTML)
- **Main grid columns (OBS):**
  - Sno.
  - ITEM NAME
  - TOTAL QTY SOLD
  - TOTAL SALE AMOUNT
  - TOTAL DISC. AMOUNT
  - AVG. DISC. (%)
  - DETAILS ("show >>" link)
- **Summary:** "Total Sale Amount:", "Total Discount amount:". OBS.
- **Drill-down dialog** "Item wise detailed discount Report" (OBS):
  - Columns: INVOICE NO. | QUANTITY | PRICE/UNIT | TOTAL SALE AMT BEFORE DISC. | DISC. AMT | DISC. (%) | TOTAL SALE AMT AFTER DISC.
  - Footer: Total Quantity Sold / Total Sale amount before discount / Total Discount Amount / Total Sale amount after discount.
- **Filters:** period menu (Today … Custom), Firm (ALL FIRMS), "Party Filter" (All Parties), Item (All Items), Item Category (All Categories). OBS.
- **SQL (OBS DAL getItemTxnValuesForItemWiseDiscountReport):** sale txns only, where line discount > 0 OR txn discount amount > 0.
  - `total_sale_amount` = Σ(line_total − txnDisc% × line_total/100, then + txn tax%).
  - `total_discount_amount` = Σ(txnDisc% × line_total/100 + line_discount_amount).
  - `average_discount_percent` = qty-weighted avg of (discount ÷ (unit_price × qty) × 100).
  - `total_qty` = Σ qty.
- **Excel:** "Items discount report" and a per-item detailed sheet. **Print:** "Item Wise Discount Report" / "Items Discount Report". OBS.

### 12. Order Item Report (OrderItemReportComponent_tsx, OrderItemReportCtl, …HTML)
- **Columns:** Item Name | Quantity | Amount, plus a **Total** row. Free qty is shown as " + N". OBS.
- **Filters (OBS tsx/Ctl):**
  - Order type (Sale Order / Purchase Order).
  - Status: "All Status", "Open Orders", "Partial Open Orders", "Close Orders" (TXN_ORDER_OPEN / PARTIAL_OPEN / COMPLETE).
  - Firm (All Firms).
  - User ("All Users", URP roles; only when sync / URP is on).
  - Party filter (All parties).
  - From/To.
  - Store.
- **Print options:** "Print item quantity", "Print item amount". OBS.
- **SQL (OBS DAL getOrderItemReportList):** Σ qty, free qty, line total per item for a txn_type, with optional firm, party, date, `txn_status`, created_by and store (main-store-or-NULL). Ordered by `lower(name)`.
- **Titles:** Excel "Order Item Transaction Report", print "Order Item Report". OBS.

### 13. Manufacturing & Consumption reports (manufacturingConsumptionReport_jsx, ManufacturingAndConsumptionReportHTML)
- One component, with `txnType` = ADJ_MANUFACTURE or ADJ_CONSUMPTION. Gated by feature-access `ITEM_MANUFACTURE` / `ITEM_CONSUMPTION` (`verifyFeatureAccess`). OBS.
- **Columns (OBS):**
  - Sno.
  - ITEM NAME
  - DATE (default sort desc)
  - QTY MANUFACTURED / QTY CONSUMED (qty with unit short name)
  - AMOUNT
  - DETAILS ("View BOM" link that opens the txn)
- **Footer:** "Total Qty Manufactured/Consumed", "Total Amount". OBS.
- **Filters:** period menu (Today … Custom) plus From/To, and a quick search. No firm or store filter seen. OBS.
- **Calc:** amount = atPrice × quantity. Quantity is converted via unitId / unitMappingId (`getQuantity`). Source is the item_adjustment table via `getManufacturingItemTxn({txnType, fromDate, toDate})`. OBS.
- **Excel sheets:** "Manufacture Report" / "Consumption Report". Download is feature-gated (`MANUFACTURING_REPORT_DOWNLOAD`). OBS.

### 14. Stock Transfer report (store-management/stock-transfer-listing index_tsx, StockTransferReportHTMLGenerator_ts)
- **Listing grid (OBS CONST StoreMngmtTxt.stockTransfer):** TRANSACTION DATE | FROM | TO | NO OF ITEMS | QUANTITY TRANSFERRED | Actions (share via Email/WhatsApp/SMS, delete).
- **Detail view (OBS CONST):** ITEM CODE | ITEM NAME | TRANSFERRED QTY. Labels: "Total no of Items", "Total Quantity".
- **Filters:** "Filter by :" with date presets (All, This Month, Last Month, This Quarter, This Year, Custom) plus From/To, and a store dropdown (All stores / each store). OBS.
- Van-store transfers are filtered out unless the vans flag is set. OBS.
- **Export:** "Excel Report", "Print Report". The print HTML includes "Firm Name:" and duration. OBS.
- Store wording: `getStoreString()` returns GODOWN for India/Gulf, otherwise STORE (OBS d9b725). INF: labels say "Godown" in India.

### 15. StoreFilterOptions (components/reports/stock/StoreFilterOptions_tsx)
- Select `#storeFilterOptions`.
- Options: first `'All ' + StoreMngmtTxt[getStoreString()].common.store` (id `ALL_STORES_ID`=0), then each store, with the MAIN_STORE_TYPE (1) store moved to position 2. OBS.
- Rendered only when `isStoreManagementAndStockTransferEnabled`. It refreshes on the `stockTransferSettingChange` event. OBS.
- **Used by (OBS VRC):**
  - StockSummary
  - LowStockSummary
  - ItemDetail
  - StockDetail
  - OrderTxnReport
  - OrderItemReport
- The newer React reports use `shared/StoreFilter_tsx`, a same-shaped select in VatReport.
- **Store types (OBS CONST):** MAIN 1, GODOWN 2, RETAIL 3, WHOLESALE 4, ASSEMBLY_PLANT 5, OTHERS 6, VAN 7.

### 16. ProductServiceDetailsWrapperForReport / ProductDetailsContainer
- A wrapper panel titled "Item Details" with a close button, taking props currentItem / closeCallback / resumeCallback. OBS.
- Opened when a row is double-clicked in Stock Summary, Low Stock and Stock Detail (Ctl `openItemDetails`; error "error while opening the item details"). OBS.

### 17. last90DaysSoldItemsQuantityDAL
- **SQL (OBS DAL bundle):** per item, Σ(sale qty + free) − Σ(sale-return qty + free) over the last 90 days, from start of day −90 up to now (time-aware).
- **Used only by the Items screen bulk "Mark as Inactive" flow** (OBS components_items_Items_jsx). It shows the column "Quantity Sold in Last 90 Days" (`showLast90DaysSoldQuantity`) so the user can see recent sellers before bulk inactivation.
- **Errors:** "Error while fetching last 90 days sales" / "Failed to fetch last 90 days sales".
- Not used by any report (INF high; grep found only Items_jsx and a chunk-loader list).

### Gaps / UNK
- UI label for the `SETTING_STOCK_CALCULATION_USE_TAX_CALCULATION` toggle.
- Footer totals of Low Stock Summary.
- Stat-card labels in Item Category P&L.
- How uncategorised items are bucketed in Category P&L and in Stock Summary by Category.
- Whether Item Wise Discount has a visibility gate.
- Whether the Item-wise P&L firm chooser is used (it is not passed to the data call).
