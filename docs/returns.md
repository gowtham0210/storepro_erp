# Returns and refunds

How StorePro takes goods back and gives money back (PRD FR-070 to FR-074, section 6.7; module M16). A return
is made against one invoice and never changes it.

## 1. Taking a return

**Sell → Sales → Returns → Take a return**, or **Return items** on an invoice's detail.

1. **Find the invoice** by number (any case). The screen shows what was sold, what has already come
   back, and what can still come back. A voided invoice can't be returned.
2. **Choose what is coming back.** For each line, enter the quantity (whole numbers for pieces,
   fractions for kilograms and litres) and what happens to **the goods**:

   | Choice                    | Effect on stock                        |
   | ------------------------- | -------------------------------------- |
   | Back into stock (default) | Added back to stock through the ledger |
   | Set aside (quarantine)    | No stock effect                        |
   | Write off                 | No stock effect                        |

   **Split** adds a second row for the same line, for when part of it is resalable and part isn't
   (one bag restocked, one written off).

3. **See what is due.** The credit appears per line and the refund due in total as you type.
4. **Record the refund.** By default the whole amount goes back the way the customer paid. **Refund
   part another way** splits it across methods (a UPI refund takes an optional reference, recorded
   and not verified, like UPI payments). **The refunds must add up to exactly what is due.**
5. **Record return and refund.** The return, its lines, the tax credited and the refunds are saved
   in one transaction, with the audit entry. If any part fails, none is kept.

**On a credit sale** (`M17-12`), the refund goes back on the customer's account first, up to what
the invoice still owes on account; only the rest is paid in money, and the receipt says "Credited
to account" for that part. See [`customers.md`](customers.md) §14.

Returns are numbered `CN000001`, `CN000002`, … (`document_sequences`).

## 2. What a return is worth

A return credits a share of **what the customer actually paid** for the line, after its own
discount and its share of any bill discount, not the shelf price. Tax is credited the same way,
component by component (CGST, SGST, …). The calculation is one pure function,
`quoteReturn` in `src/shared/returns.ts`, used by the service to decide and by the screen to show,
so they cannot disagree.

- **Prices include tax:** the refund is the credit.
- **Prices exclude tax:** the refund is the credit plus its tax.
- **Exact to the paisa.** Shares use cumulative rounding: the credit for the Nth unit is
  `round(net × returned-so-far ÷ sold)` minus what was credited before. However a line comes
  back (all at once, in parts, split across dispositions) the credits add up to exactly what was
  paid when the last unit is back.
- The sale's bill-level **round-off isn't refunded**.

## 3. Rules that keep it honest

- **Never more than was sold.** Quantities already returned count, across all returns on the
  invoice, and the lines of one request count together. A database trigger enforces the same rule
  (FR-071) so nothing can bypass it.
- **The original sale is never changed.** The invoice detail shows its refunds as a separate list.
- **Invoices with returns can't be voided** (void, then return, would put the goods back twice).
- **Idempotence.** The same item and goods choice entered twice in one request is added together,
  not rejected.
- **Stock.** Only goods marked "back into stock" appear in the ledger (`sale_return` movements,
  numbered with the return). `verifyLedgerConsistency` and the integrity check still pass.

## 4. Who may do it (M16-06)

Taking a return needs **`return.create`**. Administrators and managers hold it; **cashiers don't**,
so when a cashier records a return the screen asks for a **manager's approval** (the approver's own
username and password, single-use, two minutes, as for voids). The audit entry records who took the
return and who approved it.

Looking an invoice up, listing returns and reading one need only `sale.view`.

## 5. Return receipt (M16-05)

The receipt (a credit note) is built by the same engine as invoice receipts
(`src/shared/returnReceipt.ts`): store header, return and invoice numbers, handled by, customer,
each line and its credit, the tax credited, **TOTAL REFUND**, how it was refunded, and the reason.
It fits 58 mm and 80 mm paper, prints through the driver or ESC/POS, and opens the cash drawer for a
**cash** refund when that is switched on (ESC/POS mode, as for sales).

- Straight after a return, **Print receipt** prints the original (and prints automatically if
  _Automatically print receipt_ is on in **Settings → Receipt printer**). Each original print is
  audited (`return.printed`), so repeats are visible.
- **An original can only be printed for 15 minutes after the return is recorded.** After that, any
  print is a **Reprint**, even if the screen asked for an original: marked
  `*** DUPLICATE / REPRINT ***`, needs `sale.reprint` (a manager can approve it) and audited
  (`return.reprinted`). So a cashier can't keep printing unmarked originals, or opening the cash drawer
  with them, long after the return. This is a time limit, not a one-print limit: within the 15 minutes
  the original can be printed again. A strict single print would need to store that it was printed (a
  new table), which wasn't judged worth a migration.
- **A failed print never affects the saved return.** The screen says so and offers to try again.

## 6. Audit

`return.created` (return and invoice numbers, each item with quantity, what happened to the goods
and the credit, the refund due, how it was refunded, the reason), `return.printed` and
`return.reprinted`; for a return without an invoice, `return.created_no_invoice` (§13). A return of many lines lists the first 15 and records the count. See
`docs/audit-log.md`.

## 7. Where things are

| What         | Where                                                                            |
| ------------ | -------------------------------------------------------------------------------- |
| Calculation  | `src/shared/returns.ts`                                                          |
| Rules        | `src/main/returns/returnService.ts`; SQL in `returnRepository.ts`                |
| Validation   | `src/shared/schemas/returns.ts`                                                  |
| IPC channels | `returns:*` (`src/main/ipc/handlers/returns.ts`)                                 |
| Screens      | `src/renderer/src/returns/` (new return, list, detail), plugged into `SalesPage` |
| Receipt      | `src/shared/returnReceipt.ts`; `PrintingService.printDocument`                   |
| Tables       | `sale_returns`, `sale_return_items`, `sale_return_item_taxes`, `return_refunds`  |

## 8. Not done yet

- **Returns reports** (M19).

## 9. Release 1.1 decision: returns policy (R11-03)

Decided 2026-10-22 for Release 1.1. Built task by task (`M16-08` to `M16-16`); §10 to §15 say what is in
the app so far.

- **Return window:** 7 days from the sale (a store setting). A later return needs a manager's
  approval, which is recorded. Products can be marked as not returnable.
- **Returns without an invoice:** allowed for administrators and managers only
  (`return.noinvoice`), with a reason, and only up to a **per-return value limit** set by the
  owner. The limit starts **unset, which means these returns stay off** until the owner sets one.
- **Refund to store credit:** allowed for a customer with an account. It adds to their account
  instead of paying out (see [`ledgers.md`](ledgers.md) §6).
- **Return on a credit sale:** the refund first lowers what the customer owes.
- **Exchanges:** a return and a new bill on one screen, with one payment or refund for the
  difference.
- No restocking fee.

## 10. Return policy settings (M16-08)

**Settings → Returns** (needs `settings.edit`; anyone who can see sales can read it):

- **Return window:** days after the sale that goods are taken back. Starts at **7**. Empty means no
  time limit. Whole days from 1 to 3650.
- **After the window:** _A manager can approve_ (the default) or _Never accept_.

Both are kept in `app_settings` (`returnpolicy`). A change is audited as `returns.policy_updated`
with what it was before. Channels: `returns:get-policy`, `returns:set-policy`.

**A product that cannot be returned.** The product form has a **Returns** choice, _Can be returned_
(the default) or _Cannot be returned_, for things that are cut, made to order or opened. It is kept
on the product (`products.returnable`, migration `0011`); every existing product stays returnable. A
change is audited with the product's other changes ("can be returned").

## 11. The policy is enforced (M16-09)

`ReturnService.create` checks the policy inside the same transaction that saves the return, and the
return screen shows the same facts, so they cannot disagree. The window is worked out by one pure
function, `returnWindowStatus` in `src/shared/returns.ts`.

- **Days are counted on the store's calendar.** A sale on the 1st is 0 days old on the 1st and 7
  days old on the 8th. With a 7 day window, a return on the 8th is inside it and one on the 9th is
  late. The time of day doesn't matter.
- **Inside the window:** nothing changes.
- **Past the window, when a manager may approve:** the return screen warns, with the invoice's age,
  and has a box **Accept this return after the return window** (the request carries
  `acceptLate`). Without it the service refuses with `acceptLate` as the field. Taking a return
  already needs `return.create`, which only managers and administrators hold, so a cashier asks a
  manager to approve as for every return, and the manager's approval covers the late return too.
  The audit entry `return.created` gains `lateReturn` (days since the sale, the window, and who
  accepted it), and its approver is recorded as before.
- **Past the window, when the store never accepts late returns:** refused, with no way round it
  (`saleId` is the field named in the error). The screen hides **Record return and refund**.
- **A product marked "Cannot be returned"** is never taken back, inside the window or not, and
  accepting a late return doesn't change that. The return screen shows it with a **Cannot be
  returned** badge and doesn't let a quantity be entered. The service refuses the whole request, so
  nothing from it is saved. The flag read is the product's current one, not the one on the day of
  sale.
- A return already saved is never re-checked: changing the policy affects only new returns.

## 12. Refund to store credit (M16-10)

With a customer on the invoice, the refund may include **Store credit (on account)**. It is the
same `credit` refund as for a credit sale ([`customers.md`](customers.md) §14): one line on the
return, one negative entry on the customer's account, no till money. The service adds up everything
refunded to the account and requires it to be at least what the invoice still owes
(`onAccountOwedMinor`); anything above that is store credit. A customer is required, and the service
refuses it for an invoice without one. The screen sends one account refund, however many rows were
set to store credit. The refunds must still add up to exactly what is due.

## 13. Returns without an invoice (M16-12)

For goods brought back with no bill. Open **Sales → Returns → Return without an invoice**.

- **Off until the owner sets a limit.** **Settings → Returns → Returns without an invoice: most per
  return** holds the largest value of one return. Empty means these returns are switched off, and
  the dialog says so. A return worth more than the limit is refused.
- **Who:** the permission `return.noinvoice` (owner and manager). A cashier can ask a manager to
  approve it at the screen; the approver is recorded as for any other return.
- **What is entered:** each product is picked by hand (stock-tracked items), with the quantity, what
  happens to the goods (back in stock, damaged, and so on, the same choices as other returns) and
  the **amount credited**. The amount starts as the catalogue price times the quantity; it may be
  changed, and the audit entry then records the catalogue amount beside it. A **reason is
  required**. A product marked **Cannot be returned** is refused.
- **Refund:** one refund method for the whole return; **Store credit (on account)** is offered once
  a customer is chosen. The customer is optional otherwise. The refund must equal the total credit.
- **No tax is recorded.** There is no invoice to take the tax rate from, so the return carries no
  tax. How GST should be treated here is waiting for an accountant's answer.
- **Numbering and records:** it shares the `CN` return numbers. It lives in its own tables
  (`no_invoice_returns`, `no_invoice_return_items`, `no_invoice_return_refunds`, migration `0012`)
  that can't be changed or deleted afterwards. Goods put back in stock appear in the stock ledger
  as a sales return; a store-credit refund appears on the customer's account; refunds appear in the
  sales report's refunds and money paid back. The receipt prints "Invoice: none (no invoice)".
- **Audit:** `return.created_no_invoice` (number, customer, items, credit and the catalogue amount
  when another amount was entered, refunds, the limit, the reason).
- Not done: the screen can't tell a non-returnable product when it is picked, only when saved, as
  the item search doesn't carry that flag.

## 14. Exchange in one step (M16-13)

**Sales → Returns → Exchange goods.** Find the invoice, enter what comes back and what happens to
the goods, add the replacement items, and see the difference: _Customer pays_, _Refund to the
customer_, or _Even exchange_. The difference is paid or refunded once, in one method (store credit
is offered when refunding to a customer).

- **One step, both saved or neither.** `ExchangeService` makes an ordinary return and an ordinary
  sale in one database transaction, return first (so goods put back on the shelf can go straight out
  again), and links them in `exchanges` (migration `0013`; it can't be changed or deleted). Either
  document finds the other (`exchanges:find`); the return screen shows the invoice made for it and
  the audit entry `exchange.created` lists both numbers. Repeating the request with the same
  `checkoutKey` returns the exchange already made.
- **The same rules as a return.** The return window and a manager accepting a late return,
  products that cannot be returned, quantities and the refund amount are all checked by the return
  code, and the bill by the billing code. It needs `return.create`; a cashier asks a manager to
  approve, as for any return.
- **How the money is booked.** Each document is booked in full so it stands on its own and each
  prints correctly. The part of the new bill that the returned goods cover is booked as paid, and
  the same amount as refunded, in the same payment method: the one the difference is settled in
  (cash when there is no difference). Net, only the difference moves in that method. The sales
  report therefore shows the full bill and the full refund for an exchange.
- **Replacement price:** the catalogue price, no discount. Any price or discount change needs a
  normal bill.
- **Limits:** if the original invoice was sold on credit and still owes money, the return rule that
  puts the refund on the customer's account first applies, so a part of the goods' value may need to
  go to the account: the exchange is refused with that message, and a normal return and bill are
  used instead. Paying the difference **On account** is not offered here.

## 15. Return reasons (M16-14)

Every returned line has a **reason** (`return_reason_code`), chosen from the store's own list. The
list starts with _Damaged_, _Wrong item_, _Expired_, _Changed mind_ and _Other_ (migration `0014`)
and is managed in **Settings → Return reasons**: add, rename, archive and restore. A reason that has
been used is archived, never deleted, and renaming it renames it on old returns too. _Other_ can't be
archived, so a line always has a reason to use.

- The return, no-invoice return and exchange screens each ask **Why is it coming back?** for every
  item being returned, and won't record the return until each has one. The detail screens show it
  in a **Why** column.
- The service accepts a return without a reason (so returns before this change, and other callers,
  keep working: they show **Not recorded**), but refuses one that doesn't exist or is archived, and
  two lines for the same item and goods with different reasons (put them on separate lines).
- The audit entries for returns list each line's reason (`why`); changes to the list are audited as
  `return_reason.created`, `.updated`, `.archived` and `.restored`.
- The returns report (`M16-15`) counts returns by these reasons.

## 16. Release 1.2 decision: returning devices (R12-03)

Decided 2026-12-07 for the Electronics module (Release 1.2). **Built in `M25-13` (returns) and `M25-14` (exchange).** It
applies only to a product that tracks serial numbers, while the Electronics module is on. Everything
else in this file is unchanged, and a store without the module sees no difference. The serial history,
the statuses and the tables are in [`electronics.md`](electronics.md).

- **Window.** The same as for all goods (§9 to §11): 7 days from the sale, and a manager can approve a
  late return. There is no separate window for devices.
- **Name the device.** The return line names the serial number (or the numbers, for a quantity above 1).
  The count of serials must equal the quantity for each choice of what happens to the goods. The device
  must have been sold on **this invoice** and must not already have been returned. A Dual-SIM phone
  comes back as one device: either IMEI finds it.
- **Condition and what happens to the goods.** Each returned device has a **condition**. The condition
  limits the choice for the goods:

  | Condition | Allowed choice for the goods                                                   |
  | --------- | ------------------------------------------------------------------------------ |
  | Sealed    | Back into stock, or set aside as faulty                                        |
  | Opened    | Back into stock, or set aside as faulty                                        |
  | Faulty    | **Always set aside as faulty** (quarantine). A faulty device is never put back |

  Write off (§1) is still allowed, with a reason, for a device that is beyond use. An opened device
  that goes back into stock needs **no approval of its own**. Every return needs `return.create`,
  which a cashier does not hold, so a manager takes the return or approves a cashier's (§4), and that
  approval is recorded with the return. (The first plan asked for a separate manager approval for an
  opened device. It was not built, because the return approval already puts a manager on every
  device return. Add it only if a shop wants a second check.)

- **Stock matches devices.** Stock is worked out from documents, so for a tracked product
  `v_stock_on_hand` must equal 1000 × the number of devices that are `IN_STOCK`
  ([`electronics.md`](electronics.md) §6).
  - **Back into stock:** the device is `IN_STOCK` again and stock goes up by one (a `sale_return`
    movement, as in §3).
  - **Set aside as faulty:** the device becomes `FAULTY`. This is the "quarantine" choice, which has
    **no stock effect**. A faulty returned device is therefore **not sellable and not in stock**. It is
    tracked on its own, and can be looked up by status on **Stock → Serial numbers**.
  - **Write off:** the device becomes `WRITTEN_OFF`, with no stock effect.
  - Later, a `FAULTY` device can be written off, or brought back into stock after a repair, with a
    stock adjustment that names it.
- **Not allowed for a tracked product:** a return **without an invoice** (§13), because there is no sale
  line to match the device to, and a **supplier return** of the device in 1.2
  ([`electronics.md`](electronics.md) §6.2).
- **Refunds, exchange and the rest.** Unchanged: the amount (§2), who may do it (§4), the refund
  methods, store credit (§12), the exchange (§14), return reasons (§15) and the receipt (§5). A device
  exchange uses the same flow, with serials on both sides.
- **Void.** An invoice with a returned device still cannot be voided (§3). Voiding an invoice with no
  returns puts its devices back `IN_STOCK` in the same transaction ([`electronics.md`](electronics.md) §6.4).
- **Audit.** `return.created` lists each returned device's serial, its condition and what happened to
  it, like its other items (§6).
