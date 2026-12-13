# StorePro 1.1: guide for the new jobs (`DOC-03`)

This guide covers what is new in Release 1.1: paying suppliers, selling on credit, collecting
repayments, taking returns and exchanges, price lists, and the new reports. The rest of StorePro
works as before. A full guide for first-time setup and everyday billing (`DOC-01`) is still to be
written.

Names in **bold** are the words you see on the screen. A path such as **Stock → Suppliers** means:
open the **Stock** group in the left menu, then **Suppliers**.

## Who can do what

Each job needs a permission. The owner gives permissions by role under **Manage → Users**. If a
button is missing for you, ask the owner. The full list is in [permissions.md](permissions.md).

| Job                                                 | Who has it at the start         |
| --------------------------------------------------- | ------------------------------- |
| Sell on credit (**On account**)                     | Administrator, manager, cashier |
| Collect a repayment from a customer                 | Administrator, manager, cashier |
| Approve a sale over a customer's credit limit       | Administrator, manager          |
| Pay a supplier                                      | Administrator, manager          |
| Send goods back to a supplier, record a credit note | Administrator, manager          |
| Change price lists and offers                       | Administrator, manager          |
| See the profit report                               | Administrator, manager          |

## 1. Pay a supplier

Use this when you pay money you owe a supplier for goods you received.

1. Go to **Stock → Suppliers**. The list shows what you owe each supplier and how much is overdue.
2. Find the supplier and press **Pay** on their row.
3. Tick the bills this payment is for. The amount fills in. You can type a smaller amount to
   part-pay: the oldest ticked bill is paid first, and the rest stays owed.
4. Choose **Paid by** (cash, UPI, bank transfer or cheque), check **Paid on**, and press
   **Record payment**. The payment gets a number such as `PV000001`.
5. If you pay with no bills ticked, the money stays on the supplier's account and is used on later
   bills.

**Made a mistake?** Open the supplier's **Statement**, find the payment, and reverse it with a
reason. The payment stays on record, marked as reversed, and its bills show as unpaid again.

**When is a bill due?** Under **Edit** on the supplier, set **Payment terms (days)**. Each bill you
receive afterwards gets a due date, and **Stock → Purchases → Goods received** shows bills that are
overdue.

**Money you already owed before using StorePro:** press **Opening balance** on the supplier's row
and enter it once. It is under **More** (the three dots) on the row, with **Edit** and **Archive**.

**Send goods back to a supplier:** press **Returns** on the supplier's row, then **Send goods back**.
Type how many of each item go back and why. The goods leave your stock, and what you owe the
supplier goes down by what they cost on the bill. Only goods from a received bill, and only what is
still in stock, can go back.

**Credit from a supplier with no goods going back** (a rate difference or a discount): press
**Returns**, then **Add credit note**.

**Use the credit on a bill:** open the return or credit note with **Details**, press **Use against
bills**, and type how much goes to each bill. What you do not use stays as credit for later.

**Entered one by mistake?** Open it with **Details** and press **Reverse**, with a reason. Goods come
back into your stock and the bills show as unpaid again.

**GST:** StorePro does not work out GST on supplier returns. Keep that with your accountant.

## 2. Allow a customer to buy on credit

1. Go to **Sell → Customers**.
2. Press **Credit** on the customer's row. Switch credit on and set a **Credit limit**, or leave the
   store-wide limit. The store-wide limit and the number of days after which money counts as
   overdue are under **Manage → Settings → Customer credit**.
3. If the customer already owes you money from before, press **Opening balance** on their row and
   enter it once. You can also import many customers with their balances from a CSV file.

No interest or fee is ever added.

## 3. Sell on credit at the counter

1. Scan the items as usual.
2. Press **Add customer**, type the first letters of the name or the phone number, and press
   **Enter** to choose the first match. If the customer has their own price list, you see the list
   name beside their name and the prices change to the customer's prices. You also see what they
   already owe and how much more is allowed.
3. Press **F12** to take payment. Under **Payment method**, choose **On account**. The screen says
   that the amount goes on the customer's account and no money is taken now.
4. Press **Complete sale**.

You can split a bill: part cash, part on account.

If the bill is over the customer's limit, a warning shows. A manager can approve it. Without that
permission you are asked for a manager's approval.

## 4. Collect a repayment

1. Go to **Sell → Customers** and press **Collect payment from** the customer's name.
2. Tick the invoices this money pays. The amount fills in to what they still owe. Type another
   amount if they pay less or more.
3. Choose **Paid by**, check **Received on**, and press **Record repayment**.

The repayment gets a receipt number such as `RCP000001`. It is not counted as a sale.

To see everything on the customer's account (credit sales, returns, repayments, running balance),
press **Account** on their row. From there you can print a statement or a receipt, and reverse a
repayment entered by mistake.

**Credit reminders:** **Manage → Reports → Credit reminders** lists the customers who are overdue,
largest first. StorePro does not send anything. It is a list for you to call from.

## 5. Returns and exchanges

Go to **Sell → Sales** and press **Returns**.

- **Take a return:** find the invoice, enter how many come back, choose why, and what happens to
  the goods (back into stock, set aside, or write off). Pay the refund in cash, UPI, or put it on
  the customer's account.
- **Return without an invoice:** for goods brought back with no bill. The owner must first set a
  limit under **Manage → Settings → Returns**. Larger returns need a manager.
- **Exchange goods:** enter the invoice number, what comes back, and the replacement. The customer
  pays or is refunded only the difference. You get one return document and one new bill.
- **Return window:** the owner sets how many days a return is allowed. A late return needs a
  manager to approve.

**On a credit invoice that still owes money:** a refund first reduces what the customer owes. An
exchange cannot be done in one step on such an invoice. StorePro tells you so. Take a normal return
(which takes the amount off their account) and then make a normal bill for the new goods.

## 6. Price lists and offers

Go to **Stock → Price lists** (needs permission). There are two tabs.

- **Price lists:** make a list such as **Wholesale** or **Staff**, add a price for each product, and
  optionally set a smallest quantity ("10 or more at this price") and first and last days. You can
  set many prices at once from the catalogue price, or import them from a CSV file.
- **Offers:** a percentage or amount off a product or category for some days.

To give a customer a list, press **Price list** on their row under **Sell → Customers**. A customer
with no list pays the standard price. A price from a list never goes above the printed MRP.

**Warnings:** if you set a price below the cost, or below the store's minimum margin
(**Manage → Settings → Rounding and discounts**), StorePro warns you and asks you to confirm.

**Changing prices later:** use **Schedule price change** to set a new price from a future date. The
old price stays in **History**, and old bills keep the price they were sold at.

## 7. New reports

Go to **Manage → Reports**.

| Tab                  | What it shows                                                                        |
| -------------------- | ------------------------------------------------------------------------------------ |
| **Overview**         | Now also shows what was collected by each way of payment, and repayments             |
| **Sales by**         | Sales split by cashier, by category, or by customer                                  |
| **Profit**           | Sales, cost and profit (only for people with the permission)                         |
| **Returns**          | Value refunded, by reason, product, cashier and what happened to the goods           |
| **Owed to us**       | Each customer's balance, and how old the money is (0–30, 31–60, 61–90, over 90 days) |
| **We owe**           | Each supplier's balance, what is overdue and what is due this week                   |
| **Credit reminders** | Overdue customers to call                                                            |

Things to know:

- **Credit is not money collected.** A credit sale counts as a sale but not as cash in the till. The
  money counts when the customer repays.
- **Repayments are not sales.** They appear in collections only.
- **Profit** uses the cost saved on each bill line at the time of the sale. Sales with no cost
  recorded are listed apart and left out of profit and margin.
- **Owed to us** and **We owe** show the position today, so they have no date range.
- Every report can be saved as a CSV file. The **Total** row equals the figure on the screen.

## 8. Keyboard use

Everything above can be done without the mouse. Press **Tab** to move, **Enter** to press a button,
**Space** to tick a box, and **Esc** to close a window. At the counter: **F3** scan a barcode, **F4** find an item (the cursor goes to the search bar), **F6** bill
discount, **F8** held bills, **F9** hold the bill, **F12** take payment, **F2** cancel the bill.
