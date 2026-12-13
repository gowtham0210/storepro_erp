# StorePro — Release 1.2.2 Task Breakdown (Electronics follow-ups)

**Status (2026-12-09):** **decided; building has started.** The owner accepted every recommended answer in section 3 on 2026-12-09 (`R122-01`). The migration (`M25-18`), the claim service with its channels (`M25-19`) the replacement step (`M25-20`) the screens (`M25-15`), the claim slip (`M25-21`), open claims on the warranty report (`M19-20`) and the phase tests (`M25-22`) are done: **phase 18 (warranty claims) is complete.** Phase 20 (`A4-18`, A4 for every store) is done. Phase 19: the service and the tests are done (`M15-20`, `M15-22`); the screens (`M15-21`) are done: **phase 19 is complete.**

**Source:** the parts Release 1.2 and 1.2.1 left out: `RELEASE_1_2_TASKS.md` (Out of Release 1.2 Scope), `docs/electronics.md` §2.2, §6.2, §10 and §11, `A4_INVOICE_PLAN.md` Phase B (`A4-18`), `docs/purchasing.md` §17.

**Task ID format:** `M25-nn` for the Electronics module, continuing after `M25-17` (`M25-15` is the number kept for warranty claims). `M15-nn` for purchasing, `M19-nn` for reports, `M30-nn` for QA, `A4-18` keeps its number, and `R122-nn` is release-wide work. **Size:** S = up to 1 day · M = 2–3 days · L = 4–5 days. Sizes are placeholders, as in the other task files.

---

## 1. What a store owner gets

Three things electronics shops asked for that 1.2 did not do:

1. **Warranty claims.** A customer brings back a phone that stopped working while still in warranty. The shop writes down a claim, sends the phone to the service centre, and records how it ended: **repaired**, **replaced** (the customer gets a new serial number under the same warranty) or **rejected**. The shop can see every open claim and how long it has been open.
2. **Faulty devices go back to the supplier.** Today a supplier return of a serial-tracked product is refused. After 1.2.2 the shop picks the exact devices (in stock or set aside as faulty), the supplier owes the shop for them, and the shop can see which serials went back.
3. **A4 bills for any store** (`A4-18`). A grocery store with wholesale customers can switch on the A4 invoice printer too. Today it is only offered to electronics stores.

Everything else works as in 1.2.1. A store that does not use these sees nothing new.

## 2. Ground rules (carried over from 1.2)

- **Stock must match serials.** For a tracked product, core stock equals the devices that are `IN_STOCK`. A test checks this after every new action in this release.
- **Status is worked out, never stored.** Device status comes from its latest event. Claim status comes from its latest claim event. Both histories are append-only.
- **One transaction per business event**, with an injected-failure test: nothing is half-saved.
- **Permission and audit** on every new action.
- **Migrations are forward-only.** This release adds `0025` onwards, each with an upgrade test from a 1.2.1 database that has real device history.
- **Nothing changes for stores without the module** (except `A4-18`, which a store must switch on itself).

## 3. Decisions (answered 2026-12-09)

All nine were accepted as recommended. They are also written into `docs/electronics.md` (§2.2, §4, §6.2, §10, §11) and `docs/purchasing.md` §17.

| #  | Decision | Answer | Blocks |
| -- | -------- | ------------------ | ------ |
| D1 | Where does a **replacement device** come from? | **From the service centre only.** The new serial is recorded on the claim and never touches the shop's stock. If the shop wants to swap a phone from its own shelf, it already can: that is an **exchange** (`M25-14`). | M25-20 |
| D2 | Can a claim be opened on a device **out of warranty**? | **Yes, with `warranty.manage` and a reason** (a shop often helps a good customer). The claim is marked *Out of warranty* on screen and in reports. | M25-19 |
| D3 | Who may do what with claims? | **Any user who can sell** may open a claim (the customer is at the counter). Sending, closing, replacing and rejecting need the new `warranty.manage` permission (administrators and managers). | M25-18 |
| D4 | Warranty of a **replacement device** | **Same end date as the original**, never a fresh warranty, unless the service centre gives a new one: then the person types the new end date with a reason. | M25-20 |
| D5 | A **faulty** device going back to the supplier | It is not in core stock (`RETURNED_FAULTY` does not add stock), so the return **must not lower stock again**. Only devices that are `IN_STOCK` lower stock by one. | M15-20 |
| D6 | A device with **no supplier bill** (opening stock, a stock adjustment) | **Refused** on a purchase return, with a clear message. The shop can record a **supplier credit note** (no goods) instead. | M15-20 |
| D7 | GST on purchase returns | **Still none**, as in `M15-13`. It waits for the GST practitioner (`A4-01`). | none |
| D8 | `A4-18`: what turns A4 on for a store without Electronics? | **The A4 setting itself.** The card is shown to every store; device lines and **Devices bought** appear only while Electronics is on. | A4-18 |
| D9 | Paid **extended warranty** | **Not in 1.2.2.** It may need its own GST treatment. | none |

## 4. Design notes

### 4.1 One migration for the device history (`0025`)

`serial_events.event_type` has a `CHECK` list of the allowed types, and SQLite cannot change a `CHECK`. Adding new event types means **rebuilding `serial_events`** (new table, copy, drop, rename) and creating again its triggers and the views that read it (`v_serial_status`, `v_serial_warranty` and the others in `0022`). This is the **riskiest task in the release**. It is done once, for claims and supplier returns together, and it gets the strongest upgrade test (`M30-21`).

New event types. **Built in `M25-18`**, with two changes from the first draft: the link to the purchase return line is `supplier_credit_note_item_id` (a purchase return is a supplier credit note with goods, `0020`), and a reversal has one type for each way out, so the stock effect is read from the type alone. The full rules are in `docs/electronics.md` §4.

| Event | Link it must have | Status: from → to | Effect on core stock |
| ----- | ----------------- | ----------------- | -------------------- |
| `RETURNED_TO_SUPPLIER` | `supplier_credit_note_item_id` | `IN_STOCK` → `WITH_SUPPLIER` | −1, the purchase return |
| `FAULTY_TO_SUPPLIER` | `supplier_credit_note_item_id` | `FAULTY` → `WITH_SUPPLIER` | 0 (needs `M15-20`, see below) |
| `SUPPLIER_RETURN_REVERSED` | `supplier_credit_note_item_id` | `WITH_SUPPLIER` → `IN_STOCK` | +1, the reversal |
| `FAULTY_SUPPLIER_RETURN_REVERSED` | `supplier_credit_note_item_id` | `WITH_SUPPLIER` → `FAULTY` | 0 |
| `WARRANTY_REPLACED_OUT` | `warranty_claim_id` | `SOLD` → `REPLACED` | 0 |
| `WARRANTY_REPLACEMENT_IN` | `warranty_claim_id` and the claim's `sale_item_id` | (new device) → `SOLD` | 0 |

**Left for `M15-20` (D5):** the purchase return still takes its whole quantity out of core stock through `v_inventory_movements` (`0020`). A faulty device was never counted back into stock, so that would lower stock a second time. The migration does not change the core purchase return view; `M15-20` must change the stock side (for example, a count of faulty devices on each return line) before any service writes `FAULTY_TO_SUPPLIER`. A test in `warrantyClaimSchema.test.ts` shows the gap and must be turned round when it is fixed.

Two new statuses: `WITH_SUPPLIER` and `REPLACED`. Neither is sellable, and both keep the serial reserved for ever, like `WRITTEN_OFF`.

A claim that ends **repaired** or **rejected** adds **no** device event: the phone was the customer's before and is the customer's after.

### 4.2 Warranty claims

- New tables `warranty_claims` (number `WCL000001` onwards, the device, the sale line, the problem, who opened it, when, and whether it is out of warranty) and `warranty_claim_events` (`SENT`, `REPAIRED`, `REPLACED`, `REJECTED`, `HANDED_BACK`, `CANCELLED`), each with who, when and a note. Opening is the claim row itself, so there is no `OPENED` step; a claim with no step is `OPEN`. One open claim per device at a time. Built in `M25-18`; the allowed steps are in `docs/electronics.md` §4.
- While a claim is open, the device cannot be returned and its sale cannot be voided.
- Where: **Stock → Serial numbers**, on the device card: **Open warranty claim**. A new **Warranty claims** tab lists claims with a status filter and *days open*.
- A replacement creates the new device (D1), adds both events in §4.1, and moves the warranty to the new serial (D4). The original sale is **not** changed. Lookup by either serial shows the whole story.
- A **claim slip** prints for the customer (thermal receipt, or A4 when A4 is on) with the claim number, the device, the problem and the shop's phone number.

### 4.3 Purchase returns with serials

- **Send goods back** (`docs/purchasing.md` §17) asks for the serials of a tracked product, like a sale return does. Each device must have come in on that bill line (its `RECEIVED` event says which one).
- The quantity limit becomes: devices from that bill line that are `IN_STOCK` or `FAULTY`. Only the `IN_STOCK` ones lower stock (D5).
- The value is the cost on the bill, as today. **Reverse** puts each device back to where it was.
- `TrackedGoodsGuard` stops refusing these and checks the serials instead. Returns of untracked products do not change.

### 4.4 A4 for every store (`A4-18`)

`PrintingService` and the screens call `modules.assertEnabled('electronics')` for each A4 channel. These become one check: "is the A4 invoice printer switched on". The settings card **Invoice printer (A4)** is shown to every store. A grocery store's invoice simply has no device lines, and its statement has no **Devices bought**.

## 5. Tasks

### Phase 17 — Decisions and the shared migration

| ID | Task | Depends on | Size |
|---|---|---|---|
| R122-01 | **Done 2026-12-09.** Answer D1 to D9 and write them into `docs/electronics.md` (§2.2, §4, §6.2, §10, §11) and `docs/purchasing.md` §17 | none | S |
| M25-18 | **Done 2026-12-09.** Migration `0025`: rebuild `serial_events` with the new types and links, the two new statuses in the views, `warranty_claims` and `warranty_claim_events`, permission `warranty.manage` for administrators and managers | R122-01 | L |

### Phase 18 — Warranty claims (`M25-15`)

| ID | Task | Depends on | Size |
|---|---|---|---|
| M25-19 | **Done 2026-12-09.** **Claim service:** open, send, repaired, rejected, handed back, cancelled; one open claim per device; out-of-warranty rule (D2); audit entries `warranty.claim_*`; channels `warranty:*` | M25-18 | M |
| M25-20 | **Done 2026-12-09.** **Replacement:** new serial from the service centre (D1), the two device events, warranty moved to the new serial (D4; the end date the service writes on the `REPLACED` step is the old device's end date unless the service centre gave a new one), the old serial reserved. The lookups that find "the devices sold on a sale line" read only `SOLD` events today (void, return, customer devices, invoice): they must also find a replacement (`WARRANTY_REPLACEMENT_IN`), and the warranty end date must use `warranty_ends_on` from `v_serial_warranty` when it is set | M25-19 | M |
| M25-15 | **Done 2026-12-09.** **Screens:** **Open warranty claim** on the device card, the **Warranty claims** tab with filters and *days open*, the claim history on lookup by either serial, keyboard-only use | M25-19, M25-20 | L |
| M25-21 | **Done 2026-12-09.** **Claim slip** on the thermal receipt and on A4 | M25-19 | S |
| M19-20 | **Done 2026-12-09.** **Open claims** on the warranty report: by age and by product, CSV export | M25-19 | S |
| M25-22 | **Done 2026-12-09.** Tests: stock never moves on a claim; a replacement keeps stock equal to devices in stock; a refused step saves nothing; permissions for the four roles; audit | M25-20 | M |

### Phase 19 — Faulty devices back to the supplier

| ID | Task | Depends on | Size |
|---|---|---|---|
| M15-20 | **Done 2026-12-13** (migration `0027`; the tests are in `supplierReturnDevices.test.ts`, which also covers `M15-22`). **Purchase return with serials:** pick devices from the bill line; `IN_STOCK` lowers stock and `FAULTY` does not (D5); devices with no bill are refused (D6); reverse puts each device back; replace the refusal in `TrackedGoodsGuard` | M25-18 | L |
| M15-21 | **Done 2026-12-13.** **Screens:** the serial picker on **Send goods back**, the serials on the return's **Details**, a **With supplier** filter on **Devices in stock** | M15-20 | M |
| M15-22 | **Done 2026-12-13**, with `M15-20`. Tests: stock equals devices in stock after each return and each reversal; a device from another bill line is refused; a mix of in-stock and faulty devices; the supplier balance; nothing half-saved | M15-20 | M |

### Phase 20 — A4 for every store

| ID | Task | Depends on | Size |
|---|---|---|---|
| A4-18 | **Done 2026-12-13.** The A4 setting no longer needs Electronics (D8): change the checks in `PrintingService` and the screens, show the card to every store, and test that a grocery store that does **not** switch it on sees nothing new, and one that does prints every A4 document without device lines | R122-01 | M |

### Phase 21 — Release

| ID | Task | Depends on | Size |
|---|---|---|---|
| M30-21 | **Done 2026-12-13** (the test "upgrade from 0024 to 0025" in `warrantyClaimSchema.test.ts` opens a real 1.2.1 file with sales, returns, voids, faulty and written-off devices, a corrected serial and a placeholder; statuses, events, warranty and stock stay the same). **Upgrade test** from a 1.2.1 database with sales, returns, exchanges, corrected serials and placeholders: every device keeps its status, stock equals devices in stock, every report gives the same figures as before | M25-18 | M |
| M30-22 | **Done 2026-12-13** (`backupRelease122.test.ts`: a file backup with claims and devices sent back, restored into a blank store, every row and view equal, and the store keeps working; a 1.1 backup restore is already tested in `backupRelease12.test.ts`). Backup and restore with claims and supplier returns; a 1.2.1 backup restored into 1.2.2 | M25-22, M15-22 | S |
| M30-23 | **Done 2026-12-13** (in `serialPerformance.perf.test.ts`, run with `npm run test:perf`: 300 claims opened, the claims tab and open-claims report, what can go back across 500 bill lines, 40 devices sent back, the With supplier filter and the reversal all pass. The check found one slow query, the device list per bill line, which took 17.6 s for 500 lines; it is now 89 ms). Speed check with 50,000 devices: lookup, the claims tab and the device reports stay within the 1.2 targets | M25-15, M15-21 | S |
| R122-02 | **Written 2026-12-13** (`ACCEPTANCE_1_2_2.md`; every automatic row passes; the printer, GST review, Windows install and pilot rows still need a person). Acceptance list for 1.2.2 (in the style of `ACCEPTANCE_1_2.md`) and run it | all | M |
| R122-03 | **Done 2026-12-13** (the version was already 1.2.2; CHANGELOG, user guide, permissions, audit log and deferred lists updated). Version `1.2.2`, `CHANGELOG.md`, user guide, `docs/permissions.md`, `docs/audit-log.md`, `docs/returns.md`, and the deferred lists in `RELEASE_1_2_TASKS.md` and `A4_INVOICE_PLAN.md` | R122-02 | S |

## 6. Suggested order and effort

1. **Phase 17 first.** Everything else in Phases 18 and 19 needs the migration.
2. **Phases 18 and 19** can run side by side, but both change `serialService.ts`, so two people must agree who edits it.
3. **Phase 20** (`A4-18`) does not depend on the others and can be done at any time.
4. **Phase 21** last.

**Rough effort:** about six to seven weeks for one person: the migration about a week, claims two to three weeks, supplier returns about two weeks, `A4-18` three days, release work about a week.

## 7. Risks

- **Rebuilding `serial_events`.** A mistake here breaks every electronics store. The rebuild must also make again the rule and no-edit triggers (`serial_events_rules`, `serial_events_immutable_*`) and the four views (`v_serial_current`, `v_serial_status`, `v_serial_warranty`, `v_serial_stock_parity`), and keep every row id so links from other tables still point at the right event. The upgrade test (`M30-21`) must use real-looking history, and the migration keeps a safety backup as the 1.2 upgrade does.
- **Faulty devices and stock.** If a faulty device lowers stock on a supplier return, stock and serials drift. D5 and the tests in `M15-22` are there to stop this.
- **Work from 1.2.1 still open.** The A4 print test on real printers (`A4-13`), the GST practitioner's review (`A4-01`) and the 1.2 shop pilot (`PILOT-03`) are not done. 1.2.2 builds on top of them; it does not replace them. A4 for grocery stores (`A4-18`) is built, and a store must still switch it on itself; it should not be offered to real shops before `A4-13` passes.
- **No real shop has used Electronics yet.** Claims and supplier returns are designed from what shops usually do, not from a pilot. Show the claim screens to a shop owner before building them in full, if one is available.

## 8. Not in this release

- Paid extended warranty and a separate manufacturer warranty (D9).
- Swapping a faulty phone from the shop's own shelf as part of a claim (use an exchange, D1).
- GST on purchase returns (D7).
- Repair job cards, spare parts and service charges.
- Hire-purchase and EMI, trade-in and second-hand devices, bundles, online manufacturer registration.
- E-invoicing, e-way bills, sending an invoice by email or WhatsApp.
- Restaurant (Release 1.3), pharmacy (Release 1.4), sync between counters (Release 2), licensing and auto-update.
