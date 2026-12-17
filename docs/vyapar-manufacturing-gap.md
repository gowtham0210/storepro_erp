# Manufacturing gaps in StorePro 1.3.0

17 December 2026 · [Vyapar evidence](vyapar-manufacturing.md) · [Delivery plan](planning/VYAPAR_MANUFACTURING_GAP_PLAN.md)

**StorePro can record a stock decrease and increase together. It needs a production record to explain the transformation and carry the cost.** The first useful release would let a shop assemble a finished product from tracked inputs, then trace those movements and costs back to one run.

## Baseline

Pulled `docs/vyapar` with fast-forward only and fetched GitHub main before comparing [c961f14](https://github.com/gowtham0210/storepro_erp/commit/c961f14bb96de25d464b57b4410b1fcb7a3d0ec0). The product code on the documentation branch is older. The review covered inventory, catalogue pack links, sales cost capture, reports and module registration. No dedicated manufacturing module, reusable BOM, production posting service or job work register was identified in that revision.

## Reproduced with StorePro services

A temporary Vitest test used the migrated inventory test database. It kept the existing rice variant at ₹48 per kg and created a tracked finished product at an existing cost of ₹32 per piece. It called the inventory adjustment service directly with reason `other`. This tests the service's ability to represent the quantities. It does not assume the UI offers a production command.

| Action | Expected or observed stock | Observed behavior |
|---|---|---|
| Open with 5 kg rice and no finished stock | 5 kg, 0 pieces | Opening adjustment accepted |
| Attempt −6 kg rice and +4 finished pieces | 5 kg, 0 pieces | Insufficient stock rejected the request. Neither balance changed. |
| Submit −2 kg rice and +4 finished pieces | 3 kg, 4 pieces | Both changes recorded in one adjustment |
| Read finished variant cost | ₹32 per piece | The catalogue cost stayed at its original value. |

**Why the cost matters.** The test fixture included only rice. At ₹48 per kg, the ₹96 input cost divided by four is ₹24 per piece. The ₹32 stored cost differs by ₹8 per piece, or ₹32 across the four units. This illustrates the consequence of using an ordinary adjustment as a production shortcut. The existing feature makes no promise to recost the output. The [Vyapar example](vyapar-manufacturing.md) includes an additional ₹32 of containers and labour that were deliberately omitted here.

The checkout code assigns the sale line's unit cost from the variant snapshot. A future manufacturing feature must define how run costs reach subsequent sales when the shop already has stock at another cost. The temporary test inspected the catalogue cost and stock quantities. It did not sell the produced pieces or measure realized profit.

## Capability comparison

| Workflow | StorePro evidence | Remaining gap |
|---|---|---|
| Recipes | Products, variants, units and linked packs | Versioned, multi-input BOM with expected output and component quantities |
| Pack conversion | A linked pack points to a stock variant through a conversion factor. Prior lines retain conversion details for reversal. | Distinguish selling a box from consuming materials and creating independently stocked output. |
| Posting | Multi-line adjustments, stock policy, fraction checks, serial hooks, audit and movement history | Production document with output, inputs, source links, retry protection and reversal |
| Cost | Variant cost, sale-time cost snapshot and recorded operating expenses | Material cost snapshots, extra charges, allocation across units and an explicit valuation policy |
| Loss | Damage, expiry, theft/loss, other adjustments and physical counts | Expected versus actual yield, reason and explicit scrap disposition linked to the run |
| Traceability | Serial-aware stock operations and movement history | Input-to-output genealogy and controlled consumption of batches or serialized stock |
| Reporting | Stock, movements, expenses and product profitability | Production and consumption reports with run-level cost reconciliation |
| Outsourcing | Purchasing, supplier bills and supplier payments | Material reservations, contractor custody, partial receipts, unused material and job charges |

Vyapar evidence is strongest for assemblies, linked adjustments and unit-cost calculation. The yield and scrap features above are StorePro recommendations. Their equivalent in Vyapar was not confirmed.

## Verification and source map

Vitest 5.0.5 ran against temporary archives of main with production packages from the lockfile, install scripts disabled and the workspace development tools. **39 existing tests passed across four files.** A focused second run passed one additional temporary test and skipped ten unrelated cases through a name filter. The renderer logged an undefined query-data warning for `catalog:list-fields`. No application or permanent test files were changed.

| Path under `src/` | Evidence |
|---|---|
| `main/inventory/inventoryService.ts` near 175 | Transaction, stock validation, outflow check, serial handling and audit |
| `shared/schemas/inventory.ts` near 42 and `main/db/migrations/0001_initial_schema.sql` near 525 | Adjustment header, signed quantity and variant identity |
| `main/catalog/packStock.ts` and `main/catalog/packStock.test.ts` | Single stock source, conversion factor, historical reversals and restrictions on linked packs |
| `main/sales/salesService.ts` near 339 | Sale-time unit cost snapshot |
| `main/inventory/inventoryService.test.ts` | Existing stock adjustment and movement tests, plus fixture used for the temporary check |
| `renderer/src/inventory/inventory.test.tsx`, `renderer/src/inventory/packInventory.test.tsx` | Existing inventory screen behavior |
| `shared/modules.ts` | Registered business modules |
