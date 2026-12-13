# StorePro — Release 1.2 Task Breakdown (Electronics)

**Source:** PRD.md §5 and §7.2 (Release 1.2), MODULES.md module 25, `docs/modules.md`, `docs/data-model.md` §3, RELEASE_1_1_TASKS.md, and the decisions in `docs/electronics.md` and `docs/returns.md` §16
**Scope:** the **Electronics module**: serial and IMEI numbers, warranty, device returns and the reports and release work they need. Restaurant, pharmacy, sync and licensing are not in this file and are listed at the end.

**Status (2026-12-07):** **Phase 13 is done and Phase 14 has started.** The serial tables exist (`M25-01`); no screen uses them yet. The Phase 13 decisions are **answered and written down** in [`docs/electronics.md`](../electronics.md) (serial policy, warranty policy, design) and [`docs/returns.md`](../returns.md) §16 (device returns). `R12-05` and `R12-06` are done (permissions, version `1.2.0`, Electronics available); the serial, warranty and return screens are still to build. Release 1.2 is built on top of Release 1.1 in `main`.

**Task ID format:** `M25-nn` for the Electronics module (module 25 in MODULES.md). `R12-nn` is for release-wide work. Other modules keep their own numbers and continue after Release 1.1 (`M19-16` is the first new Reports task, `M30-16` the first new QA task). **Size:** S = up to 1 day · M = 2–3 days · L = 4–5 days. Sizes are placeholders.

---

## What a store owner gets

An electronics or mobile-phone shop sells things that are **one of a kind**: each phone, TV or laptop has its own serial or IMEI number, and the warranty belongs to that one unit. Today StorePro counts "10 phones of model X". After 1.2 it also knows **which ten**.

1. **Receive** devices from a supplier and record each serial number.
2. **Sell** a device: the bill asks for the serial number (type, paste or scan it). The invoice prints the serial number and the warranty end date.
3. **Look up** any device by serial, IMEI, customer phone number or invoice number: where it came from, who bought it, and whether it is still in warranty.
4. **Return** a device: the return names the serial number, checks it was sold on that invoice, and puts it back in stock or marks it faulty.
5. **Reports:** devices in stock by serial, warranties ending soon, devices sold with their buyers.

Warranty claims (writing down a claim and how it ended) are **not in 1.2**; see the deferred list at the end.

Everything else (billing, credit, price lists, suppliers, reports) works as in 1.1. Products that have no serial number (cables, cases, chargers) are sold exactly as before.

---

## Ground rules (carried over from 1.1)

- **Money and quantities** stay in integer minor units. No floats.
- **Don't store what can be derived.** A device's status (in stock, sold, returned, faulty) is **worked out from its history**, not typed into a column. The history is **append-only**: a mistake is fixed by a new entry that points at the old one, never by editing.
- **Stock must match serials.** For a product that tracks serial numbers, the stock count **must equal** the number of its devices that are in stock. A test checks this after every kind of action. (This is the most important rule in the release.)
- **One transaction per business event.** A sale with serials, a receipt with serials, a device return: each saves all its rows and its audit entry together, with an injected-failure test.
- **Permission and audit** on everything that changes a serial number or a warranty.
- **Extension tables.** The core tables (`products`, `product_variants`, `sale_items`) are not changed in a way that grocery stores notice. Electronics adds its own tables in its own migrations (`docs/data-model.md` §3), and its screens and requests appear only while the module is on (`docs/modules.md` §3).
- **Migrations are forward-only.** 1.2 adds `0021` onwards (`0020` is already used by supplier returns; `0021` is the Electronics permissions, so the serial tables are `0022`), each with an upgrade test from the one before.
- **Nothing changes for stores without the module.** A grocery store that upgrades to 1.2 sees no new screen and no new step in billing.

---

## Phase 13 — Decisions & Foundations

### R12 · Release 1.2 Planning & Shared Foundations

| ID | Task | Depends on | Size |
|---|---|---|---|
| R12-01 | Decide the **serial policy** (see Decisions): is a serial unique per product or across the whole store; are IMEI check digits enforced or only warned; how a phone with two IMEI numbers is stored; whether a device may be sold with no serial (manager override). Record it in a new `docs/electronics.md`. **Decided 2026-12-07:** `docs/electronics.md` §2.1 | — | S |
| R12-02 | Decide the **warranty policy**: counted from the sale date; the length is set per product (months); whether a store can add its own extended warranty; whether the manufacturer's warranty is different from the store's. Record it in `docs/electronics.md`. **Decided 2026-12-07:** `docs/electronics.md` §2.2; extended warranty is deferred | — | S |
| R12-03 | Decide the **device return policy**: window for devices, condition choices (sealed, opened, faulty), whether an opened device can be restocked, what happens to a faulty one. Record it in `docs/returns.md`. **Decided 2026-12-07:** `docs/returns.md` §16 | R12-01 | S |
| R12-04 | Design note `docs/electronics.md`: the **serial event history** (received, sold, returned, adjusted, written off, replaced), the derived status view, how stock is tied to serials, and how serials relate to sale lines, receipt lines, returns and adjustments. **Written 2026-12-07:** `docs/electronics.md` §3 to §9 | R12-01, R12-02 | M |
| R12-05 | New permissions: `serial.edit` (correct a serial number, with a reason) and `serial.override` (bring in or sell a device with no serial, a placeholder, with a reason). Map them to administrators and managers. Update `docs/permissions.md` and the access-control test. `warranty.manage` is **not** added: it waits with warranty claims (`M25-15`). **Done 2026-12-07:** migration `0021_electronics_permissions.sql` | M06-03 | S |
| R12-06 | Version `1.2.0`, `CHANGELOG.md`, release branch. Switch the Electronics module from "planned" to "available" in the manifest (`src/shared/modules.ts`), so it can be switched on in **Settings → Modules**. No default electronics tax classes or HSN codes yet (they wait for the GST practitioner). **Done 2026-12-07** (version, changelog and manifest; the release branch is not cut yet) | R12-04 | S |

**Done when:** every decision is written down, the design is reviewed, and the new permissions exist with tests. (Done 2026-12-07.)

---

## Phase 14 — Serial Numbers: Receive, Stock and Sell

The core of the release. Built in this order because each step needs the one before.

### M25 · Electronics Extension — serials

| ID | Task | Depends on | Size |
|---|---|---|---|
| M25-01 | Migration `0022`: `serial_settings` (per product: tracks serials yes/no, warranty months) and the serial history table with its derived status view. Upgrade test from `0021`. **Done 2026-12-07:** `0022_electronics_serials.sql`, tests in `src/main/db/serialSchema.test.ts` | R12-04 | M |
| M25-02 | `SerialRepository` and `SerialService`: add serials, find a device by serial or IMEI, device history, status; validation (blank, duplicate, IMEI length and check digit as decided in R12-01); audit. **Done 2026-12-07:** `src/shared/serials.ts`, `src/main/electronics/` | M25-01 | M |
| M25-03 | Switch **tracks serial numbers** on a product (and the warranty months) in the product screen, only while the module is on. A product can be switched on only at zero stock; one that already has stock uses the **Enable serial tracking** flow of M25-05 (count out, switch on, count in with serials, in one transaction; `docs/electronics.md` §8). **Done 2026-12-07:** `serials:get-settings` and `serials:set-tracking`, the section on the product screen | M25-02, M09-06 | M |
| M25-04 | **Receiving stock:** the goods-receipt screen asks for one serial per unit of a serial product; quantity must equal the number of serials; paste a list or scan one by one; duplicates are refused with the name of the existing device. **Done 2026-12-07:** serials are typed on the receipt when it is posted (a draft keeps none); the devices come in inside the posting transaction; `serials:tracked-variants` | M25-02, M15-03, M15-04 | L |
| M25-05 | **Opening stock and adjustments with serials:** setting a product to tracked needs its serials for the units on hand; damage, loss and count corrections name the serial numbers affected. This is how a shop goes live. Includes the **Enable serial tracking** flow for a product that already has stock, and **CSV import** of serials for opening stock (preview first, all or nothing, one transaction; `docs/electronics.md` §8). **Done 2026-12-07:** adjustments and count corrections name the devices (`serials` on `inventory:adjust` and `inventory:reconcile`); `serials:enable-tracking`; `serials:import-preview` and `serials:import-commit` | M25-04, M14-04, M14-06 | L |
| M25-06 | **Billing:** adding a serial product to the bill asks for the serial number. Scanning or typing a serial finds the product and fills it in. One serial can be on one bill line only; a serial that is not in stock is refused with its status. Held bills keep their serials. **Done 2026-12-07:** a serial scanned in the scan box or typed under a line puts the device on the bill; `serials:find-for-sale`; held bills keep the devices (`held_bill_item_serials`) and check them again on resume | M25-02, M11-02, M11-03 | L |
| M25-07 | **Checkout** marks each chosen serial as sold on that sale line in the same transaction, refuses a sale if a serial was sold in the meantime, and keeps stock equal to the number of devices in stock. Injected-failure test. **Done 2026-12-07:** `SOLD` events and the warranty months are saved in the checkout transaction; a void writes `SALE_VOIDED`; injected-failure tests for checkout and void | M25-06, M11-07, M14-01 | L |
| M25-08 | Print the **serial number and warranty end date** on the invoice and the receipt, and on the A4 invoice if present. **Done 2026-12-07:** the sale (`sales:get`, find by invoice) carries `serials` on each line; the 58/80 mm receipt and the invoice screen show them with the warranty end date; there is no A4 invoice in the app yet, so nothing to change there | M25-07, M13-02, M13-03 | M |
| M25-09 | Correct a mistyped serial number with a reason (`serial.edit`): a new history entry, the old one kept, audit entry. **Done 2026-12-07:** `SerialService.correctSerial` and the `serials:correct` channel (access `serial.edit`, a manager can approve a cashier); backfill of a placeholder is the same step with the reason `backfill`; the screen for it is part of the warranty lookup (`M25-11`) | M25-02, R12-05 | S |
| M25-10 | Tests: stock equals devices in stock after receive, sell, return, adjust, void and reversal; a serial is never in stock and sold at once; atomic saves; permissions; a store without the module sees no change in billing. **Done 2026-12-08:** `serialParity.test.ts`; also a guard (`TrackedGoodsGuard`) refuses no-invoice returns, supplier returns and supplier-note reversals of tracked products, so stock cannot drift. Returns on an invoice name their devices instead (`M25-13`) | M25-07 | M |

**Done when:** a shop can receive, hold and sell devices by serial number, and stock always matches the devices on the shelf.

---

## Phase 15 — Warranty and Device Returns

### M25 · Electronics Extension — warranty and returns

| ID | Task | Depends on | Size |
|---|---|---|---|
| M25-11 | **Warranty lookup** screen **Stock → Serial numbers** (already in the manifest): search by serial, IMEI, customer phone or invoice number; shows the device history, who bought it, the sale date, the warranty end date and **In warranty / Expired**. **Done 2026-12-08:** `SerialService.lookup` (`serials:lookup`), the `/serials` screen, and the correct / fill-in dialog of `M25-09` | M25-02, M25-07 | M |
| M25-12 | Warranty end date is **worked out** from the sale date and the months recorded on the sale line, so later changes to the product's warranty do not change devices already sold. **Done 2026-12-08:** the one function is `warrantyEndDate` in `src/shared/serials.ts`; the receipt, the invoice screen and the lookup all use it with the months copied onto the sale line; tests cover month-end dates, the store calendar, and a product warranty changed after the sale | M25-07 | S |
| M25-13 | **Device returns:** the return screen takes the serial number, checks it was sold on that invoice and has not been returned, asks for the condition (sealed, opened, faulty as decided in R12-03), and puts the device back in stock or marks it faulty (out of sellable stock). Refund rules are the same as 1.1 (cash, UPI or store credit, with the manager approval flow). **Done 2026-12-08:** `SerialService.planReturn` and `returnableDevices`, used by `ReturnService.create` and `findSale`; device picker on **Take a return**; `ReturnInputLine.serials`. The exchange takes a device back in the same way (`M25-14`) | M25-07, M16-02, M16-03, M16-08, R12-03 | L |
| M25-14 | **Exchange** of a device for another device or product, using the 1.1 exchange flow with serials on both sides. **Done 2026-12-08:** `ExchangeDialog` shows the device picker for the goods coming back and `CartLineSerials` for each replacement item; `findDeviceForSale` is shared with billing; `ExchangeInput.serialReason` for a device with no serial number | M25-13, M16-13 | M |
| M25-16 | The customer's **account page and statement** list the devices they bought and their warranty end dates. **Done 2026-12-08:** `SerialService.customerDevices`, channel `serials:customer-devices` (needs `customer.view`), `CustomerDevicesSection` on the account page, and a **DEVICES BOUGHT** list on the printed statement through `CustomerDevicesHook` | M25-11, M17-13 | S |
| M25-17 | Tests: return only the serial sold on that invoice; a returned faulty device is not sellable; an exchange keeps stock equal to devices in stock; permissions; audit. **Done 2026-12-08:** `serialReturns.test.ts` (returns) and `serialExchanges.test.ts` (exchange: faulty device set aside, replacement not in stock, wrong device count, device already returned, repeat key, audit, manager approval); all save nothing on a refusal and keep stock equal to devices in stock | M25-13 | M |

`M25-15` (warranty claims) is **not in Release 1.2** and is listed under Out of Release 1.2 Scope. Its number is kept so the other task numbers do not change.

**Done when:** a customer can bring back a device, and the shop can answer "is this still in warranty, and what happened to it?" in seconds.

---

## Phase 16 — Reports, Release Readiness

### M19 · Reports (Release 1.2 scope)

| ID | Task | Depends on | Size |
|---|---|---|---|
| M19-16 | **Devices in stock** report: by product, with each serial, the date received and the supplier; a **status filter** that includes **Faulty** (returned and set aside, not sellable); a **placeholder indicator** on devices still on a `PENDING-SERIAL-` number; CSV export. **Done 2026-12-08:** `DeviceReportService.inStock`, channel `reports:devices-in-stock`, **Devices in stock** tab | M25-04 | S |
| M19-17 | **Warranty report:** warranties ending in the next 30 / 60 / 90 days; CSV export. **Done 2026-12-08:** `DeviceReportService.warranty`, channel `reports:warranty`, **Warranty** tab | M25-12 | S |
| M19-18 | **Devices sold** report: serial, buyer, invoice, date, warranty end; by day and by product; a **placeholder indicator** on devices sold under a `PENDING-SERIAL-` number; CSV export. **Done 2026-12-08:** `DeviceReportService.sold`, channel `reports:devices-sold`, **Devices sold** tab; voided sales are left out and a device that came back is marked | M25-07 | S |
| M19-19 | Reconciliation test: devices in stock, sold, returned and faulty add up to every device ever received; the stock report equals the serial report. **Done 2026-12-08:** `serialReconciliation.test.ts` | M19-16, M19-18 | M |

### M20 · Backup & Restore (Release 1.2 scope)

| ID | Task | Depends on | Size |
|---|---|---|---|
| M20-09 | Extend the backup → restore → consistency test to include serial history; restore a 1.1 backup into 1.2 and keep every figure. **Done 2026-12-08:** `backupRelease12.test.ts` | M20-08, M25-01 | S |

### M30 · QA & Release

| ID | Task | Depends on | Size |
|---|---|---|---|
| M30-16 | Upgrade test: a 1.1 database with real sales and returns → 1.2 migrations; safety backup made; no existing figure changes; a grocery store sees no new screen. **Done 2026-12-08:** `upgradeFromRelease11.test.ts` | M30-11, M25-01 | M |
| M30-17 | Keyboard-only test: receive devices, sell one by serial, look up its warranty, return it. **Done 2026-12-08:** `keyboardDeviceFlow.test.tsx` | M30-12, M25-13 | S |
| M30-18 | Failure-scenario tests: crash mid receipt with serials, mid sale with serials, mid return; nothing half-saved. **Done 2026-12-08:** `serialFailures.test.ts` | M30-13, M25-07 | M |
| M30-19 | Performance: 50,000 serials; serial lookup, billing by serial and the stock report stay within the PRD §11 targets. **Done 2026-12-08:** `serialPerformance.perf.test.ts` | M30-14, M25-11 | M |
| M30-20 | Acceptance test plan for Release 1.2 (extends PRD §12 and `ACCEPTANCE_1_1.md`). **Done 2026-12-08:** [`ACCEPTANCE_1_2.md`](ACCEPTANCE_1_2.md) | All | M |
| DOC-05 | User guide: receiving devices, selling by serial, warranty lookup, device returns. **Done 2026-12-08:** [`user-guide-release-1-2.md`](../user-guide-release-1-2.md) | All | M |
| DOC-06 | Release notes: what changed, how to switch the module on, how to enter serials for stock already on the shelf, how to roll back | M30-16 | S |
| DEMO-01 | A demo data script for an electronics shop (phones, a TV, accessories, sales, a return), like `release11Store.seed.ts` | M25-17 | S |
| PILOT-03 | Pilot in one electronics or mobile shop; consented feedback and stock-accuracy checks (count the shelf against **Devices in stock** each week) | All | L |

---

## Suggested Order

1. **Phase 13** decisions (one week at most). Do not start Phase 14 without `R12-01`.
2. **Phase 14** serials: `M25-01` to `M25-03`, then receiving (`M25-04`, `M25-05`), then billing and checkout (`M25-06`, `M25-07`), then printing (`M25-08`).
3. **Phase 15** warranty lookup and returns. Warranty claims (`M25-15`) are out of this release.
4. **Phase 16** reports, upgrade tests, acceptance, pilot.

Rough total: about 10–12 weeks for one developer; 7–8 with two (receiving and billing in one stream, lookup, reports and printing in the other once `M25-02` is done).

**Risks to watch**

- **Go-live is the hard part.** A shop with 200 phones on the shelf must enter 200 serial numbers before it can sell by serial. `M25-05` must make this fast (paste a list, scan one by one), or owners will not switch it on.
- **Counter speed.** Asking for a serial on every device must not slow billing. Scanning a serial should add the item with no other step.
- **Stock drift.** Any code path that changes stock without touching serials breaks the main rule. `M25-10` and `M19-19` exist to catch this.

---

## Decisions

### Answered (2026-12-07)

| Decision | Answer | Where |
|---|---|---|
| Serial unique per product, or across the whole store? | A standard serial is unique per product; a 15-digit IMEI is unique across the whole store (both slots) | `docs/electronics.md` §2.1 |
| Enforce the IMEI check digit, or only warn? How to store a second IMEI? | Warn only. One device record with `serial_primary` and `serial_secondary`, found by either and handled together | `docs/electronics.md` §2.1 |
| May a device be sold with no serial? | Blocked by default. `serial.override` with a reason, through a `PENDING-SERIAL-<id>` placeholder made when stock comes in | `docs/electronics.md` §7 |
| Warranty: start, length, extended warranty | From the sale date; months set per product and copied onto the sale line; paid extended warranty is deferred | `docs/electronics.md` §2.2 |
| Return window and condition rules for devices | The existing 7-day window; sealed or opened goes back into stock or to faulty (no extra approval for opened: every return already needs a manager, who is recorded); faulty always goes to faulty | `docs/returns.md` §16 |
| Are warranty claims needed in 1.2? | No. Lookup is enough; claims (`M25-15`) are deferred | Out of Release 1.2 Scope, below |

### Still open

| Decision | Blocks |
|---|---|
| Wording on the invoice for serial and warranty (confirm or change) | M25-08 |
| Default tax class and HSN codes offered for an electronics store at setup (to be confirmed by a GST practitioner). **Not seeded in `1.2.0`**; it does not block `R12-06` any more | Release candidate |
| Reference store size for the new reports (extends the 1.1 size decision) | M30-19 |
| Which pilot shop, and how many devices it will enter on day one | PILOT-03 |

---

## Out of Release 1.2 Scope (deferred)

- **Warranty claims (`M25-15`), built in Release 1.2.2 (see `RELEASE_1_2_2_TASKS.md`):** record a claim on a sold device (date, problem, opened by) and move it through *with service centre → repaired / replaced / rejected*; a replacement gives the customer another serial under the same warranty, with no money and no change to the sale. This also postpones the open-claims part of the warranty report, claim tests, and the `warranty.manage` permission itself, which is added with the claims (`docs/electronics.md` §10).
- Paid **extended warranty**, and a separate manufacturer warranty (extended warranty may carry its own tax treatment: needs the GST practitioner).
- **Built in Release 1.2.2 (`M15-20` to `M15-22`):** returning faulty devices **to the supplier** and supplier credit notes (waits for the GST answer, as `M15-13` and `M15-14` do in 1.1). In 1.2 a supplier return of a serial-tracked product is **refused** with a clear message (`docs/electronics.md` §6.2).
- Repair job cards, spare parts and service charges (a repair shop is a different product from a retail shop).
- Hire-purchase, EMI and finance tie-ups.
- Trade-in and second-hand devices, and buy-back pricing.
- Manufacturer warranty registration online or by API.
- Bundles and combo offers with a free accessory.
- Restaurant ordering, tables and kitchen tickets (M26, Release 1.3).
- Pharmacy batches, expiry and regulated workflows (M27, Release 1.4).
- Multi-counter and multi-store synchronization (M28, Release 2).
- Licensing, activation and auto-update (M29, open decision).
