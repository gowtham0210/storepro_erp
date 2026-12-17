# Multi-device sync and company sharing gap analysis

17 December 2026 · [Vyapar evidence](vyapar-multi-device-sync.md) · [Delivery plan](planning/VYAPAR_MULTI_DEVICE_SYNC_GAP_PLAN.md)

Compared with [StorePro main at c961f14](https://github.com/gowtham0210/storepro_erp/tree/c961f14bb96de25d464b57b4410b1fcb7a3d0ec0) after refreshing both branches. The [product requirements](https://github.com/gowtham0210/storepro_erp/blob/c961f14/docs/planning/PRD.md) place multi-counter and multi-store synchronization in Release 2 at P2. Single-computer operation is intentional today.

## What two independent counters can do

A temporary integration test created two separate migrated in-memory databases with identical test store settings. Each used the existing sales fixture, including the same rice SKU, opening quantity of 20 bags and default invoice series. Each submitted its first cash sale through the real IPC handlers with a distinct checkout key.

| Database | Opening bags | Bags sold | Closing bags | Invoice |
|---|---:|---:|---:|---|
| Counter A | 20 | 20 | 0 | INV000001 |
| Counter B | 20 | 20 | 0 | INV000001 |

Both transactions succeeded. These were independent test stores. If operators treated these as two views of **one physical stock pool**, they would have recorded 40 bags sold against 20 available and issued the same invoice number twice. The test did not exercise connected devices or a replication service.

Separate counter prefixes could prevent that numbering collision. They would leave both counters free to spend the same stock. Retrying a checkout key in one database also differs from two legitimate sales with distinct keys.

## Current boundaries and missing work

| Concern | StorePro evidence | Required for shared operation |
|---|---|---|
| Local company | `src/main/index.ts` requests a single-instance lock and opens `data/storepro.db` under application user data. | Identify the shared company and each enrolled device independently of the local file path. Establish who may join or leave. |
| Connectivity | `src/main/connectivity/connectivityMonitor.ts` reads local network status. A router can be connected with no internet access. `ConnectivityIndicator.tsx` reports online or offline. | Show last confirmed company update, pending changes and service availability separately. A green network indicator cannot confirm data freshness. |
| Membership | [Account controls](vyapar-user-management-gap.md) enforce local roles and deactivation. | Define invitation acceptance, device removal, offline access limits and what happens to work awaiting upload after revocation. |
| Sale integrity | `0001_initial_schema.sql` makes invoice number and checkout key unique in one database. Sales tests verify local retry safety and rollback of payments, stock and numbering. | Give each operation a stable shared identity. Coordinate available stock and invoice series before authorizing more than one writer. |
| Recovery | [Backup and restore](vyapar-data-management-gap.md) support local recovery. | A restored snapshot may contain an old change position or device identity. Require reconciliation before it resumes submitting changes. |
| Incoming changes | The reviewed application paths expose no equivalent of the Vyapar company subscription, reference check and catch-up queue. | Apply changes and advance the saved position atomically. Handle gaps, duplicate deliveries and a device that has been offline longer than the retained history. |

## Verification

Vitest 5.0.5 passed 59 existing tests across connectivity monitoring, store service, sales service, invoice series, crash recovery and backup service. A separate temporary test passed with the two independent databases above. Both runs used disposable copies of the pinned source.

To reproduce, create a second `useMigratedDb()` provider in `src/main/sales/salesService.test.ts` and pass each provider separately into the setup helper. On each database sell 20,000 quantity thousandths at 32,000 minor currency units per bag, paying 640,000 minor units in cash. Assert distinct database objects, zero remaining rice stock and the invoice numbers above. No production store or account was used.
