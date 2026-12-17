# Vyapar field sales and van sales

17 December 2026 · Windows desktop · [StorePro comparison](vyapar-field-sales-van-sales-gap.md) · [Delivery plan](planning/VYAPAR_FIELD_SALES_VAN_SALES_GAP_PLAN.md)

Vyapar separates a salesperson's tasks from the van's stock and trip. A salesperson can have a payment collection task. The trip dashboard separately reads collections, stock movements and financial totals. Closing a trip requires a decision about the remaining goods.

## Field work and assignment

The `track-your-salesmen_index` bundle defines four task types. New Visit and Follow Up organize lead work. Payment Collection and Collect Sale Order describe commercial follow-up. The task filter offers Pending and Completed. The form includes a lead name, description and address. A completed task alone is insufficient evidence of a posted receipt or order.

The client distinguishes the lead screen, salesperson map and salesperson view as event sources. The tracking webview interface exposes messaging between the embedded view and the desktop host. Neither observation establishes GPS accuracy, update frequency, background tracking, consent handling or route retention.

The [user management research](vyapar-user-management.md) identifies Field Salesman as a country-dependent role and a special branch when changing roles during an ongoing trip. The van dashboard also handles a refused van access grant by stopping assignment before the trip starts.

## From loading to trip close

| Operation | Observed behavior in `features_van-sales_src_index_ts.bundle.js` |
|---|---|
| Load or unload | The form distinguishes loading from unloading and asks for a godown (warehouse). Changing the godown prompts the operator because available stock changes while entered quantities remain. The unload action reads van stock and has a separate read-failure path. |
| Assign and start | `startVanTrip` takes a van store ID and salesperson ID. The handler has a specific error for a salesperson already on an ongoing trip. The start response includes a trip ID and sequence. |
| Review | The dashboard supports trip selection, trip number, duration and status. Trip reconciliation queries stock movements and a collections breakdown with the van, period and trip. A separate reconciliation-by-item report includes a salesperson filter. |
| Enter damage | The confirmation handler checks damage against van quantity before building the close request. Excess damage produces an error. The payload includes damage adjustments alongside the stock decision. |
| Decide where goods stay | Keep in Van calls `keepInVanAndComplete`. Return to Godown requires a positive destination ID and calls `returnStockAndComplete`. Both receive the damage adjustments. |
| Handle a repeated close | `completeVanTrip` looks up the trip and checks its ongoing state before calling a completion service. Missing and already completed trips have distinct results. The UI has recovery branches for both. This does not establish database behavior under simultaneous close requests. |

## Which money is being counted?

The collected statistic adds `salesCashCollected` and `paymentInCollected`. The reconciliation view distinguishes receipts from sales, collections against past dues, refunded returns and expenses. It includes cash, bank and cheque labels and displays `netCollectedInHand` as Net Cash in Hand. Unpaid credit is a separate financial field.

The underlying calculation of that final value remains unverified. In particular, a gross collection figure cannot by itself establish how much physical cash the salesperson owes the cashier. The [StorePro plan](planning/VYAPAR_FIELD_SALES_VAN_SALES_GAP_PLAN.md) gives a proposed reconciliation example.

## Evidence boundaries

REA MCP targeted `features_van-sales_src_index_ts.bundle.js` and `trackYourSalesmanWebviewInterface.bundle.js`. Static inspection of decoded branches included the separate `uijsx-UIComponent_jsx_track-your-salesmen_index_tsx.bundle.js`.

- Windows archive SHA-256 `ef7a8ede0c9ac1646301f2df7dde1f8ff1abf87026b27cc38a21dfac410f4266`
- REA parent evidence `ev_4d85515e718a438461f37d6f01c2d12afab840ef7e7c1b4e99b32433b465de0a`
- REA summary `ev_86b8d0839965afb0e9051586d88554cf05742bbe0c0c59303b8757c50ffc4aef`

REA recorded 22 integrity discrepancies under `record-and-continue`. Mismatched content remains untrusted. These findings cover selected desktop client paths. No live tracking, customer records, trips or transfers were used. Mobile behavior, offline reconciliation and transaction boundaries require controlled testing.
