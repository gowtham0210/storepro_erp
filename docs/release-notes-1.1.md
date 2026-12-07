# StorePro 1.1 release notes (`DOC-04`)

Release 1.1 adds supplier dues, customer credit, better returns, configurable pricing and new
reports. It is built on the MVP, and your existing store data is kept. The detailed list of changes
is in [../CHANGELOG.md](../CHANGELOG.md). How to use the new features is in
[user-guide-release-1-1.md](user-guide-release-1-1.md).

## What is new

**Supplier dues.** Record payments to suppliers by cash, UPI, bank transfer or cheque. Set payments
against bills, part-pay, reverse a mistake, give each supplier payment terms so bills get due dates,
and see a statement with a running balance. The supplier list shows what is owed and what is overdue. Send goods back to a supplier, or record a credit note from them, and set that credit against bills.

**Customer credit.** Allow chosen customers to buy "On account" with a credit limit. Enter opening
balances (or import them from CSV), collect repayments and set them against invoices, and print
statements and repayment receipts. Voids and returns on credit sales change the account correctly.

**Returns.** A return window with a manager override, returns without an invoice (off until the
owner sets a limit), refunds to a customer's account, return reasons, and exchanges in one step.

**Pricing.** Price lists such as Wholesale for chosen customers, quantity prices, prices that start
on a date, date-limited offers, and a warning for prices under the cost or minimum margin.

**Reports.** Owed to us (with ageing), We owe, Profit, Sales by cashier, category or customer, and
collections on the overview. Every figure was checked against totals worked out directly from the
stored transactions.

**Speed.** Tested with 20,000 customers and 200,000 entries on customer accounts. The price of each
scanned item takes under a millisecond. Two slow lookups found in that test (a customer's balance
and the customer search) were fixed.

## Not in this release yet

- GST on supplier returns. Returns and credit notes are in, but they work out no tax. Keep the GST side with your accountant until it is confirmed.
- A guide for first-time setup and everyday billing (`DOC-01`) is still to be written.
- Real-printer and real-computer checks (Windows install, printers, scanners) are still to be done.
  See [planning/ACCEPTANCE_1_1.md](planning/ACCEPTANCE_1_1.md) for what has passed and what has not.

## How to upgrade from the MVP

1. **Back up first.** In the MVP, go to **Manage → Settings → Data backup and restore** and make a
   backup. Copy it to a USB drive. (StorePro also makes its own safety copy in the next step, but
   keep your own as well.)
2. Close StorePro and run the 1.1 installer. It replaces the program and does not touch your data.
3. Start StorePro. The first start changes the database to the 1.1 layout. Just before it does,
   StorePro saves a copy of your MVP data in `%APPDATA%\StorePro\backups` with a name like
   `pre-migration-v7-to-v19-<date and time>.db`. This takes a few seconds.
4. Sign in as before. Your products, stock, sales, invoice numbers, reports and users are as they
   were. A test (`src/main/db/upgradeFromMvp.test.ts`) checks that no figure, balance or document
   number changes.
5. New screens and permissions appear. Cashiers can sell on credit and collect repayments from the
   start; administrators and managers also get the other new permissions. Change this under
   **Manage → Users** if you want something different.

If the start-up fails part-way, nothing is half-changed: the upgrade runs as one step and is
undone if it does not finish. See section 5.2 of
[backup-and-recovery.md](backup-and-recovery.md).

## How to go back to the MVP

Do this only if you must. **Anything entered in 1.1 after the upgrade (credit sales, repayments,
supplier payments, price lists, exchanges) will not be in the MVP copy.** Print or note down what
you need first.

Follow section 6 of [backup-and-recovery.md](backup-and-recovery.md).

## Known limits

- An exchange cannot be made in one step on a credit invoice that still owes money. Take a normal
  return and then make a normal bill.
- Opening balances for a customer or supplier can be entered once. To correct one, remove it with a
  reason and enter it again.
- No interest or late fee is ever added to money a customer owes.
