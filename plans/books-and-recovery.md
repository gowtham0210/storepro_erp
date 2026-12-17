# Correct books and safe recovery: plan from the StorePro gap analysis

Status: **Part A built 2026-12-17** on branch `fix/books-and-recovery`, with a one-time code (D1). **Part B approved 2026-12-17** with the suggested answers (D2, D3).
Source: `docs/planning/STOREPRO_GAP_ANALYSIS.md` on branch `origin/docs/vyapar` (commit `9fcde75`). It was written against
StorePro 1.3.0 on GitHub. Every correctness point was checked again in the code on local `main` at `0adbc6a`, which is newer.
The checks were made by reading code. Each task starts with a test that shows the fault.

Claude plans and reviews. agy writes the code, one task at a time. Branch: `fix/books-and-recovery`, from `main`. One commit per task.

## 1. What is still true today

| Gap | Point                                                     | Today on local `main`                                                                                              | Plan          |
| --- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------- |
| §3  | One recovery code works in every shop                     | **Still there, and worse than the document says**: see section 2                                                   | Part A, A1-A2 |
| 02  | Day Book leaves out cash refunds without an invoice       | **Still wrong.** `dayBookRows` never reads `no_invoice_returns`. The Returns and Collections figures do include it | Part A, A3    |
| 03  | An order with an advance can be given to another customer | **Still possible.** `SalesDocumentService.update` does not look at advances                                        | Part A, A4    |
| 08  | A reopened document fails when saved                      | **Still fails.** `replace()` deletes lines that a cancelled invoice still points to                                | Part A, A5    |
| 01  | A supplier bill leaves out GST                            | **Still wrong.** `v_supplier_bills` adds up quantity x cost only                                                   | Part B, B1-B4 |
| 04  | An old invoice moves from B2C to B2B after an edit        | **Still happens.** A saved blank GSTIN falls back to the customer's record. Purchases save no supplier GSTIN       | Part B, B5    |
| 05  | Supplier GSTIN check                                      | Fixed today (GST fixes). There is no supplier import to check                                                      | Done          |
| 06  | Number series mixed in "Documents issued"                 | Fixed today, with the 16-character limit                                                                           | Done          |
| 07  | Returns not taken off B2C                                 | Fixed today for customers. GST on **supplier returns** waits for the GST practitioner                              | Mostly done   |

Three features listed as missing are also built already: selling in pieces from a carton (Phase 3), stock on a past date
(Phase 1) and bulk item update (Phase 2).

## 2. The recovery code (do this first)

StorePro accepts one developer code that resets the password of any active administrator, in every shop. It is never used up.

The GitHub repository is **public**, and the code is written in plain text in `src/main/auth/recoveryKey.test.ts`, also on
`origin/main`. So anyone can read it. A person at a shop's computer who knows the administrator's username could take over that
account. It needs the computer itself; it does not work over the internet.

Changing the code is not enough: the old one stays readable in the git history, and released copies keep accepting it until the
shop updates. So the fix must go out in a release, soon.

## 3. Part A: small fixes, no database change

| Task                          | What changes                                                                                                                                                                                                                                                                                          | Main files                                                                                                                                             |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **A1** Remove the shared code | The code no longer works. A shop's own recovery key works as before. The help text and tests no longer mention the code                                                                                                                                                                               | `src/main/auth/masterRecoveryCode.ts` (delete), `authService.ts`, `src/shared/recoveryKey.ts`, the Forgot password screen, `recoveryKey.test.ts`, docs |
| **A2** One-time help code     | For a shop that has lost its own key. The Forgot password screen shows a request code. You sign it with a private key on your computer and send back an answer that works once, for that shop and that administrator, for 24 hours, with no internet. It uses the signing method licences already use | new `src/main/auth/recoveryGrant.ts`, `authService.ts`, the Forgot password screen, a small script in `scripts/`, docs                                 |
| **A3** Day Book               | A refund without an invoice is one row, "Customer return", with the money that went out. A refund to the customer's account is a row with no money out                                                                                                                                                | `reportRepository.ts`, `dayBook.test.ts`, `docs/reports.md`                                                                                            |
| **A4** Advance on an order    | The customer of an order can't be changed while it has an advance that was not reversed. The message says to reverse the advance first. Other details can still be edited                                                                                                                             | `salesDocumentService.ts`, the document editor, tests                                                                                                  |
| **A5** Reopened document      | Lines that were on a cancelled invoice are changed in place, not deleted. Quantity and price can be edited. Such a line can't be removed: the message names the invoice and says to cancel the document and copy it                                                                                   | `salesDocumentRepository.ts`, `salesDocumentService.ts`, tests                                                                                         |

**Accepted when**

- A1: the old code is refused for every account, and the refusal is in the audit log. An own recovery key still resets the password once.
- A2: the answer is refused a second time, after 24 hours, for another username, and in another shop. Success and refusal are in the
  audit log. The private key is never in the repository. The test makes its own key pair.
- A3: ₹50 cash adds ₹50 to money out, once. ₹50 split as ₹30 cash and ₹20 account adds ₹30. Screen, CSV, Excel and PDF agree. Day Book
  refunds equal the refunds in Collections for the same dates.
- A4: changing A to B is refused with the advance and allowed after it is reversed. Tested also after part invoicing.
- A5: quotation, order and challan each go through bill, void, edit and bill again. Invoice history, stock, linked pack sizes and
  advance are right after each step.

## 4. Part B: supplier bills with GST, and fixed history (database version 39)

### Rules

1. Cost stays **before GST**. Stock value, profit and cost history do not change.
2. Bill total = goods + GST + round-off. GST is worked out on each line, rounded the same way as in the GST workbook.
3. A line with no GST rate adds no GST. The bill shows "GST % missing on N lines".
4. A round-off of up to ₹10 either way can be typed, so the total matches the supplier's paper bill.
5. **Bills received before the update keep their old total.** They show "GST not included". What a shop owes never changes by itself.
6. Goods returned to a supplier give back their GST too, when the bill included it. Otherwise ₹18 would stay owed on a fully
   returned ₹118 bill. The last part returned takes the remaining paise.
7. This is about money owed only. GST on supplier returns in the GST workbook still waits for the practitioner; the note there stays.
8. A shop without a GSTIN sees no change.

### Tasks

| Task                                 | What changes                                                                                                                                                                                                                                                                              | Main files                                                                    |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| **B1** Database                      | `goods_receipts`: "total includes GST" mark and round-off. Return lines: their GST. `v_supplier_bills` gives goods, GST, round-off and total                                                                                                                                              | new migration `0039_…sql`, `index.ts`, upgrade tests                          |
| **B2** Receive goods                 | Shows goods, GST, round-off and bill total, in the form and on the saved receipt                                                                                                                                                                                                          | `purchaseRepository.ts`, `purchaseService.ts`, `ReceiptDialogs.tsx`, schemas  |
| **B3** Supplier returns              | Credit includes GST by rule 6. Cancelling a return gives it back                                                                                                                                                                                                                          | `supplierReturnService.ts`, `supplierReturnRepository.ts`, the return screens |
| **B4** Everywhere a bill total shows | Receipts list, supplier account, statement, ageing, payables, Purchases report (goods, GST, total) and printed pages use the one total from the view                                                                                                                                      | `supplierLedgerRepository.ts`, `reportRepository.ts`, screens, print pages    |
| **B5** Fixed history                 | A saved blank GSTIN means "none" and no longer falls back. A receipt keeps the supplier's name and GSTIN, and each line its name and HSN, from the day it is posted. Older receipts get today's values once, at the update. Sales with no saved details are counted in the workbook notes | migration 0039, `gstReport.ts`, `gstWorkbook.ts`, `purchaseRepository.ts`     |

One exception in B5: if the supplier's GSTIN was blank or wrong on the receipt, the supplier's present GSTIN is used once it is
corrected, and the workbook notes say so. Without this, correcting a "Check GSTIN" supplier would never bring the tax credit back.

**Accepted when**

- One item at ₹100 with 18%: total ₹118. Paying ₹118 clears the bill, the statement, ageing and payables to zero.
- Tested: several rates on one bill, paise rounding, a missing rate, a round-off, part payment, part return, full return, a cancelled
  return and a reversed payment.
- Before and after the update, every supplier's balance is the same. Checked on a **copy** of the real data.
- After changing the customer, the supplier and the item, the GST workbook for an old period is the same, except the named exceptions.
- Profit, stock value and cost history are the same before and after.

Your own data today: 5 received bills, 1 with GST (GRN000005, 5%). By rule 5 it stays at ₹3,887.00 and is marked "GST not included".

## 5. Checks

After each task: `npm run typecheck`, `npm run lint`, `npm test`. After each part: `npm run test:e2e`, and for Part B an upgrade of a
copy of the real data. The openqodex review runs before any push.

## 6. What comes after (each needs its own plan and approval)

| Order | Feature                                                                                                                       | Size | Note                                                                      |
| ----- | ----------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------- |
| 1     | Cashier shift close: opening cash, counted cash, shortage or excess, who checked it                                           | M    | Needs A3 first, or expected cash is wrong                                 |
| 2     | Stock promised on orders: warn at billing when a sale uses promised goods                                                     | S    | The figure exists; billing does not use it                                |
| 3     | Customer's own price list on quotations and orders                                                                            | S    | Billing does it; documents do not                                         |
| 4     | Batch and expiry                                                                                                              | L    | Inventory Phase 4, needs decisions D2 and D3 in `plans/inventory-gaps.md` |
| 5     | Delivery challans for items with serial numbers                                                                               | M    | For electronics shops                                                     |
| 6     | Average cost, then margin by item                                                                                             | M    | Inventory Phase 5, needs decision D4                                      |
| Later | Supplier import, free quantity, extra charges, bank settlement matching, reminders, points, e-invoice, e-way bill, accounting |      | Only when shops ask for them                                              |

Release work, not code: Windows signing certificate and the installer's publisher check, printing on real printers, restoring a
backup on a second computer, a backup copy outside the shop's computer, and first start without internet.

## 7. Decisions needed

| #   | Question                                     | My suggestion                                                                                                     |
| --- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| D1  | What replaces the shared recovery code?      | A one-time code for each shop (A2). Choosing "nothing" is simpler, but a shop that lost its key can't get back in |
| D2  | Should old supplier bills get GST added?     | No, only new ones (rule 5)                                                                                        |
| D3  | May a typed round-off go up to ₹10?          | Yes                                                                                                               |
| D4  | Should the GitHub repository become private? | Yes, if downloads and updates don't depend on it being public. This must be checked first. It does not replace A1 |
