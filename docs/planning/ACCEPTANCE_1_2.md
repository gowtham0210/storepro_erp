# Release 1.2 acceptance test plan (`M30-20`)

This extends the MVP plan in [PRD §12](PRD.md) and the Release 1.1 plan in
[ACCEPTANCE_1_1.md](ACCEPTANCE_1_1.md). Release 1.2 (the Electronics module) can be released only when
every area below is **Pass**, or has a written reason it is not needed. The MVP and 1.1 areas must still
pass; this file adds the new ones.

Results are tracked in section 17 of this file. Each row says how the case is checked:

- **Auto** means a test in the repository checks it on every push. The file is named in the row.
- **Manual** means a person does the steps on a real computer and writes the result down.

Status words: **Pass**, **Fail**, **Not run**, **Waiting** (cannot be done until something outside
the code is decided). A failed case is a defect: it gets fixed and the case is run again.

The last full automated run was on 2026-12-08 (189 test files and 1,739 unit, integration and component
tests, and the 1.2 speed tests run with `npm run test:perf`). Cases marked Auto and Pass below were part
of that run. The end-to-end tests in `e2e/` were **not** run today; they run in CI. The keyboard-only
case for devices (KB-04) is a component test, not an end-to-end test, and says so.

Three rules from the plan carry the most weight, and have their own sections: **stock always equals the
devices in stock** (section 9), **one business event is saved whole or not at all** (section 12), and
**a shop without Electronics sees nothing new** (section 14).

---

## 1. Serial tracking on a product, and going live

| ID    | What is checked                                                                                                   | How                                                                         | Status |
| ----- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| SN-01 | The serial tables, the history and the status views exist, and the database itself refuses a double sale, a double return, a return on the wrong invoice and a duplicate serial | Auto: `db/serialSchema.test.ts`                  | Pass   |
| SN-02 | Tracking can be switched on only at zero stock, for a product that tracks stock and counts whole units; it can be switched off only when no device is in stock or faulty | Auto: `electronics/serialService.test.ts`, `renderer/electronics/serialTracking.test.tsx` | Pass |
| SN-03 | Warranty months must be 0 to 120 whole months, can be changed alone, and a change never alters a device already sold | Auto: `electronics/serialService.test.ts`, `electronics/serialSales.test.ts` | Pass |
| SN-04 | A product that already has stock goes live with the Enable serial tracking flow: count out, switch on, count in with a serial for every unit, all in one save | Auto: `electronics/serialStock.test.ts`, `renderer/electronics/stockSerials.test.tsx` | Pass |
| SN-05 | Opening stock can be brought in by CSV: preview first, every problem listed with its row, all rows or none | Auto: `electronics/serialStock.test.ts`, `renderer/electronics/stockSerials.test.tsx` | Pass |
| SN-06 | A shop with 200 phones on the shelf can enter all 200 serial numbers (paste a list, or scan one by one) in a few minutes | Manual: during the pilot (section 16); time it | Not run |

## 2. Serial and IMEI rules

| ID    | What is checked                                                                                                   | How                                                                         | Status |
| ----- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| SR-01 | Blank, badly shaped and spaced serials are refused; typed text is cleaned; an IMEI is kept as 15 digits           | Auto: `shared/serials.test.ts`, `electronics/serialService.test.ts`, `renderer/electronics/serialEntry.test.ts` | Pass |
| SR-02 | An ordinary serial is unique per product; a 15-digit IMEI is unique across the whole store, in either slot; the existing device is named | Auto: `electronics/serialService.test.ts` | Pass |
| SR-03 | A Dual-SIM phone is one device found by either IMEI; a second IMEI needs a 15-digit IMEI first                    | Auto: `electronics/serialService.test.ts`, `electronics/serialReceiving.test.ts` | Pass |
| SR-04 | A failed IMEI check digit is a warning, not an error: the entry goes on only when confirmed                       | Auto: `electronics/serialService.test.ts`, `electronics/serialStock.test.ts` | Pass |
| SR-05 | A device with no serial gets a `PENDING-SERIAL` placeholder, only with `serial.override` and a reason; a manager can approve a cashier's request and is recorded | Auto: `electronics/serialService.test.ts`, `electronics/serialSales.test.ts` | Pass |
| SR-06 | A mistyped serial is corrected with a reason, the old value stays in the history, the device is found by the new one; a placeholder is filled in the same way | Auto: `electronics/serialLookup.test.ts`, `renderer/electronics/serialLookup.test.tsx` | Pass |
| SR-07 | A written-off device's serial stays reserved and cannot be entered again                                         | Auto: `electronics/serialService.test.ts`                                   | Pass   |

## 3. Receiving devices

| ID    | What is checked                                                                                                   | How                                                                         | Status |
| ----- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| RC-01 | Posting a receipt saves one device and one history entry for each serial, in stock, and stock follows            | Auto: `electronics/serialReceiving.test.ts`                                 | Pass   |
| RC-02 | The count of serials must equal the units; a duplicate is refused with the name of the existing device and nothing is saved | Auto: `electronics/serialReceiving.test.ts`                       | Pass   |
| RC-03 | A receipt with tracked and plain items together works; a draft keeps no serials and takes them when posted        | Auto: `electronics/serialReceiving.test.ts`                                 | Pass   |
| RC-04 | The receiving screen shows a serial box only for tracked items, counts "n of N entered", and shows what the main program refused beside the line | Auto: `renderer/electronics/receiptSerials.test.tsx` | Pass |
| RC-05 | Adjustments, damage, loss and count corrections name the devices affected; a missing or wrong device is refused   | Auto: `electronics/serialStock.test.ts`, `renderer/electronics/stockSerials.test.tsx` | Pass |
| RC-06 | The receipt audit entry lists the serials and their count                                                         | Auto: `electronics/serialReceiving.test.ts`                                 | Pass   |

## 4. Selling devices

| ID    | What is checked                                                                                                   | How                                                                         | Status |
| ----- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| SL-01 | A checkout marks each device sold on its line with the warranty months, and stock follows; a mixed bill of devices and plain goods works | Auto: `electronics/serialSales.test.ts` | Pass |
| SL-02 | A device already sold, written off, of another product, named twice, or sold in the meantime is refused with its status, and nothing is saved | Auto: `electronics/serialSales.test.ts` | Pass |
| SL-03 | The number of devices must equal the units sold, and devices cannot be named for a plain item                      | Auto: `electronics/serialSales.test.ts`                                     | Pass   |
| SL-04 | Repeating the same checkout key sells the devices only once                                                       | Auto: `electronics/serialSales.test.ts`                                     | Pass   |
| SL-05 | Scanning or typing a serial in the scan box puts the device on the bill; a serial under a line fills it; a tracked item cannot be paid until every device is named | Auto: `renderer/electronics/billingSerials.test.tsx` | Pass |
| SL-06 | A held bill keeps its devices and checks them again on resume; nothing is reserved, so two held bills may name one device and only one can be paid | Auto: `electronics/serialSales.test.ts`, `electronics/serialParity.test.ts` | Pass |
| SL-07 | Voiding a sale puts each device back in stock in the same step; a sale whose device came back cannot be voided     | Auto: `electronics/serialSales.test.ts`, `electronics/serialReturns.test.ts` | Pass  |
| SL-08 | A device with no serial can be sold only with `serial.override` and a reason, which is kept on the sale            | Auto: `electronics/serialSales.test.ts`                                     | Pass   |
| SL-09 | Scanning a device is as fast as scanning an ordinary item: one scan adds it, with no other step                    | Manual: a cashier with a scanner, during the pilot                          | Not run |

## 5. Printing

| ID    | What is checked                                                                                                   | How                                                                         | Status |
| ----- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| PT-01 | The receipt and the invoice screen show each device's serial number and warranty end date, also for a voided sale, and a corrected serial shows as corrected | Auto: `electronics/serialSales.test.ts`, `renderer/electronics/saleInvoiceSerials.test.tsx` | Pass |
| PT-02 | The printed account statement ends with a DEVICES BOUGHT list, and has none for a customer without devices or with the module off | Auto: `electronics/serialCustomerDevices.test.ts` | Pass |
| PT-03 | The wording for serial and warranty on the invoice is confirmed by the owner (an open decision)                    | Waiting for the owner's answer (`RELEASE_1_2_TASKS.md`, still open)         | Waiting |
| PT-04 | Receipts and statements with devices print correctly on each supported printer (58 mm and 80 mm)                   | Manual (MVP `M30-10` device list)                                           | Not run |

## 6. Warranty lookup

| ID    | What is checked                                                                                                   | How                                                                         | Status |
| ----- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| WL-01 | A device is found by serial, IMEI, invoice number or customer phone; its history, buyer, sale date and warranty end are shown | Auto: `electronics/serialLookup.test.ts`, `renderer/electronics/serialLookup.test.tsx` | Pass |
| WL-02 | The last day of warranty counts as covered; the end date is worked out from the sale date and the months on the sale line, clamped to month end, in the store's calendar | Auto: `shared/serials.test.ts`, `electronics/serialLookup.test.ts` | Pass |
| WL-03 | A voided sale, a returned device and a sale with 0 months show no active warranty, and say why                     | Auto: `electronics/serialLookup.test.ts`, `electronics/serialReturns.test.ts` | Pass |
| WL-04 | At most 25 devices are shown, and the screen says when there are more                                              | Auto: `electronics/serialLookup.test.ts`                                    | Pass   |
| WL-05 | The customer's account page lists the devices they bought, newest first, with warranty state; a resold device moves to its new buyer | Auto: `electronics/serialCustomerDevices.test.ts`, `renderer/electronics/customerDevices.test.tsx` | Pass |
| WL-06 | A shop owner answers "is this phone still in warranty, and who bought it?" for five real devices in under a minute each | Manual: during the pilot                                              | Not run |

## 7. Returns and exchanges of devices

| ID    | What is checked                                                                                                   | How                                                                         | Status |
| ----- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| DR-01 | A sealed or opened device goes back into stock; a faulty device is set aside, is not sellable, and stock does not change; a device can be written off; one return can send devices to different places | Auto: `electronics/serialReturns.test.ts` | Pass |
| DR-02 | Only a device sold on that invoice can come back, once; a device sold again cannot be returned on the old invoice; the number of devices must equal the units | Auto: `electronics/serialReturns.test.ts` | Pass |
| DR-03 | A faulty device can never be put back into stock                                                                  | Auto: `electronics/serialReturns.test.ts`, database rule in `db/serialSchema.test.ts` | Pass |
| DR-04 | A return without devices named, or without an invoice, for a tracked product is refused with nothing saved         | Auto: `electronics/serialParity.test.ts`                                    | Pass   |
| DR-05 | A cashier needs a manager to take a device back; the manager is recorded on the device history                     | Auto: `electronics/serialReturns.test.ts`, `electronics/serialExchanges.test.ts` | Pass |
| DR-06 | The return screen lists each line's devices, says which cannot come back and why, and has no quantity box          | Auto: `renderer/electronics/returnDevices.test.tsx`                         | Pass   |
| DR-07 | An exchange takes one device back and sells another in one step: the faulty device is set aside, the replacement is sold, refusals save nothing, a repeat key does it once | Auto: `electronics/serialExchanges.test.ts`, `renderer/electronics/exchangeDevices.test.tsx` | Pass |
| DR-08 | The audit entries for returns and exchanges list each device and its condition                                    | Auto: `electronics/serialReturns.test.ts`, `electronics/serialExchanges.test.ts` | Pass |
| DR-09 | A customer brings back a real phone, and the cashier finishes the return, with refund, in under two minutes        | Manual: during the pilot                                                    | Not run |

## 8. Reports

| ID    | What is checked                                                                                                   | How                                                                         | Status |
| ----- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| RP-01 | Devices in stock lists each device with serial, date received and supplier, filtered by in stock, faulty, written off, sold or all, with a placeholder mark and totals | Auto: `electronics/serialReports.test.ts`, `renderer/electronics/deviceReports.test.tsx` | Pass |
| RP-02 | Warranty lists warranties ending in 30, 60 or 90 days, soonest first, with the customer's phone                    | Auto: `electronics/serialReports.test.ts`                                   | Pass   |
| RP-03 | Devices sold lists devices in a period with buyer, invoice and warranty end, counts by day and product; a voided sale is left out and a returned device is marked | Auto: `electronics/serialReports.test.ts` | Pass |
| RP-04 | All three save as CSV; they need the same permission as other exports and are refused while Electronics is off     | Auto: `electronics/serialReports.test.ts`, `ipc/accessControl.test.ts`      | Pass   |
| RP-05 | After a long mixed run (receive, sell, return, void, exchange, write off), in stock + sold + faulty + written off equals every device ever received, and the stock report equals the device report | Auto: `electronics/serialReconciliation.test.ts` | Pass |
| RP-06 | The device reports are fast on 50,000 devices (each under 250 ms; CSV of every device under 1 second)              | Auto: `electronics/serialPerformance.perf.test.ts` (`npm run test:perf`)    | Pass (2026-12-08) |
| RP-07 | A shop owner agrees each device report matches the shelf and their own records for a real week                     | Manual: during the pilot                                                    | Not run |

## 9. Stock equals devices (the most important rule)

| ID    | What is checked                                                                                                   | How                                                                         | Status |
| ----- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| SP-01 | After receive, sell, void, adjust out, adjust in and count, the stock count equals the devices in stock for every tracked product | Auto: `electronics/serialParity.test.ts`                      | Pass   |
| SP-02 | A device is never in stock and sold at once; the database refuses a second sale                                    | Auto: `electronics/serialParity.test.ts`, `db/serialSchema.test.ts`         | Pass   |
| SP-03 | Switching tracking on for stock already on the shelf, and the CSV import, keep stock equal to devices              | Auto: `electronics/serialParity.test.ts`                                    | Pass   |
| SP-04 | Every other way stock could change without a device (no-invoice return, supplier return, reversing a supplier note) is refused for a tracked product with nothing saved | Auto: `electronics/serialParity.test.ts` | Pass |
| SP-05 | The check view `v_serial_stock_parity` is empty after every case above, and after a backup restore                 | Auto: the files above, and `backup/backupRelease12.test.ts`                 | Pass   |
| SP-06 | The shelf is counted against **Devices in stock** each week for the pilot, and every difference is explained        | Manual: during the pilot                                                    | Not run |

## 10. Backup, restore and upgrade

| ID    | What is checked                                                                                                   | How                                                                         | Status |
| ----- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| BU-01 | A backup of a store with a full device history restores with every device, history entry, warranty and device report exactly as it was; the history still cannot be changed; the store carries on selling and taking devices back | Auto: `backup/backupRelease12.test.ts` | Pass |
| BU-02 | A Release 1.1 backup restored into 1.2 keeps every figure, adds no device rows and leaves Electronics off          | Auto: `backup/backupRelease12.test.ts`                                      | Pass   |
| BU-03 | A Release 1.1 database opened by 1.2 runs only the two 1.2 migrations, makes a safety backup first (and it is unchanged), and no existing row or view changes | Auto: `db/upgradeFromRelease11.test.ts` | Pass |
| BU-04 | The only things the upgrade adds are the five empty device tables and the two new permissions; a cashier gets neither | Auto: `db/upgradeFromRelease11.test.ts`                                  | Pass   |
| BU-05 | The safety backup can be restored to roll back to 1.1                                                             | Auto: `backup/backupRelease12.test.ts`. Manual: follow `docs/backup-and-recovery.md` on a copy of a real store file | Auto Pass, Manual Not run |
| BU-06 | Upgrade on a real Windows computer, from the installed 1.1 to the 1.2 installer                                    | Manual (same checklist as MVP `M30-09`, run with the 1.2 installer)         | Not run |

## 11. Failures and restarts

| ID    | What is checked                                                                                                   | How                                                                         | Status |
| ----- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| FR-01 | A receipt of devices that fails on a device, or at the last audit entry, keeps none of them, uses no receipt number, and works once when tried again | Auto: `electronics/serialFailures.test.ts` | Pass |
| FR-02 | A sale of devices that fails on a device, or at the last step, keeps no sale, no warranty, no payment and no invoice number, and works once when tried again | Auto: `electronics/serialFailures.test.ts`, `electronics/serialSales.test.ts` | Pass |
| FR-03 | A void that fails keeps the sale and the devices sold                                                              | Auto: `electronics/serialFailures.test.ts`                                  | Pass   |
| FR-04 | A return of devices that fails keeps no return and no refund and works once when tried again                        | Auto: `electronics/serialFailures.test.ts`, `electronics/serialReturns.test.ts` | Pass |
| FR-05 | An exchange that fails on the replacement, or at the last audit entry, undoes the return half too                   | Auto: `electronics/serialFailures.test.ts`                                  | Pass   |
| FR-06 | A real process killed with no warning while writing a receipt, a sale or a return of devices leaves none of it; a sale committed just before the kill is whole | Auto: `electronics/serialFailures.test.ts` | Pass |
| FR-07 | Pull the power on a real computer in the middle of a device sale and a device return, then restart: nothing half-saved, stock equals devices | Manual | Not run |

## 12. Keyboard-only use and speed

| ID    | What is checked                                                                                                   | How                                                                         | Status |
| ----- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| KB-04 | Receive devices, sell one by serial (scan, F12, complete), look up its warranty and take it back as faulty, each with Tab, Enter and typing and no mouse click | Auto: `renderer/electronics/keyboardDeviceFlow.test.tsx` (a component test, not an end-to-end test; a drop-down choice is sent as the change a browser makes) | Pass (2026-12-08) |
| KB-05 | The same flow with a real keyboard and scanner in the installed app                                                | Manual: during the pilot                                                    | Not run |
| SP-07 | Finding a device while billing is under 100 ms, a lookup under 300 ms, a 5-device checkout under 500 ms with 50,000 devices | Auto: `electronics/serialPerformance.perf.test.ts` (`npm run test:perf`) | Pass (2026-12-08) |
| SP-08 | Receiving 100 devices, taking a device back, the stock report, and the check that stock equals devices stay inside their targets with 50,000 devices | Auto: `electronics/serialPerformance.perf.test.ts` | Pass (2026-12-08) |
| SP-09 | The speed targets are met on the reference hardware (the numbers so far are from a development machine)            | Manual: run `npm run test:perf` once the reference machine is chosen (PRD §15) | Not run |

## 13. Permissions and audit

| ID    | What is checked                                                                                                   | How                                                                         | Status |
| ----- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| PA-04 | `serial.edit` and `serial.override` are given to administrators and managers only; a cashier needs a manager's approval; nothing already granted changes | Auto: `auth/rolePermissions.test.ts`, `db/upgradeFromRelease11.test.ts` | Pass |
| PA-05 | Every new request is closed to roles without its permission and refused while Electronics is off                   | Auto: `ipc/accessControl.test.ts`, `ipc/handlers/handlers.test.ts`                   | Pass   |
| PA-06 | Every action that changes a device writes an audit entry with the devices, their condition and who approved it     | Auto: the tests of each service check the entry; `docs/audit-log.md` lists them | Pass |
| PA-07 | A cashier can sell devices but cannot void a sale or take a device back without a manager                          | Auto: `electronics/serialParity.test.ts`, `electronics/serialReturns.test.ts` | Pass |

## 14. A shop without Electronics sees nothing new

| ID    | What is checked                                                                                                   | How                                                                         | Status |
| ----- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ |
| NC-01 | With Electronics off, billing, receiving, returns and statements read and work exactly as in 1.1: no serial box, no extra step, no DEVICES BOUGHT list | Auto: `renderer/electronics/billingSerials.test.tsx`, `renderer/electronics/receiptSerials.test.tsx`, `electronics/serialReceiving.test.ts`, `electronics/serialCustomerDevices.test.ts` | Pass |
| NC-02 | The Serial numbers screen and the three device report tabs do not appear, and their requests are refused           | Auto: `renderer/electronics/deviceReports.test.tsx`, `renderer/setup/modules.test.tsx`, `ipc/accessControl.test.ts` | Pass |
| NC-03 | A grocery store upgraded from 1.1 keeps every figure and its printed statement; Electronics stays off; switching it on later changes none of the old figures | Auto: `db/upgradeFromRelease11.test.ts` | Pass |
| NC-04 | A product that used to track serials, with the module switched off, bills as before and its tables stay as they were | Auto: `electronics/serialParity.test.ts`                              | Pass   |
| NC-05 | A plain product in an electronics shop (a cable, a case) is sold and returned as before                            | Auto: `electronics/serialReceiving.test.ts`, `electronics/serialSales.test.ts`, `electronics/serialParity.test.ts` | Pass |

## 15. Installation and hardware

| ID    | What is checked                                                              | How                                                         | Status |
| ----- | ---------------------------------------------------------------------------- | ----------------------------------------------------------- | ------ |
| IH-03 | Clean install of the 1.2 installer on a supported Windows version            | Manual (MVP `M30-09` checklist)                             | Not run |
| IH-04 | A barcode scanner that types serial and IMEI labels (including the Enter key) fills the serial boxes correctly | Manual (MVP `M30-10` device list, with serial labels) | Not run |

The MVP tasks `M30-05`, `M30-09`, `M30-10` and the code-signing certificate are still on hold, so IH-03,
IH-04, PT-04 and BU-06 depend on them being done first.

## 16. Pilot (`PILOT-03`)

This cannot be done by developers alone. It needs one electronics or mobile-phone shop. The pilot has not
started: no shop has been chosen (an open decision in `RELEASE_1_2_TASKS.md`).

| ID    | What is checked                                                                                              | Status |
| ----- | ------------------------------------------------------------------------------------------------------------ | ------ |
| PI-07 | The shop agrees in writing to take part, and what is collected is agreed with them (no more than is needed)  | Not run |
| PI-08 | Day one: the shop's real stock on the shelf is entered with serial numbers (SN-06), and the count is agreed with **Devices in stock** | Not run |
| PI-09 | For two weeks, every week the shelf is counted against **Devices in stock**. Any difference is written down with its cause | Not run |
| PI-10 | Warranty questions from real customers are answered with the lookup screen, and any wrong or missing answer is written down (WL-06) | Not run |
| PI-11 | A real device return, and a real exchange, are done on the counter (DR-09)                                    | Not run |
| PI-12 | Feedback is collected at the end of week one and week two (what was slow, confusing or missing)               | Not run |
| PI-13 | Target: zero unexplained stock differences, and no unresolved critical defects                                | Not run |

## 17. Results log

Add one line each time a case is run by hand, or when an automated case fails and is fixed. Do not
delete lines.

| Date       | Case                | Result | Who    | Notes                                                                                                     |
| ---------- | ------------------- | ------ | ------ | --------------------------------------------------------------------------------------------------------- |
| 2026-12-08 | All Auto rows       | Pass   | Claude | Full run: 189 test files, 1,739 unit, integration and component tests. The e2e tests were not run today.  |
| 2026-12-08 | SP-07, SP-08, RP-06 | Pass   | Claude | 50,000 devices on a development machine, all well inside the targets; no query needed changing.           |
| 2026-12-08 | BU-01 to BU-04      | Pass   | Claude | Backup and restore with device history, and a Release 1.1 database upgraded to 1.2, with no figure changed. |

## 18. Release decision

Release 1.2 goes out when:

1. Every row in sections 1 to 15 is **Pass**, except rows that are **Waiting** and have a written decision
   that they can wait (PT-03 only, if the owner's wording is not in by release day, in which case the
   current wording stays).
2. The pilot in section 16 has run for two weeks with the PI-13 target met.
3. There are no known unresolved critical defects.
4. `CHANGELOG.md`, the user guide, the release notes and `docs/backup-and-recovery.md` are up to date
   (`DOC-05`, `DOC-06`).
5. Warranty claims (`M25-15`) are **not** a condition: they are not in Release 1.2.
