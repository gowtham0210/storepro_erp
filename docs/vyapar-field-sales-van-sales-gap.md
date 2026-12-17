# Field sales and van sales gap analysis

17 December 2026 · [Vyapar research](vyapar-field-sales-van-sales.md) · [StorePro plan](planning/VYAPAR_FIELD_SALES_VAN_SALES_GAP_PLAN.md)

Compared with [StorePro main at c961f14](https://github.com/gowtham0210/storepro_erp/tree/c961f14bb96de25d464b57b4410b1fcb7a3d0ec0) after pulling the documentation branch and fetching main.

**The first dependency for van sales is a stock balance for each location.** StorePro can already sell, collect repayments and count inventory. The reviewed flows do not establish how much of each item is in a particular van or which salesperson is responsible for it.

## Why a delivery challan cannot represent a van load

Suppose the warehouse holds 50 units. Dispatching 20 to a van should leave 30 in the warehouse, 20 in the van and 50 owned by the business. A StorePro delivery challan requires a customer and takes 20 units out of stock. Its conversion path avoids deducting those goods again when invoiced to that customer. That is useful for a known delivery. Loading inventory for sale to several unknown customers needs a paired internal transfer.

A sale order also has different semantics. It records a commitment without moving the goods. A shelf or rack label on a variant can help the picker find an item but cannot account for simultaneous balances in two vans.

## Reuse and gaps

| Workflow | Existing StorePro evidence | Work needed |
|---|---|---|
| Assign responsibility | Local accounts, role checks and audit entries are covered in the [permissions comparison](vyapar-user-management-gap.md). | Add trip assignment, allowed actions and a handover check before deactivating or reassigning a salesperson with stock or money outstanding. |
| Control stock | `src/main/inventory/inventoryService.test.ts` covers physical counts, movement history, negative-stock policy and adjustments. The initial `v_stock_on_hand` groups movements by variant. | Record source and destination balances, stock retained between trips and separate damage adjustments. Reconcile each location to the business total. |
| Deliver and invoice | `src/main/documents/salesDocuments.test.ts` and `documentConversion.test.ts` cover customer requirements, delivery, cancellation and invoicing without double deduction. | Keep internal transfers distinct from customer deliveries. Attribute each sale, return and void to the location that handled it. |
| Collect payment | `src/main/credit/customerRepayments.test.ts` checks numbered receipts, duplicate requests and the distinction between debt collection and revenue. | Link actual receipts and reversals to a trip. Keep cash, electronic payments and unpaid invoices separate. |
| Close the day | Existing sales, repayments and [expenses](vyapar-expenses-income-gap.md) supply separate financial records. | Reconcile by trip, accept counted cash and goods, record differences and identify the person accepting custody. |
| Plan field tasks | The reviewed application paths exposed no dedicated trip or field task service. | Add visits, follow-ups and links to posted orders and receipts. Decide separately whether location tracking is needed. |

## Dependencies and verification

A dispatcher can record work on one computer before remote sales are supported. Independent billing from a field device depends on the [multi-device plan](planning/VYAPAR_MULTI_DEVICE_SYNC_GAP_PLAN.md), especially preallocated stock, invoice identity and duplicate handling. A trip ID alone will not coordinate offline counters.

All **95 existing tests passed** across six Vitest 5.0.5 suites in a temporary copy of the pinned source. The suites covered inventory, sales documents, document conversion, checkout, repayments and repayment reversals. They verify the reusable local behaviors. The proposed transfer, trip and settlement scenarios still need implementation and tests.
