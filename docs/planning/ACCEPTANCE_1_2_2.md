# Release 1.2.2 acceptance test plan (`R122-02`)

This extends [ACCEPTANCE_1_2.md](ACCEPTANCE_1_2.md). Release 1.2.2 adds warranty claims, devices going
back to the supplier, and A4 invoices for every store (plan: [RELEASE_1_2_2_TASKS.md](RELEASE_1_2_2_TASKS.md)).
It can be released only when every area below is **Pass**, or has a written reason it is not needed. The
1.2 areas must still pass.

Each row says how the case is checked:

- **Auto** means a test in the repository checks it on every push. The file is named in the row.
- **Manual** means a person does the steps on a real computer and writes the result down.

Status words: **Pass**, **Fail**, **Not run**, **Waiting** (cannot be done until something outside the code
is decided). A failed case is a defect: it gets fixed and the case is run again.

The last full automated run was on 2026-12-13: 241 test files and 2,366 unit, integration and component
tests; the end-to-end tests for warranty claims, modules, accessibility and billing (18 tests); and the
1.2 speed tests with `npm run test:perf`. Cases marked Auto and Pass were part of that run.

Three rules carry the most weight: **a claim never moves stock**, **stock always equals the devices in
stock** (also after a device goes back to the supplier), and **a refused step saves nothing**.

---

## 1. Warranty claims

| ID    | What is checked                                                                                                  | How                                                                                 | Status |
| ----- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------ |
| WC-01 | The claim tables, the status view and the rules in the database exist; a claim cannot be changed in the wrong order, and old devices keep every event and status | Auto: `db/warrantyClaimSchema.test.ts`                                  | Pass   |
| WC-02 | A claim opens on a sold device with a problem; a device out of warranty needs `warranty.manage` and a reason (D2); a second open claim on one device is refused | Auto: `electronics/warrantyClaims.test.ts`                  | Pass   |
| WC-03 | A claim goes to the service centre, comes back repaired, replaced or rejected, is handed back or cancelled; each step is allowed only from its own state | Auto: `electronics/warrantyClaims.test.ts`, `electronics/warrantyClaimsPhase.test.ts` | Pass |
| WC-04 | A replacement keeps the old warranty end date unless a note gives another (D4); the new serial never touches stock (D1); stock still equals devices | Auto: `electronics/warrantyClaims.test.ts`, `electronics/warrantyClaimsPhase.test.ts` | Pass |
| WC-05 | A refused step saves nothing: no event, no audit entry, no stock change                                          | Auto: `electronics/warrantyClaimsPhase.test.ts`                                     | Pass   |
| WC-06 | Each step writes one audit entry about its claim                                                                 | Auto: `electronics/warrantyClaimsPhase.test.ts`; `docs/audit-log.md` lists them     | Pass   |
| WC-07 | The claim screens: open, send, repaired, replace, reject, hand back, cancel; the claims tab and a device's history show them | Auto: `renderer/electronics/warrantyClaims.test.tsx`                    | Pass   |
| WC-08 | A claim from opening to handing over a new device, by keyboard only, in the real built app                       | Auto: `e2e/warranty-claims.spec.ts`                                                 | Pass   |
| WC-09 | The claim slip prints on a receipt printer, on A4 and as PDF                                                     | Auto: `electronics/warrantyClaimSlip.test.ts`. Real printers: Manual (see section 6, A4-13) | Pass for the data; real printer Not run |
| WC-10 | The open-claims report shows claims by age and by product, in the app and as CSV                                 | Auto: `electronics/openClaimsReport.test.ts`, `e2e/warranty-claims.spec.ts`          | Pass   |

## 2. Devices going back to the supplier

| ID    | What is checked                                                                                                  | How                                                                                 | Status |
| ----- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------ |
| SD-01 | A purchase return of an item with serial numbers names one device for each unit, each from that bill line; an in-stock device lowers stock by one | Auto: `purchasing/supplierReturnDevices.test.ts`                  | Pass   |
| SD-02 | A faulty device goes back without lowering stock again (D5); stock equals devices after every step               | Auto: `purchasing/supplierReturnDevices.test.ts`, `db/warrantyClaimSchema.test.ts`  | Pass   |
| SD-03 | A device with no supplier bill, another bill line, sold, already sent back, written off, chosen twice, or the wrong count is refused with a plain message, and nothing is saved (D6) | Auto: `purchasing/supplierReturnDevices.test.ts` | Pass |
| SD-04 | Reversing a return puts each device back in stock or back as faulty, as it was, even if Electronics is now off   | Auto: `purchasing/supplierReturnDevices.test.ts`                                    | Pass   |
| SD-05 | Items without serial numbers go back by quantity exactly as before                                               | Auto: `purchasing/supplierReturnDevices.test.ts`, `renderer/purchasing/supplierReturns.test.tsx` | Pass |
| SD-06 | The Send goods back screen shows a tick list of devices with faulty ones marked; the Details list the devices; Devices in stock has a With supplier filter | Auto: `renderer/purchasing/supplierReturns.test.tsx`, `renderer/electronics/deviceReports.test.tsx` | Pass |
| SD-07 | The audit entry and the device history name each device sent back                                                | Auto: `purchasing/supplierReturnDevices.test.ts`                                    | Pass   |
| SD-08 | GST on supplier returns is still not worked out (D7)                                                             | Waiting: needs the GST practitioner (A4-01)                                         | Waiting |

## 3. A4 invoices for every store

| ID    | What is checked                                                                                                  | How                                                                                 | Status |
| ----- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------ |
| AF-01 | A store without Electronics that does not switch A4 on sees nothing new; the A4 channels refuse with a clear message | Auto: `printing/a4Regression.test.ts`, `printing/invoicePrinter.test.ts`, `renderer/printing/invoicePrinter.test.tsx` | Pass |
| AF-02 | A store that switches A4 on prints the A4 invoice, credit note, statement, repayment receipt and supplier documents, with no device lines when there are none | Auto: `printing/invoicePrint.test.ts`, `printing/creditNoteA4.test.ts`, `renderer/printing/*A4Screens.test.tsx` | Pass |
| AF-03 | An electronics store works as before                                                                             | Auto: `printing/invoiceDevices.test.ts`, `printing/a4Regression.test.ts`            | Pass   |
| AF-04 | A4 documents on real printers (A4-13 in the task list)                                                           | Manual                                                                              | Not run |

## 4. Upgrade, backup and restore

| ID    | What is checked                                                                                                  | How                                                                                 | Status |
| ----- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------ |
| UP-01 | A real 1.2.1 database (sales, returns, a void, faulty and written-off devices, a corrected serial, a placeholder) opens in 1.2.2: a safety copy is made, every event, status, warranty and stock figure is the same | Auto: `db/warrantyClaimSchema.test.ts` (upgrade from 0024) | Pass |
| UP-02 | A 1.1 database still upgrades to 1.2.2 and keeps every figure; a grocery store sees nothing new                  | Auto: `db/upgradeFromRelease11.test.ts`, `backup/backupRelease12.test.ts`           | Pass   |
| BU-05 | A backup holding claims and devices sent back restores into a blank store with every row and report the same, and the store keeps working | Auto: `backup/backupRelease122.test.ts`                              | Pass   |
| BU-06 | A 1.2.1 backup file with devices restored into 1.2.2                                                             | Manual: restore a backup made by the installed 1.2.1 (a 1.2.1 file cannot be written by the current code) | Not run |

## 5. Speed with 50,000 devices

| ID    | What is checked                                                                                                  | How                                                                                 | Status |
| ----- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------ |
| SP-10 | Opening a claim is under 500 ms; the claims tab under 300 ms; a device's claims under 100 ms; the open-claims report under 2 s | Auto: `electronics/serialPerformance.perf.test.ts` (`npm run test:perf`)  | Pass |
| SP-11 | What can go back across 500 bill lines under 2 s (was 17.6 s before the fix, now 89 ms); sending 40 devices back, the With supplier filter and the reversal under 2 s | Auto: `electronics/serialPerformance.perf.test.ts` | Pass |
| SP-12 | The speed targets are met on the reference hardware (the numbers are from a development machine)                  | Manual: run `npm run test:perf` once the reference machine is chosen                | Not run |

## 6. Permissions

| ID    | What is checked                                                                                                  | How                                                                                 | Status |
| ----- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------ |
| PA-08 | `warranty.manage` goes to administrators and managers; anyone who can sell may open a claim (D3); each warranty channel is open only to the roles D3 names | Auto: `auth/rolePermissions.test.ts`, `electronics/warrantyClaimsPhase.test.ts`, `ipc/accessControl.test.ts` | Pass |
| PA-09 | Sending devices back uses the existing `purchase.return`; the A4 channels no longer need Electronics (D8)         | Auto: `ipc/accessControl.test.ts`, `ipc/handlers/handlers.test.ts`                  | Pass   |

## 7. Accessibility and keyboard

| ID    | What is checked                                                                                                  | How                                                                                 | Status |
| ----- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------ |
| AX-01 | Every screen has no WCAG 2.2 AA violations that the checker finds                                                | Auto: `e2e/accessibility.spec.ts`, and the axe checks in the component tests        | Pass   |
| AX-02 | The device tick list on Send goods back, and the claim dialogs, work with the keyboard and a screen reader name each tick box by its serial number | Auto: component tests. Screen reader: Manual   | Pass for the tests; screen reader Not run |

## 8. Hardware and installation (needs a person)

| ID    | What is checked                                                                                                  | How                                                                                 | Status |
| ----- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------ |
| IH-05 | Real A4 printers print the invoice, credit note, statement and claim slip correctly (`A4-13`)                    | Manual: on at least two real printers                                               | Not run |
| IH-06 | The GST practitioner has reviewed the A4 invoice layout and the rule for GST on supplier returns (`A4-01`)       | Manual                                                                              | Waiting |
| IH-07 | Clean install and upgrade of the 1.2.2 installer on a supported Windows version                                  | Manual (`M30-09` checklist)                                                         | Not run |

## 9. Pilot (`PILOT-03`)

This cannot be done by developers alone. It needs one electronics or mobile-phone shop, for two weeks.

| ID    | What is checked                                                                                                  | Status |
| ----- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| PI-14 | A real warranty claim is opened, sent, and handed back with a replacement on the counter                          | Not run |
| PI-15 | A real faulty device is sent back to a supplier, and the shelf count still equals **Devices in stock**            | Not run |
| PI-16 | A4 invoices are printed for real customers; feedback is collected at the end of each week                         | Not run |
| PI-17 | Target: zero unexplained stock differences and no unresolved critical defects                                     | Not run |

## 10. Results log

Add one line each time a case is run by hand, or when an automated case fails and is fixed. Do not delete
lines.

| Date       | Case                  | Result | Who    | Notes                                                                                                   |
| ---------- | --------------------- | ------ | ------ | ------------------------------------------------------------------------------------------------------- |
| 2026-12-13 | All Auto rows         | Pass   | Claude | 241 test files, 2,366 tests. E2e: warranty claims, modules, accessibility, billing (18 tests).          |
| 2026-12-13 | SP-10, SP-11          | Pass   | Claude | 50,000 devices on a development machine. The first run found a slow query (17.6 s); it was rewritten and now takes 89 ms. |
| 2026-12-13 | BU-05                 | Pass   | Claude | Backup with claims and devices sent back restored into a blank store; every row and view equal.        |

## 11. Release decision

Release 1.2.2 goes out when:

1. Every row in sections 1 to 7 is **Pass**, except rows that are **Waiting** with a written decision that
   they can wait (SD-08 only, if the practitioner's answer is not in by release day: supplier returns stay
   without GST, as in 1.1).
2. IH-05, IH-06 and IH-07 are done.
3. The pilot in section 9 has run for two weeks with the PI-17 target met.
4. There are no known unresolved critical defects.
5. `CHANGELOG.md`, the user guide, `docs/permissions.md` and `docs/audit-log.md` are up to date. (Done on
   2026-12-13.)
