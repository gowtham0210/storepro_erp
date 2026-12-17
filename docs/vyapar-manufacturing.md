# Vyapar manufacturing and consumption

17 December 2026 · Windows desktop · [StorePro comparison](vyapar-manufacturing-gap.md) · [Delivery plan](planning/VYAPAR_MANUFACTURING_GAP_PLAN.md)

**A production run links a finished item to the materials consumed and the costs incurred.** The reusable bill of materials (BOM) supplies defaults. The saved manufacturing adjustment identifies the actual run. This distinction matters when a recipe or purchase price changes later.

## From setup to stock movement

| Step | Evidence from the installed build |
|---|---|
| Enable manufacturing | The settings callback checks for manufacturing transactions before turning off manufacturing, stock or items. A positive check restores the setting and displays an error. Turning stock off with no such history also disables manufacturing. |
| Define the assembly | The item form and data layer have a default assembly, raw material rows, quantities, units, conversion mappings and additional costs. The [inventory study](vyapar-inventory.md) located the default rows in `item_def_assembly`. |
| Start a run | Item detail exposes a manufacture action. The form carries finished quantity, unit, date, material rows, additional costs and attachment controls. |
| Validate | The business logic rejects zero, negative and nonnumeric output. Validation paths check duplicate material names, service items and the output itself as a material. The earlier inventory pass also found a requirement for at least one material or additional cost. |
| Post | The save path normalizes the output quantity, sets its unit cost and creates or updates the output adjustment. Each material receives the parent adjustment ID, date, transaction link and applicable store ID. Additional costs also receive the parent ID. |
| Inspect later | The existing-run loader retrieves consumed adjustments by parent ID, plus additional costs. The save path calls an audit helper and can associate an attachment. Cross-table rollback on failure remains unverified. |

The prior inventory study identifies manufacture as stock in and consumption as stock out. The linked adjustments let a report explain what was used to produce a given quantity. A manufacturing date printed on a label alone does not establish a production run.

## Cost calculation

The raw material estimate multiplies entered quantity by price. A separate method totals additional cost rows. The assembly combines the two estimates, adds a job work charge and divides by output quantity converted to the stock unit. The result is saved as the output adjustment's price per unit.

| Illustrative input | Calculation | Amount |
|---|---|---:|
| Rice | 2 kg × ₹48 | ₹96 |
| Containers | 4 × ₹3 | ₹12 |
| Labour | One charge | ₹20 |
| Job work | None | ₹0 |
| **Total for four finished portions** | **₹96 + ₹12 + ₹20** | **₹128** |
| **Unit cost** | **₹128 ÷ 4** | **₹32** |

If the same inputs yield only three portions, the unrounded unit cost becomes ₹42.666…. How the application distributes rounding differences requires a live check. Packaging entered as a consumed container must be distinguished from a separate packing service.

The earlier [inventory notes](vyapar-inventory.md) identify labour, electricity, packaging, logistics and other charges. The current trace also found a material purchase-price lookup using adjustment date and normalized quantities. A FIFO-related flag appears in the model. The exact price source for backdated, missing-cost or negative-stock cases remains unverified. Some estimation helpers substitute zero for nonnumeric inputs. That alone does not prove the save form accepts missing costs.

## Job work and exceptions

The earlier inventory trace distinguishes an outgoing job work challan from the later purchase bill. The open challan reserves material. Conversion posts the manufacture and consumption movements and includes the contractor charge. The current pass found separate challan adjustment types and conversion and closure methods. Verify partial returns, unused material, cancellation and supplier liability timing before relying on this sequence.

The batch path adjusts quantities for secondary units. The material loader also references serial and batch lists. Full lot genealogy, serial uniqueness across transformations and expiry rules were not established. No dedicated scrap, by-product or yield-loss workflow was confirmed in the reviewed assembly and report code. A lower finished quantity raises the calculated cost per unit, but this arithmetic does not explain where lost stock went.

## Reports and reconciliation

The manufacturing and consumption report calls the loader with an adjustment type and date range. It converts quantity for display and calculates amount from stored quantity multiplied by stored price. A consumption row uses the parent manufacturing ID when available. The report includes filtered totals, print and Excel paths.

For the example above, the expected production value is ₹128 and material value is ₹108. The ₹20 difference is explained by labour. Quantities in kilograms and pieces need separate totals. Compare each item and unit individually before reconciling monetary amounts. The [expense study](vyapar-expenses-income.md) also found manufacturing costs in a direct-expense path. Confirm the inventory and profit treatment together to avoid counting a cost twice.

## Evidence and verification limits

The installed `Vyaparapp/resources/app.asar` SHA-256 was rechecked as `ef7a8ede0c9ac1646301f2df7dde1f8ff1abf87026b27cc38a21dfac410f4266`. REA MCP 6.8.0 analyzed six bundles with limits of 3,000 semantic nodes and 300 unknowns. Evidence ID `ev_e9631462d25e8b31e5375709663d08176a7623a23a51cd652dbd32af7ff24a78`.

The six filename fragments were `ManufacturingConsumptionReport`, `ManufacturingAndConsumptionReport`, `JobWork_finishedGoodActions`, `JobWork_Listing`, `jsx_ItemDetail_jsx` and `ExpenseContainer_ExpenseContainer`. A separate static pass resolved escaped literals and rotated string tables in the following shared bundles.

| Filename fragment | Anchors for rechecking |
|---|---|
| `bizLogic-BizLogic_AccountInfo` | `ManufacturingAssembly`, `getEstimationCost`, `getTotalEstimationCost`, `jobWorkCharge`, `setItemAdjAtPrice`, `getConsumedAdjustmentsForMfgAdjId` |
| `dbManager-DBManager_DALLayer_AuditTrails` | `getDefaultAssemblyRawMaterials`, `getManufacturingItemTxn`, `getPurchasePriceForManufacturingRawMaterials` |
| `Settings_Settings_jsx` | `isAnyManufacturingTxn`, `SETTING_ITEM_MANUFACTURE_ENABLED` |
| `POSBannerEDC_tsx`, `AddEditFirmDialog_jsx` | Default assembly, material list, manufactured quantity and unit controls |

No Vyapar scripts ran and no shop database was opened. The amounts above are worked examples. Live verification should compare a normal run with a short yield, then change the BOM, reopen the old run and compare its original material costs. Repeat with a backdated receipt, an interrupted save and a partially completed job work challan.
