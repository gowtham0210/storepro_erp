# Suppliers and purchases

How StorePro records who you buy from, what you order, and what arrives (PRD FR-060 to FR-063; module M15). Posting goods received is the only thing that adds purchased stock.

## 1. Suppliers (M15-01)

**Stock → Suppliers** lists the people and companies you buy from: name, contact person, phone,
email, address and GSTIN or tax number. Only the name is required, and it is unique ignoring case. In a store
that charges GST the GSTIN is cleaned (no spaces, capitals) and checked on save, last character included. A supplier saved earlier
with a wrong number must have it corrected or cleared at the next edit, and gives no tax credit until then.

- A supplier is **archived**, never deleted, so past orders and receipts keep their supplier.
  Archived suppliers are hidden by default (Show → Archived suppliers) and can't be chosen on new
  orders or receipts. Restore one to use it again.
- Anyone with `supplier.view` can see the list; `supplier.manage` adds, edits and archives.
- Every change is audited, with the fields that changed (`supplier.updated`).

## 2. Documents

**Stock → Purchases** has two lists: **Purchase orders** and **Goods received**. Each can be
searched, filtered by supplier and status, and opened for its detail.

| Document            | Number      | States                                  | Effect on stock                |
| ------------------- | ----------- | --------------------------------------- | ------------------------------ |
| Purchase order (PO) | `PO000001`  | draft → confirmed → closed or cancelled | None, ever                     |
| Goods receipt (GRN) | `GRN000001` | draft → posted                          | Adds its quantities on posting |

Numbers come from `document_sequences`. They are allocated when a draft is first saved, so
deleting a draft leaves a gap; the sequence only has to be unique.

### Purchase orders (M15-02)

- A **draft** can be edited (supplier, note, items) or deleted. It is a working copy.
- **Confirm** fixes it: its items and costs can no longer change (the database refuses it too).
  Use **Save and confirm** to do both at once.
- A confirmed order can take goods, be **closed** (the supplier won't send the rest) or
  **cancelled**. Cancelling is refused once any goods have arrived against it: close it instead.
- Closing or cancelling is refused while a draft receipt is waiting on the order. Post or delete
  the draft first.
- When the last outstanding line is fully received, the order **closes itself** and the audit log
  says which receipt did it.

### Goods receipts (M15-03, M15-04)

In a store with a GSTIN, each receipt line also has a **GST %**: what the supplier charged on it (the cost is before GST). It feeds the GST export's purchase register and input tax credit (`docs/reports.md` section 3g). Leaving it blank is allowed; the export lists such lines as "Rate missing", and they add no GST to the bill.

A receipt records what actually arrived and what was paid. It is either:

- **against an order**, started with **Receive goods** on a confirmed order, prefilled with what is
  still outstanding at the order's cost; or
- a **direct purchase** (**Receive without order**), for goods you didn't order through StorePro.

Saved as a **draft**, it changes nothing and can be edited or deleted. **Post and add to stock** is
the one action that adds stock, and it asks first because a posted receipt is permanent: it can't be
edited or deleted, and a mistake is corrected with a stock adjustment (`docs/inventory.md` §3).

- **Posting is one transaction.** The receipt is frozen, any cost updates are applied, a fully
  received order closes, and the audit entry is written, or none of it is. A retry after a failure
  adds the stock once. The stock ledger (`v_inventory_movements`) reads posted receipts, so there is
  no separate movement to write and the balance cannot drift.
- **Against an order**, the supplier must match, the order must be confirmed and open, and every
  item must be on the order (substitutes go on a direct purchase). Receiving **more than ordered**
  is allowed, because suppliers do send extra; the order then shows nothing outstanding.
- **Supplier bill number.** Optional, but one bill number can only be entered once per supplier,
  and the error names the receipt that already has it. The bill date is optional.
- **Order of events is re-checked at posting.** An order that was closed or cancelled after the
  draft was saved, an item archived since, or a supplier archived since, stops the post.

### Which items can be bought

Only **active, stock-tracked** items. An item that doesn't track stock (a carry bag, a service) has
no ledger, so it can't be on a purchase. Units that don't allow fractions need whole quantities.
Each item appears once per document.

### Totals

A line is `quantity × cost each`, rounded to the minor unit exactly as billing rounds
(`multiplyByQuantity`). An order total is the sum of its lines, before GST.

A receipt is the supplier's bill, so its total is **goods + GST + round-off** (migration `0039`, the view
`v_goods_receipt_totals`; the same sums for the form are in `src/shared/purchaseBill.ts`, and a test checks that they
agree):

- **GST** is worked out on each line from its GST %, rounded half up as in the GST workbook.
- **Round-off** is typed, up to 10.00 either way, to match the supplier's paper bill.
- **Cost, cost history, stock value and profit stay before GST.**
- **Receipts posted before migration `0039` keep their old total**, so what a shop owes did not change with the update
  (`total_includes_gst = 0`). They show "GST not included".
- A store without a GSTIN sees no GST and no round-off; its total is the sum of the lines, as before.

Posting also keeps the supplier's name and GSTIN, and each item's name and HSN code, as they are that day. The GST workbook
reads these, so an old period does not change when the supplier or the product is edited (`docs/reports.md` section 3g).

## 3. Purchase cost (M15-05)

- **Cost history.** **Purchases → Cost history** finds an item and lists what it cost on each
  _posted_ receipt, newest first, next to its cost price today. Drafts are not history.
- **Updating the cost price.** When posting, **Update each item's cost price to what was paid**
  sets the product's `cost_price_minor` for every line whose cost differs, and lists the changes
  in the audit entry. It is off by default and needs `product.manage` as well, because it changes
  a product. Selling prices are never touched.

## 4. Permissions

| Permission        | Allows                                                            | Default roles                         |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------- |
| `supplier.view`   | See suppliers                                                     | Administrator, Manager, Inventory op. |
| `supplier.manage` | Add, edit, archive suppliers                                      | Administrator, Manager, Inventory op. |
| `purchase.view`   | See orders, receipts and cost history                             | Administrator, Manager, Inventory op. |
| `purchase.manage` | Write, confirm, cancel, close orders; save, post, delete receipts | Administrator, Manager, Inventory op. |
| `product.manage`  | Also needed to update cost prices while posting                   | Administrator, Manager, Inventory op. |

Cashiers hold none of them. See `docs/permissions.md`.

## 5. Audit

Every change is recorded in the same transaction as the change (`docs/audit-log.md`):

`supplier.created`, `.updated`, `.archived`, `.restored` · `purchase_order.created`, `.updated`,
`.confirmed`, `.closed`, `.cancelled`, `.deleted` · `goods_receipt.created`, `.updated`, `.posted`,
`.deleted`.

Entries carry names and formatted amounts (items, quantities, costs, totals), not ids.

**Big documents.** An audit entry is limited to 8,000 characters, and a delivery can have hundreds of
lines. So an entry spells out the **first 15 lines** and records the **count** of all of them
(`itemCount`, and `moreItems` for the rest); the same goes for the list of cost prices updated. The
document itself, which holds every line, is what to look at for the full list. Without this cap a
receipt of about 80 lines could not be posted at all.

## 6. Where things are

| What                | Where                                                                             |
| ------------------- | --------------------------------------------------------------------------------- |
| Rules               | `src/main/purchasing/purchaseService.ts`, `supplierService.ts`                    |
| SQL                 | `purchaseRepository.ts`, `supplierRepository.ts` (same folder)                    |
| Validation          | `src/shared/schemas/purchasing.ts`                                                |
| IPC channels        | `suppliers:*` and `purchases:*` (`src/main/ipc/handlers/purchasing.ts`)           |
| Screens             | `src/renderer/src/pages/SuppliersPage.tsx`, `PurchasesPage.tsx`, `purchasing/`    |
| Tables and triggers | `docs/data-model.md` §3.5; migration `0001_initial_schema.sql` (no new migration) |

## 7. Not done yet

- **GST on supplier returns in the GST workbook.** See §17.
- **Printing** purchase orders or receipts, and emailing an order to the supplier.
- **Purchase reports** by supplier and date (M19-07).
- **Date filters** on the purchase lists. They search by number, supplier and bill.
- **Batches and expiry** (pharmacy, M27).

## 8. Release 1.1 decision: supplier payments (R11-02)

Decided 2026-10-22 for Release 1.1. Built in tasks `M15-08` to `M15-19`. The design is in
[`ledgers.md`](ledgers.md).

- **Methods:** cash, UPI, bank transfer and cheque. A cheque is recorded on the day it is written;
  clearing is not tracked.
- **Part-payment:** a payment can be set against one or more bills, or left **on account**. A bill
  shows paid, part-paid or unpaid, worked out from its payments.
- **No early-payment discount** in this release.
- **Due dates:** each supplier can have payment terms in days; a bill's due date comes from them.
- **Mistakes** are reversed with a new entry, with a reason and a manager's approval, never edited.
- **Purchase returns** send goods back to a supplier and create a **credit note** that lowers what
  you owe.
- **Who:** administrators and managers (`supplier.pay`, `purchase.return`). Inventory operators
  can still receive goods but not pay.

## 9. Supplier opening balance (M15-09)

What was already owed to a supplier on the day the store started recording purchases in StorePro.
**Stock → Suppliers → Opening balance** on a supplier's row.

- **Entered once per supplier.** Choose who owes money (the store owes the supplier, or the
  supplier owes the store, such as an advance already paid), the amount, and the date it was owed
  on. The date can't be in the future.
- **Leave out bills already entered as goods received.** Those count on their own, so including
  them would count them twice.
- **It can't be edited.** To correct it, choose **Remove…** and give a reason, then enter the
  right amount. The first entry stays in the supplier's account with its reversal beside it.
- **Who:** `supplier.pay` (administrators and managers) enters and removes it. Anyone with
  `supplier.view` can read it through the API; the screen shows the action only to those who can
  pay. An archived supplier must be restored first.
- **Audit:** `supplier.opening_balance_set` and `supplier.opening_balance_reversed`, with the
  supplier, the amount, who owed whom, the date and (for a removal) the reason. The entry and its
  audit record are saved together or not at all.
- **Code:** `SupplierAccountService` and `SupplierLedgerRepository` in `src/main/purchasing`, the
  channels `suppliers:get-opening-balance`, `suppliers:set-opening-balance` and
  `suppliers:reverse-opening-balance`, and `SupplierOpeningBalanceDialog` in the renderer.

## 10. Supplier payments (M15-10)

A payment records money paid to a supplier. It lowers what the store owes.

- **What is recorded:** the supplier, the amount, how it was paid (cash, UPI, bank transfer or
  cheque), the date it was paid, a reference and a note. A **cheque needs its cheque number**; the
  reference is optional for the other methods. Each payment gets a number from its own sequence
  (`PV000001`).
- **Dates:** a payment dated today is recorded at the current time. An earlier date is recorded
  at the end of that day, so in the statement it comes after the goods received that day. A
  future date is refused, and so is an archived supplier.
- **Paying more than is owed is allowed.** The rest is an advance, and the balance goes below
  zero (the supplier owes the store).
- **It can't be edited or deleted.** A mistake is reversed (§12). To set it against bills, see
  §11.
- **A repeated save records it once.** The screen sends a `requestKey` for each payment form. A
  second save with the same key returns the payment already recorded; the same key with a
  different supplier or amount is refused.
- **Who:** `supplier.pay` (administrators and managers) records payments; `supplier.view` lists
  them. Inventory operators can see them but not pay.
- **Audit:** `supplier.payment_recorded`, with the payment number, supplier, amount, method, date,
  reference and the balance after it. The payment and its audit entry are saved together or not
  at all.
- **Screen:** **Pay** on the Suppliers list (§15). The channels are `suppliers:record-payment` and
  `suppliers:list-payments`.
- **A payment never changes stock** and never appears in sales or in cash collected from
  customers.

## 11. Setting payments against bills (M15-11)

A **bill** is a posted goods receipt. A payment can be set against one or more of the supplier's
bills, or left **on account**.

- **When:** while recording the payment (`allocations` on `suppliers:record-payment`), or later
  with `suppliers:set-payment-allocations`, which **replaces** the payment's whole set. An empty
  list puts all of it back on account. Saving the same set again changes nothing and writes no
  audit entry.
- **Rules:** only posted bills of the payment's own supplier; each bill once per payment; each
  amount above zero; no more than the bill still owes; all of them together no more than the
  payment. A reversed payment can't be set against bills. A refused change keeps the allocations
  the payment had.
- **Paid status is worked out, never stored:** unpaid, part-paid or paid, from the payments set
  against the bill (`v_supplier_bills`). Payments that were reversed don't count. **Purchases →
  Goods received** shows it in a **Payment** column; a draft shows nothing, because it is not a
  bill yet.
- **The balance does not change.** What the store owes depends only on bills, payments and credit
  notes. Allocations only decide which bills show as paid.
- **Bills to pay:** `suppliers:list-bills` lists a supplier's posted bills, oldest first, with the
  amount paid and still owed. By default only those with something left to pay.
- **Who:** `supplier.pay` sets allocations; `supplier.view` sees bills and payments
  (`suppliers:get-payment` returns a payment with its bills).
- **Audit:** `supplier.payment_allocated`, with the bills before and after and what is left on
  account. A payment recorded with bills lists them in its `supplier.payment_recorded` entry.
- **On screen,** bills are chosen when the payment is recorded (§15). Changing them later has a
  channel but no screen yet.

## 12. Reversing a payment (M15-12)

A payment entered by mistake (entered twice, wrong amount, a cheque that bounced) is **reversed**.
It is never edited or deleted.

- **What happens:** a reversal entry names the payment and takes its amount back onto what the
  store owes. The payment's bills show as unpaid or part-paid again: its allocations stay on
  record but no longer count. The payment stays in the list and the statement, marked reversed,
  with the reversal beside it.
- **Once only.** A reversed payment can't be reversed again, and its bills can't be changed, not
  even cleared, so the record of what it paid stays as it was. To correct a wrong amount, reverse
  it and record the right payment.
- **A reason is required.** It is kept with the reversal and in the audit log.
- **Who:** anyone with `supplier.pay` (administrators and managers). Someone without it, such as
  an inventory operator, can ask a manager to approve it for that one request (the manager
  approval flow, [`permissions.md`](permissions.md) §5); the approver is recorded on the reversal
  and its audit entry.
- **Audit:** `supplier.payment_reversed`, with the payment number, supplier, amount, method, date
  paid, reason, the bills it had been set against and the balance after it. The reversal and its
  audit entry are saved together or not at all.
- **Channel:** `suppliers:reverse-payment`. On screen: **Reverse** on a payment line of the
  supplier statement (§15).

## 13. Payment terms and due dates (M15-15)

- **Terms per supplier.** **Payment terms (days)** on the supplier form: how many days the supplier
  gives to pay a bill, such as 15 or 30. `0` means bills are due the day the goods arrive. Empty
  means no terms. The Suppliers list shows them in a **Payment terms** column. Changes are audited
  with the other supplier details.
- **Each bill gets a due date when it is posted:** the supplier's bill date, or the day it was
  posted if there is none, plus the terms. It is saved on the receipt (`payment_due_date`), so
  changing the terms later does not move the due dates of bills already received. A supplier with
  no terms gives no due date. Drafts have none. Receipts posted before this release have none.
- **Overdue** means the due date has passed and something is still owed. It is worked out when
  asked, never stored. On the due date itself a bill is not yet overdue.
- **Where it shows:** the receipt detail (**Payment due**), and the **Payment** column on
  **Purchases → Goods received**, which shows the due date of an unpaid or part-paid bill and
  **Overdue** once it is past. `suppliers:list-bills` returns `dueDate` and `overdue`. The Suppliers
  list shows each supplier's overdue total (§15).
- **Audit:** `goods_receipt.posted` includes the due date.

## 14. Supplier statement (M15-16)

- **Where:** **Statement** on each row of **Stock → Suppliers**. Anyone with `supplier.view` can
  open it, including an inventory operator.
- **What it shows:** every entry on the account between two dates, both included: the opening
  balance, bills (posted goods receipts), payments, credit notes, adjustments and reversals. Each
  line shows its date, what it is (with the supplier's bill number, or the payment method and
  reference), how much it adds to or takes off what is owed, and the balance after it. A line that
  was later reversed is marked **Reversed**, and its reversal follows it with the reason.
- **Dates:** **To** starts at today. **From** starts empty, which means from the first entry. With a
  start date, the balance before it is brought forward, so the closing balance always agrees with
  the account.
- **Summary:** the balance at the start, the period's bills, payments, credit notes and other
  entries (each net of its reversals), and the balance at the end. A negative balance is shown as
  an **advance**.
- **Channel:** `suppliers:get-statement` (`supplierId`, optional `from` and `to`). It reads
  `v_supplier_ledger`; nothing is stored.
- **Not yet:** printing the statement (`M15-18`).

## 15. Supplier dues on screen and Pay supplier (M15-17)

- **Suppliers list:** two new columns. **We owe** is the balance (an advance is shown as
  "advance"). **Overdue** is what is still owed on bills past their due date. A filter, **Dues**,
  shows only suppliers **we owe money** to (balance above zero) or those that **have overdue
  bills**. `suppliers:list` takes `dues: 'owed' | 'overdue'` and returns `balanceMinor` and
  `overdueMinor` with each supplier. A bill is overdue from the day after its due date.
- **Pay:** on each active supplier, for `supplier.pay` holders (administrators and managers). The
  dialog lists the supplier's unpaid bills, oldest first, with their due dates and an **Overdue**
  badge. Ticking bills fills in the amount with what they still owe. A smaller amount pays the
  oldest ticked bills first, so the last one may be part-paid. Anything beyond the ticked bills,
  or a payment with no bills ticked, stays on account. The dialog says how the amount is shared
  before it is saved. A cheque needs its number. Each dialog has its own request key, so a double
  click records the payment once.
- **Reverse:** on each payment line of the statement (§14) that is not reversed. It needs a
  reason. Managers and administrators reverse directly; an inventory operator is asked for a
  manager's approval (§12).

## 16. Printing the voucher and the statement (M15-18)

- **Payment voucher:** **Voucher** on any payment line of the statement, or **Print a payment
  voucher** in the **Pay** dialog (ticked by default; it prints right after the payment is saved).
  It shows the voucher number and date, who was paid and how, the amount, the bills it settles and
  what stays on account, and a line for the supplier to sign. A reversed payment's voucher says
  **REVERSED - NOT PAID** with the reason, so a copy can't pass as a live payment.
- **Statement:** **Print statement** in the statement window prints the dates on screen: the
  balance brought forward, every entry with the balance after it, the totals and what is owed.
- **Paper:** the receipt printer's roll (58 mm or 80 mm), set under **Manage → Settings**. A long
  statement prints as a long receipt. An electronics store can also print both on A4 (see below).
- **A4 (any store with the A4 invoice printer on, A4-10 and A4-18):** with the A4 invoice printer on, the statement window has
  **Print A4 statement** and each payment line has **A4 voucher**; with **This is my only printer**
  on there is just one **Print statement** and one **Voucher** button, and the **Pay** dialog's
  voucher prints on A4. The A4 pages show the supplier's name, address, phone and GSTIN as they are
  on the supplier record at print time. The voucher has a line for the supplier to sign and one for
  the store's signatory; a reversed payment shows **REVERSED - NOT PAID**. A4 voucher prints are
  audited like the others, with the format `a4`. Channels: `suppliers:print-payment-voucher-a4`
  and `suppliers:print-statement-a4` (Electronics only). Pages: `src/shared/supplierA4.ts`.
- **Who:** anyone with `supplier.view`. Printing never changes the account, and a failed print
  loses nothing: the screen says what went wrong and the voucher can be printed again from the
  statement.
- **Audit:** each voucher print is recorded as `supplier.voucher_printed` (payment number,
  supplier, amount, and whether it was reversed), so copies can be traced. Statement prints are
  not audited; they show only what the statement screen shows.
- **Channels:** `suppliers:print-payment-voucher` (`supplierPaymentId`) and
  `suppliers:print-statement` (`supplierId`, optional `from` and `to`).

## 17. Purchase returns and supplier credit notes (M15-13, M15-14)

Two ways the supplier gives you credit. Both lower what you owe. The ledger design is in
[`ledgers.md`](ledgers.md); the tables and views come from migration `0020`.

- **Where:** **Returns** on each row of **Stock → Suppliers**. The window lists every return and
  credit note for that supplier, with how much credit is left to use.
- **Purchase return (goods go back).** **Send goods back** lists the lines of the supplier's
  posted bills. Type how many of each go back. The most that can go back is the smaller of what is
  left of the bill line (received, less what already went back) and what is on the shelf now.
  Whole-unit items accept whole numbers only. A reason is required; **Other** needs a note. The
  date can't be in the future. Number: `PRT000001` onwards.
  - Stock goes down by the quantities (a `purchase_return` movement). Reversing the return puts it
    back (`purchase_return_void`).
  - What you owe goes down by the cost on the bill, not today's cost.
  - By default the value is set against the bills the goods came from. Untick **Take it off the
    bills these goods came from** to keep it as credit for later.
- **Supplier credit note (no goods).** **Add credit note** records a credit such as a rate
  difference or a discount: a reason, a date, the supplier's own number if they sent one, and one
  or more lines with an amount above zero. It never touches stock. Number: `SCN000001` onwards.
- **Using credit.** Open a note with **Details**, then **Use against bills**. Type how much goes
  to each unpaid bill. A bill can take what is still owed on it, and the total can't pass the
  note. What is left stays as credit. Setting credit against bills never changes the balance;
  only the paid state of the bills changes. Saving again replaces the earlier choice.
- **Reversing.** **Reverse** on a note needs a reason. It adds the amount back to what you owe,
  brings returned goods back into stock, and shows the bills it was set against as unpaid again.
  The note stays in the statement, marked reversed. It can't be done twice. A manager's approval
  is needed for someone without `purchase.return`.
- **Safe to press twice.** Each form has a request key; a repeated save returns the note already
  recorded and never makes a second one.
- **Who:** `purchase.return` (administrator, manager) records, uses and reverses. Anyone with
  `supplier.view` can read the list and the statement.
- **Statement:** both kinds appear as credit notes. A `PRT` document is labelled **Purchase
  return**.
- **Audit:** `supplier.credit_note_recorded`, `supplier.credit_note_allocated` and
  `supplier.credit_note_reversed`.
- **GST:** goods sent back from a bill that includes GST give back their GST too (`supplierReturnCredits` in
  `src/shared/purchaseBill.ts`). The last part of a line takes the paise that are left, and the return that empties the
  bill also takes its round-off, so sending everything back, in any number of parts, credits exactly the bill total.
  Goods from an older bill ("GST not included") go back at cost, as before. A credit note without goods is the whole
  amount typed. This is about money owed only: the GST workbook does not take returns off the tax credit until a GST
  practitioner confirms how to report them.
- **Devices with serial numbers (Release 1.2.2, `M15-20`).** In 1.2 and 1.2.1 a purchase return of a
  product that tracks serial numbers was refused. From 1.2.2 the return names the serial of each device
  (`serialUnitIds` on each item of `suppliers:record-return`; `suppliers:list-returnable` lists the
  devices of each bill line in `devices`). **Send goods
  back** (`M15-21`) shows a tick list of serial numbers for such an item instead of a quantity box, with faulty devices marked; the return's **Details** list the devices; and **Devices in stock** has a **With supplier** filter. It asks for the serial of each device, and each device must have come in on that bill line. A
  device on the shelf lowers stock by one; a device already set aside as **faulty** does not, because
  it was not counted back into stock when the customer returned it (D5). A device that came in without
  a supplier bill (opening stock or a stock adjustment) can't be sent back this way: record a
  **supplier credit note** instead (D6). **Reverse** puts each device back on the shelf or back with
  the faulty ones, as it was. See [`electronics.md`](electronics.md) §6.2 and
  [`planning/RELEASE_1_2_2_TASKS.md`](planning/RELEASE_1_2_2_TASKS.md).
- **Channels:** `suppliers:list-returnable`, `suppliers:record-return`,
  `suppliers:record-credit-note`, `suppliers:list-credit-notes`, `suppliers:get-credit-note`,
  `suppliers:set-credit-note-allocations`, `suppliers:reverse-credit-note`.
- **Code:** `supplierReturnService.ts` and `supplierReturnRepository.ts` (`src/main/purchasing`);
  screens `SupplierReturnsDialog.tsx` and `SupplierReturnForms.tsx` (`src/renderer/src/purchasing`).
