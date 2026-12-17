# Multi-device sync and company sharing delivery plan

17 December 2026 · [Research](../vyapar-multi-device-sync.md) · [StorePro comparison and reproduction](../vyapar-multi-device-sync-gap.md)

Keep this work in the proposed Release 2 scope. Start with one company, one billing computer and a second device that can view approved reports. This gives the owner remote visibility while retaining one authority for stock, payments and numbering.

## 1. Establish membership and a read-only copy

- Enrol each device against a stable company ID. Show the company name, account, permitted reports and device label before acceptance. Keep invitations separate from active memberships.
- Send an initial report snapshot with a company ID and change position. Store only permitted data on the viewer. Keep the existing single-computer billing path available without a connection.
- Show the report's last confirmed update time. Distinguish no network, service unreachable, updating, up to date and access removed. A viewer that has never received data should show an empty state rather than zero sales.
- Define how long a disconnected viewer may display cached data. On confirmed revocation, block further access and apply an agreed retention policy. Test sign-out, removing one member and disabling sharing for the company independently.

**Release check** — Disconnect the viewer, complete a sale, reconnect and verify the correct report total appears once. Confirm that a different company's data never appears during account switching.

## 2. Make replay and recovery predictable

Write the business change and a durable outgoing record in the same local transaction. Retain a stable operation ID through retries. On receipt, check company identity, membership, operation ID and sequence. Save the applied result and the new position together.

| Failure injected with a simulated service | Required result |
|---|---|
| Response lost after the service commits | A retry returns the recorded outcome. Payments and stock change once. |
| Device at change 41 receives a change based on 42 | Pause application, request missing history and resume in order. |
| Crash during application | Restart from the last committed position without a partially applied sale. |
| History no longer available | Stage a fresh snapshot, verify totals and preserve unsent operations for reconciliation before replacement. |
| Backup restored onto another computer | Require enrolment or explicit recovery. Prevent both copies from submitting as the same writer. |
| Membership revoked with pending work | Stop automatic submission. Preserve the pending work for authorized review and record the decision. |

## 3. Add a second billing counter under controlled conditions

For the first shared billing pilot, require a reachable central service to authorize stock commitments for the shared pool. Keep independent single-computer stores unaffected. Assign distinct invoice series centrally and preserve the original invoice identifier across retries, returns and voids.

Re-run the two-counter fixture with **one pool of 20 bags**. When both counters request 20, at most one may commit under a no-negative-stock policy. The other must show the shortage before finalizing payment. Reconcile to one sale, one payment, one stock movement for the line and zero remaining bags.

If disconnected billing on multiple counters becomes necessary, allocate stock in advance. For example, allocate 12 bags to A and 8 to B. While disconnected, B must decline a ninth bag. Reconcile unused allocations before reassignment. Define separate rules for shared credit limits, serial-number ownership, duplicate returns and voids before enabling those operations.

## Rollout decision

Enable shared writes only after the pilot reconciles invoice counts, cash, receivables, stock and audit entries through interruption and recovery. If reconciliation fails, suspend additional writers, preserve pending records and return control to one designated counter after review. Keep multi-store transfers outside this first pilot.
