# Vyapar multi-device sync and company sharing

17 December 2026 · Windows desktop · [StorePro comparison](vyapar-multi-device-sync-gap.md) · [Delivery plan](planning/VYAPAR_MULTI_DEVICE_SYNC_GAP_PLAN.md)

Vyapar's client tracks three separate questions. Which shared company does this local file represent? Is the current user allowed to join it? Which changes has this device already applied? The clearest evidence comes from the incoming change queue.

## Joining and leaving a company

| Stage | Evidence from the installed client |
|---|---|
| Enable sync | In `Settings_SyncUtilityHelper`, saving the company global ID successfully starts socket events. A separate enable callback updates the company registry by local path with the global ID, creation type and administrator details. It logs an unsuccessful registry update. |
| Share access | The [membership study](vyapar-user-management.md) covers invitation, role and override handling. The activity screen refreshes users and company data from a server result through `updatingSyncedUsersFromServerInDb`. The filters include pending, left and deleted members. |
| Subscribe | The subscription callback distinguishes authorized and unauthorized responses. The authorized branch reads the administrator flag. A specific response with code 429 and a rate-limit flag calls `reDownloadCurrentCompany`. General retry behavior for other errors remains unknown. |
| Revoke access | The socket handler compares the event's company ID with the current company before invoking revocation handling. A separate company manager routine can close the connection, attempt local file removal and return to the company list. The conditions for every cleanup path and treatment of unsent edits remain unverified. |
| Disable or sign out | The Sync & Share menu has distinct actions. The disable callback updates the current registry entry using `clearedSyncIdentity` and records failure if the update does not complete. This does not establish whether remote copies are retained. |

## Applying incoming changes

The `UIControllers_ConvertToReturn` bundle contains the socket handlers and `SyncQueueService.processQueue`. It queues incremental change events and catch-up responses separately.

1. **Check the destination.** If the message supplies a company global ID and it differs from the open company's ID, the processor logs a mismatch and returns. The observed condition is conditional on the ID being present.
2. **Check the sequence.** For an incremental event, the processor compares its reference number with the last local change number. A mismatch clears the queue, requests a fresh subscription when the callback is available and returns. A catch-up response supplies its own final change number.
3. **Check whether work remains.** After the reference check, the processor skips a target number at or below the local number. It also stops if sync is disabled.
4. **Apply and refresh.** The processor passes the change set, target number and response type to `getInSync`. On success it resets the failure count, refreshes affected caches and updates the UI.
5. **Handle contention.** When the database cannot begin work, the queue can schedule a retry. One failure path puts the item back at the front. A pre-check clears the queue after repeated failures exceed a configured maximum. Automatic recovery after that clear was not established.

### Example with local change number 41

| Incoming event for the same company | Observed decision assuming sync is on and the database is available |
|---|---|
| Increment with reference 41 and target 42 | Attempt to apply the change. |
| Increment with reference 42 and target 43 | Clear queued work and request a new subscription because the reference is ahead. |
| Catch-up response ending at 41 | Skip application because the local copy is already at 41. |
| Increment with reference 40 and target 41 | The reference mismatch branch runs before the target-number check. A stale increment can trigger a new subscription. |

Sequence checks help detect missing updates. They do not explain what happens if two disconnected counters each sell the same last item. The server's ordering policy, stock conflict handling, outbound durability and offline access expiry remain open questions.

## Evidence and limits

REA MCP targeted five bundles covering the sync screen, user activity, company management, pending company opening and force sync. Additional static inspection traced `Settings_SyncUtilityHelper` (suffix `7e75a4`) and the controller bundle (suffix `4cc99a`). The selected force-sync data layer concerns items and catalogue images. Its name alone gives no evidence of full company recovery.

- Installed Windows archive SHA-256 `ef7a8ede0c9ac1646301f2df7dde1f8ff1abf87026b27cc38a21dfac410f4266`
- REA parent evidence `ev_7cca52bfc182f51d2e993e689b8f0c8e08c7637ff7d65cd7b0dbf7028f449528`
- REA summary `ev_bdb5b08dd310b21b24ea432f9ea26df8c54abce1d1a5eea6b70289997dd5912a`

REA recorded 22 integrity discrepancies under `record-and-continue`. Mismatched content remains untrusted. These are static observations from selected client code. No live accounts, company databases or sync endpoints were used.
