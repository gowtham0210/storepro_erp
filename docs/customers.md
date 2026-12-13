# Customers

How StorePro keeps who you sell to (module M17). There is no credit or balance in this release:
customers are for finding people again and seeing what they have bought.

## 1. Records (M17-01)

**Sell → Customers** lists customers with their contact details, how many purchases they have made
and when they last bought. A customer has a name (required), phone, email, address and GSTIN or
tax number, and an optional **State**. In a store that charges GST the GSTIN is cleaned (no spaces, capital
letters) and checked, including its last character, when the customer is saved; the State is filled in
from the GSTIN and decides IGST (see `docs/pricing-and-tax.md`). A customer can also have a **Delivery
address**, used when goods are sent somewhere other than the address above. On the billing screen
**Deliver to a different address** sets one for that bill. The bill keeps the delivery address it was made
with, and the A4 invoice prints it under **Ship to** when it differs from the billing address.

- **A phone number identifies one customer.** Phones are stored without spaces, dashes or
  brackets (`+919840012345`), so `98400 12345` and `(98400) 12345` are the same number. A second
  customer with that number is refused, and the error names who has it. Any number of customers can
  have no phone.
- **Search** matches name, email and tax number as typed, and phones however you type them
  (`98400`, `+91 98400`, `(98400) 12345`). Words never match every phone.
- **Archive, don't delete.** An archived customer is hidden by default (Show → Archived customers),
  isn't offered at the billing counter, and keeps their name on past invoices. Restore to use them
  again.
- Cashiers, managers and administrators hold `customer.view` and `customer.manage`. Inventory
  operators hold neither.
- Every change is audited with what changed (`customer.created`, `.updated`, `.archived`,
  `.restored`).

## 2. At the billing counter (M17-02)

The Billing screen shows **Customer: Walk-in customer** above the scan bar. **Add customer** opens
a search by name or phone (Enter picks the first match). **Add new customer** takes a name and
whatever else is known without leaving the bill, and chooses the new customer straight away.
**Remove** returns the bill to a walk-in.

- A customer is optional. Billing, holding and checkout work exactly as before without one.
- A held bill keeps its customer and gets them back when resumed.
- The customer is saved on the sale (`sales.customer_id`) and printed on the receipt.
- The customer is cleared for the next bill.
- An archived customer can't be put on a new bill; checkout says so if they were archived in the
  meantime.

## 3. Purchase history (M17-03)

**Purchases** on a customer lists their invoices, newest first: number, date, items, total, and what
was refunded on returns. The summary above it is **billed minus refunded, for invoices that weren't
voided, across every page**. A voided invoice stays on the list, struck through, and isn't counted.

Seeing history needs `sale.view` as well as `customer.view`, because it lists sales; without it the
button isn't shown.

## 4. Where things are

| What         | Where                                                                      |
| ------------ | -------------------------------------------------------------------------- |
| Rules        | `src/main/customers/customerService.ts`; SQL in `customerRepository.ts`    |
| Validation   | `src/shared/schemas/customers.ts` (`normalizePhone`)                       |
| IPC channels | `customers:*` (`src/main/ipc/handlers/customers.ts`)                       |
| Screens      | `pages/CustomersPage.tsx`, `customers/` (dialogs, history, billing picker) |
| Billing      | `sales/cart.ts` (`setCartCustomer`), `pages/BillingPage.tsx`               |
| Tables       | `customers` in migration `0001` (no new migration)                         |

## 5. Not done yet

- **Customer credit, balances and repayments** (P1).
- **Loyalty points and discounts per customer.**
- **Importing customers** from a file (M22).
- **Merging duplicate customers.**
- A keyboard shortcut for choosing the customer at the counter.

## 6. Release 1.1 decision: customer credit (R11-01)

Decided 2026-10-22 for Release 1.1. Being built (tasks `M17-04` to `M17-18`): so far the database
(`M17-04`, [`ledgers.md`](ledgers.md) §13) credit limits (`M17-05`, §7 below), opening balances (`M17-06`, §8), pay on credit at the counter
(`M17-07`, §9), the credit limit at checkout (`M17-08`, §10), repayments (`M17-09`, §11), setting them
against invoices (`M17-10`, §12), reversing them (`M17-11`, §13), voids and returns on credit
sales (`M17-12`, §14) the account screen (`M17-13`, §15) dues on the list, Collect
payment and the picker (`M17-14`, §16), printing (`M17-15`, §17), the
reminder list (`M17-16`, §18) and importing customers from CSV (`M17-17`,
[`data-import.md`](data-import.md)). The design is in [`ledgers.md`](ledgers.md).

- **Who:** only customers marked **Allow credit**. Walk-in sales stay cash, UPI or card.
- **Limit:** each such customer has a **credit limit**. A sale that would take their balance above
  it is stopped unless a manager approves it (`credit.override`). The approver is recorded.
- **Who may sell on credit:** cashiers, managers and administrators (`credit.sell`). Who may take a
  repayment: the same (`credit.collect`).
- **No interest and no late fee.** "Overdue" is only a label for money older than the store's
  overdue-days setting (default 30), used for lists, ageing and reminders.
- **Credit is not cash.** Repayments are recorded as repayments and never counted as sales.
- Reminders are a list you can export; StorePro does not send messages in this release.

## 7. Credit limits (M17-05)

- **Allow credit, one customer at a time.** **Credit** on a customer's row in **Customers** opens
  **Credit for …**: tick **Allow … to buy on credit**, then choose their limit. The list shows a
  **Credit limit** column: **No credit**, their own limit, or the store default marked "default".
- **The limit** is the most the customer may owe. It is either the customer's own, or the
  store-wide **default credit limit** when they have none. A customer can't be allowed credit with
  neither. A sale above the limit will need a manager's approval (`M17-08`).
- **Stopping credit** keeps the limit that was set, ready for next time. What the customer already
  owes is unchanged.
- **Who:** changing a customer's credit needs `credit.override` (managers and administrators). A
  cashier can make the change with a manager's approval for that one change; the approver is
  recorded. An archived customer can't be allowed credit.
- **Store-wide settings** are under **Manage → Settings → Customer credit** (administrators):
  - **Default credit limit:** for customers allowed credit without a limit of their own. Empty
    means none. It can't be cleared while a customer relies on it.
  - **Overdue after:** money owed for longer than this many days (default 30) shows as overdue in
    lists, ageing and reminders. No interest or fee is ever added.
- **Audit:** `customer.credit_limit_changed` (before and after) and `credit.settings_updated`
  (what changed). Each is saved with its change or not at all.
- **Channels:** `customers:set-credit`, `credit:get-settings`, `credit:set-settings`. The settings
  are kept in `app_settings` under `creditsettings`.

## 8. Opening balance (M17-06)

- **What it is:** what a customer already owed on the day the store started recording credit in
  StorePro, for example from a paper notebook. Leave out sales billed here on credit: they are on
  the account already.
- **Where:** **Opening balance** on a customer's row in **Customers**. Choose **… owes us**, or
  **We hold credit for …** (an advance they already paid), the amount and the date it was owed on.
  The date can't be in the future; the entry is dated at the start of that day.
- **Once per customer.** It can't be edited. To correct it, **Remove…** it with a reason (a
  reversal: the original stays in the customer's account) and enter the right amount.
- **The customer doesn't need to be allowed credit** for this: it records a debt that already
  exists. Selling more on credit still needs **Allow credit** (§7). An archived customer can't get
  an opening balance.
- **Who:** managers and administrators (`credit.override`). It is go-live data, not a counter
  task, so a cashier can see it but is not offered a manager's approval to enter it.
- **Audit:** `customer.opening_balance_set` and `customer.opening_balance_reversed`, with the
  amount, who owes whom, the date, the reason for a removal and the balance after. Each is saved
  with its entry or not at all.
- **Channels:** `customers:get-opening-balance`, `customers:set-opening-balance`,
  `customers:reverse-opening-balance`. Many customers at once: **Import CSV** (`M17-17`,
  [`data-import.md`](data-import.md)).

## 9. Pay on credit at the counter (M17-07)

- **At the counter:** choose the customer on the bill, then in **Take payment** choose **On
  account** for the part they will pay later. The rest can be paid in cash, UPI or card in the
  same bill (a split). The dialog says how much goes on their account.
- **When it is offered:** only for a customer marked **Allow credit** (§7), and only to someone who
  may sell on credit (`credit.sell`: cashiers, managers, administrators). A walk-in bill never
  offers it.
- **What it does:** the sale is saved as usual, with its invoice, tax and stock, and the amount on
  account is added to what the customer owes, in the same transaction. A repeated checkout records
  it once. Voiding the sale takes it off the account again.
- **It is not money received.** Reports count it as **Sold on credit**, never as collected, and it
  never opens the cash drawer. The receipt shows it as an **On account** payment line.
- **Audit:** the `sale.created` entry names the amount put on account and the customer.

## 10. The credit limit at checkout (M17-08)

- **On the bill:** when the bill's customer is allowed credit, the customer bar shows what they owe
  and how much more is allowed, for example "Owes ₹4,800.00 · ₹200.00 more allowed of
  ₹5,000.00", or "At their limit". Credit the store holds for them shows as such, and counts as
  room to spend.
- **The check:** what they owe now (opening balance, earlier sales on account, less repayments and
  refunds) plus the amount on account on this bill must stay within their limit (their own, or the
  store default). Up to the limit itself is fine.
- **Over the limit** needs `credit.override`. A cashier sees a warning in **Take payment** before
  completing, and is then asked for a manager's approval for that one sale. Managers and
  administrators can go over directly. The `sale.created` audit entry records the limit, the
  balance after the sale and the approver.
- A customer allowed credit always has a limit (§7); if the data ever said otherwise, the sale on
  account is refused.
- **Channel:** `customers:get-credit-status` (balance, limit, whether it is the default, and how
  much more is allowed; never below zero).

## 10b. Price lists (M10-11)

A customer can have one price list. See `docs/pricing-and-tax.md` ("Pricing a customer's bill"). It is shown in the customer table and on the bill, and set by people with `price.manage`.

## 11. Repayments (M17-09)

- **What it is:** money a customer pays back against what they owe. It is numbered from its own
  sequence (`RCP000001`) and is **not a sale**: no invoice, tax or stock, and the sales figures
  never count it.
- **How it was paid:** one of the counter's payment methods (cash, UPI, card…), never **On
  account**, and not an archived one. A reference (such as a UPI id) and a note are optional.
- **Date:** the day the money was received, not in the future. Today's repayment is dated now; an
  earlier one at the end of its day.
- **More than is owed** is allowed and leaves credit in the customer's favour (a negative
  balance), used up by their next sale on account.
- **Once per form:** repeating the same request (a double click, a retry) returns the repayment
  already recorded. A mistake is reversed, never edited (`M17-11`).
- **Who:** `credit.collect` (cashiers, managers, administrators). An archived customer must be
  restored first.
- **Audit:** `credit.repayment_recorded` with the number, customer, amount, method, date,
  reference and the balance after. Saved with the repayment or not at all.
- **Channels:** `customers:record-repayment`, `customers:list-repayments`. On screen: **Collect payment**
  (§16); setting a repayment against invoices is §12.

## 12. Setting repayments against invoices (M17-10)

- **Credit invoices** are sales that put something on the customer's account and were not voided.
  Each shows what it charged to the account, what returns refunded to the account, what
  repayments have settled, and what is still owed: **unpaid**, **part-paid** or **paid**. This is
  worked out, never stored.
- A repayment can be **set against invoices** when it is recorded or later; whatever is left
  stays **on account**. Changing it replaces the whole set in one save. Allocations never change
  what the customer owes, only which invoices show as paid.
- **Refused:** more than an invoice still needs, more than the repayment, the same invoice twice,
  an invoice of another customer, a cash-only or voided sale, and any change to a reversed
  repayment (its invoices stay on record but stop counting).
- **Overdue:** an invoice older than the store's **Overdue after** days (§7) with something still
  owed. Worked out when asked.
- **Who:** `credit.collect` to set them, `customer.view` to see them.
- **Audit:** `credit.repayment_allocated` with the invoices before and after and what stays on
  account; nothing is recorded when the set is unchanged.
- **Channels:** `customers:list-invoices`, `customers:get-repayment`,
  `customers:set-repayment-allocations`; `customers:record-repayment` takes `allocations` too.

## 13. Reversing a repayment (M17-11)

- **When:** a repayment recorded by mistake (wrong customer, wrong amount, typed twice). Reverse
  it, then record the right one. It is never edited or deleted.
- **What happens:** a reversal entry names the repayment and puts its amount back on what the
  customer owes. Its invoices show as unpaid or part-paid again: its allocations stay on record but
  stop counting, and can't be changed. The repayment stays in the account, marked reversed, with
  the reversal beside it. It can be reversed once.
- **Who:** `credit.override` (managers and administrators). A cashier can ask a manager to approve
  that one reversal; the approver is recorded on the reversal and its audit entry. A reason is
  required.
- **Audit:** `credit.repayment_reversed` with the number, customer, amount, method, date, reason,
  the invoices it had settled and the balance after.
- **Other entries:** an opening balance is corrected by removing it (§8). The app does not create
  adjustments yet, so there are no other credit entries to reverse.
- **Channel:** `customers:reverse-repayment`. On screen: **Reverse** in the account screen (§15).

## 14. Voids and returns on credit sales (M17-12)

- **Voiding** a sale that put something on account takes that amount off the customer's account
  (the void is its own reversal) and drops the invoice from their unpaid invoices. Repayments that
  were set against it go back **on account**, so the money they paid is not lost: it is credit for
  their next invoices. The `sale.voided` audit entry names the amount taken off the account and
  the repayments freed.
- **A return** on such a sale goes back on the account **first**, up to what is still owed on that
  invoice (what it put on account, less earlier returns to the account and repayments set against
  it). Only the rest is paid out in money. For example, ₹400 on account, ₹600 cash, ₹500 returned:
  ₹400 goes back on the account and ₹100 is paid in cash.
- The return dialog shows the account part and asks only for the rest; the server refuses a return
  that pays money while the invoice still owes, or that puts more or less than the right amount on
  the account. Putting more on the account than the invoice owes is store credit
  (see "Store credit" below).
- The return receipt says **Credited to account** for that part. It is not money paid back: the
  sales report counts it in refunds but not in **Paid back**.

**Store credit (M16-10).** When the invoice has a customer, any part of a refund can be put on
their account instead of being paid out, whether the sale was cash, UPI or credit. The return
dialog lists **Store credit (on account)** as a way to refund. What the invoice still owes always
comes off first; anything above that is credit held for the customer, a negative balance (the
**Owes** column and the account screen show it as credit held). No till money moves, the receipt
says "Credited to account", and the sales report counts it in refunds but not in **Paid back**.
An invoice with no customer can't be refunded this way. The next sale on account uses the credit up
before adding to what they owe. Spending store credit by paying **On account** still needs the
customer to be allowed credit; letting someone who is not allowed credit spend it is not done yet.

## 15. The customer account screen (M17-13)

- **Where:** **Account** on each row of **Customers**, for anyone who can see customers.
- **Summary:** what they owe (or the credit held for them), their credit limit (their own, the
  store default, or no credit) and how much more is allowed.
- **Unpaid invoices:** each credit invoice with something still owed, oldest first: its date, how
  many days old it is, what it put on account and what is still owed, with **Overdue** once it is
  older than the store's overdue days.
- **Repayments:** newest first, with method and reference, what stays on account, and **Reverse**
  for a repayment entered by mistake (§13; a cashier is asked for a manager's approval).
- **Account statement:** every entry between two dates (from the first entry when **From** is
  empty) with the balance after it: opening balance, sales on account, voids, returns credited to
  the account, repayments and reversals. The balance before the first date is brought forward, so
  the closing balance always agrees with the account. A void or reversal never shows before what
  it undoes.
- **Channel:** `customers:get-statement` (`customerId`, optional `from` and `to`). Printing it is §17.

## 16. Dues on the Customers list, Collect payment and the counter (M17-14)

- **Customers list:** two new columns. **Owes** is what the customer owes now (credit held for
  them shows as "credit"). **Overdue** is what is still owed on invoices older than the store's
  overdue days. A **Dues** filter shows only customers who **owe money** or **have overdue
  invoices**. `customers:list` takes `dues: 'owes' | 'overdue'` and returns `balanceMinor` and
  `overdueMinor` with each customer.
- **Collect payment** on each active customer, for anyone with `credit.collect` (cashiers,
  managers, administrators). It lists the customer's unpaid invoices oldest first, with an
  **Overdue** badge. Ticking invoices fills in the amount; a smaller amount pays the oldest ticked
  invoices first, and anything beyond them, or a repayment with none ticked, stays on account. The
  dialog says how the amount is shared before it is saved. **Paid by** lists the counter's real
  payment methods only, never **On account**. Each dialog has its own request key, so a double
  click records it once.
- **At the counter:** the customer picker shows what each customer owes beside their name.

## 17. Printing the repayment receipt and the statement (M17-15)

- **Repayment receipt:** **Receipt** on a repayment in the account screen, or **Print a receipt for
  the customer** in **Collect payment** (ticked by default; it prints right after the repayment is
  saved). It is headed **PAYMENT RECEIVED** and says **Not a tax invoice**: it records money
  received against what the customer owes, never a sale. It shows the receipt number and date,
  who paid and how, the amount, the invoices it settles and what stays on account, and what the
  customer owes when it is printed. A reversed repayment's receipt says **REVERSED - NOT
  RECEIVED** with the reason.
- **Statement:** **Print statement** in the account screen prints the dates on screen: the balance
  brought forward, every entry with the balance after it, the totals and what the customer owes
  (**YOU OWE**, or **CREDIT HELD FOR YOU**).
- **Paper:** the receipt printer's 58 mm or 80 mm roll, by driver or ESC/POS. The store's receipt
  footer is printed at the bottom, as on sale receipts.
- **Who:** anyone who can see customers. Printing never changes the account; a failed print says
  so and can be repeated. Each repayment receipt print is audited
  (`credit.repayment_receipt_printed`).
- **Wording still to confirm:** "Payment received" and "Not a tax invoice" are working wording
  until the open decision on credit-sale and repayment wording is made (Release 1.1 task plan,
  Open Decisions). Credit-sale invoices are unchanged: their **On account** payment line shows
  what went on the account.
- **Channels:** `customers:print-repayment-receipt`, `customers:print-statement`.
- **A4 (any store with the A4 invoice printer on, A4-09, A4-10 and A4-18):** with the A4 invoice printer on, the account screen
  has **Print A4 statement** (with a **Devices bought** table) and **A4 receipt** on each
  repayment. With **This is my only printer** on there is one **Print statement** and one
  **Receipt** button, and the receipt printed after **Collect payment** goes to A4. The A4 receipt
  says **PAYMENT RECEIVED** and **Not a tax invoice**, shows the customer's current address and
  GSTIN, the invoices it settles, the amount in words and what the customer owes. Each A4 receipt
  print is audited with the format `a4`. Channels: `customers:print-statement-a4` and
  `customers:print-repayment-receipt-a4` (Electronics only).

## 18. Reminder list (M17-16)

- **Where:** **Reports → Credit reminders** (anyone with `report.view` who can see customers:
  managers and administrators).
- **What:** customers who still owe money from more than a chosen number of days ago (the store's
  **Overdue after** days to start with), most first, with phone and email, what they owe in all,
  the part owed for longer, and when they last repaid and last bought on account.
- **How the age is worked out:** repayments settle the oldest money first. So the part owed for
  longer is what they owe now less everything added to their account in those last days (sales on
  account, an opening balance, a reversed repayment). An opening balance from go-live counts as old
  money, which invoice-by-invoice ageing would miss.
- **Nothing is sent.** StorePro does not message customers in this release: **Export CSV** saves
  the list (`credit-reminders_<date>.csv`) for calling or messaging them yourself. Exporting needs
  `data.export`, like the other reports.
- **Channels:** `reports:credit-reminders` (`olderThanDays`, 1 to 365), and `reports:export` with
  `report: 'credit-reminders'`.
