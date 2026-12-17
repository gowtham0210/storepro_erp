# Quotations, sale orders and delivery challans

Phase C of the Vyapar gap plan (`docs/planning/VYAPAR_SALES_GAP_PLAN.md`, tasks `M31-01` to `M31-09`).
Migrations `0029` and `0030`. Screens: **Sell → Quotations**, **Sale orders**, **Delivery challans**.

## What each one is

|            | Quotation                                        | Sale order                                                         | Delivery challan                                                 |
| ---------- | ------------------------------------------------ | ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Number     | `EST000001`                                      | `SO000001`                                                         | `DC000001`                                                       |
| Customer   | Optional                                         | Required                                                           | Required                                                         |
| Date       | Valid until                                      | Due on                                                             | None                                                             |
| Stock      | No effect                                        | Open orders **reserve** stock (`v_reserved_stock`); nothing leaves | **Goods leave stock when it is made**; cancelling puts them back |
| Money      | None                                             | An **advance** can be taken (see below)                            | None                                                             |
| Permission | `quote.manage` (administrator, manager, cashier) | `order.manage` (administrator, manager)                            | `challan.manage` (administrator, manager)                        |

All three are priced and taxed the way a bill is (CGST and SGST, or IGST for a customer in another state;
`SalesService.priceForDocument`), and keep a delivery address. Each item can be on a document once.
While a document is open, and nothing of it is on an invoice, it can be changed; a cancelled one cannot.
An item that has serial numbers cannot go on a challan yet: make a bill for it.

## Putting one on an invoice

**Make invoice** in the list opens Billing with what is still to be invoiced, at the price and discount of the
document. Change the quantities or add more goods, then take payment. The bill line carries `documentItemId`.

- A line can take less than is left. The document is then **Part invoiced** and stays open for the rest.
  It is **Invoiced** when all of it is on invoices.
- The price on the document stands: a cashier does not need a price override for it.
- The customer on the bill must be the document's customer (a quotation with no customer can go to anyone).
- The invoice does not take a challan's goods out of stock again: its stock movement is the invoiced
  quantity less the part that came from a challan (`v_inventory_movements`, migration `0030`).
- **Voiding the invoice reopens the document** by itself, with an audit entry (`…reopened`). The goods of a
  challan stay out. How much of a line is invoiced is never stored: it is worked out from `document_links`
  of invoices that have not been voided (`v_sales_document_item_invoiced`). Once reopened, the document can
  be edited and invoiced again, keeping the voided invoice's line links in place. An item that was on the
  voided invoice cannot be removed, so change its quantity or cancel the document and make a new one instead.
- A document with any of it on an invoice cannot be changed or cancelled.

## One invoice from several documents (M31-06)

**One invoice from several** on the Sale orders and Delivery challans pages: choose a customer, tick their open sale
orders and challans, then **Make invoice**. Billing opens with every item once, adding up what is left on each
document. The same item on several documents is one bill line: the quantity on the bill is shared among the
documents in order (the oldest first), and any extra is an ordinary sale. The bill line sends `documentItems`
(the document lines and how much of each) to checkout.

Billing points out, above the bill, what to check: an item with different prices on the documents (the bill uses the
first one's, and any of the agreed prices is accepted without a price override), documents made for different states
(IGST on some, CGST and SGST on others), and different delivery addresses. All the documents must be for the bill's
customer. A challan's goods are already out of stock, so only the rest of a mixed line leaves stock. Voiding the
invoice reopens every document it came from.

## Advance on a sale order

**Take an advance** in the Sale orders list records money the customer pays before the goods go (`documents:record-advance`,
needs `order.manage` and `credit.collect`). It is an ordinary customer repayment with nothing set against an invoice,
so the customer's account holds the credit (a negative balance) and the order shows it in the **Advance** column. The
repayment's receipt is on the customer's statement; reversing it, as any repayment, takes it off the order.
While an order has an unreversed advance, its customer cannot be changed (everything else on the order can
still be edited). Reverse the advance on the customer's account first if the order must move to another customer.

The invoice made from the order **spends** it: choose **On account** as the payment for the amount held. Credit the
store holds for a customer is theirs to spend, so this is allowed even for a customer who may not buy on credit (the
database rule `sale_payments_credit_rules`, migration `0031`, and the check in `SalesService.checkout`). More than is
held is credit and still follows the credit rules. The payment screen says the amount is taken from what was paid in
advance. Cancelling an order leaves the advance on the customer's account; give it back with an ordinary refund or use
it on another bill.

## Printing

Each document prints on A4, or saves as a PDF, from **Print or save as PDF** in its list (shown when A4 invoices are
switched on in Settings). The page is the invoice page with its own title (**QUOTATION**, **SALE ORDER**,
**DELIVERY CHALLAN**), number label, valid-until or due date, and note. It has no payment lines and says it is not a
tax invoice. A challan also has a **Received by** box, and a cancelled document says **CANCELLED**. Channels
`documents:preview-a4` and `documents:print-a4`; they need the permission of the document, so a cashier can print a
quotation but not an order.

## Reserved stock on the Inventory screen

**Stock → Inventory** shows, under the quantity in stock, how much open sale orders have **promised** (not yet invoiced),
in red with "more than you have" when it is more than is on the shelf. Reserving moves nothing: the goods are still in
stock until the invoice. The figure is `reservedMilli` on the stock list, from `v_reserved_stock`; it goes down as an
order is invoiced and goes away when the order is cancelled.

## Links both ways (M31-07)

**Open** on a quotation, order or challan that is part or fully invoiced, or cancelled, shows it read-only: its items with
how much is invoiced, the **invoices** it is on (a voided invoice is marked and no longer counts), the advances taken,
and why a cancelled one was cancelled. One that is still untouched opens for changing. An invoice made from documents
says **Made from sale order SO000001, delivery challan DC000002** on its screen (Sell → Sales → View invoice). The links
come from `document_links` (`documents:of-sale`); a person sees only the kinds they may manage.

## Report: orders and challans (M19-22)

**Reports → Orders and challans** (needs `report.view`; `reports:open-documents`) shows, as of today:

- How many sale orders and delivery challans are **open**, **part invoiced** and **late** (an order past its due date).
- Each open document with its customer, due date, days late, lines still to invoice, total and any advance held.
- **Still to invoice, item by item:** what is pending on open orders, what is out on challans and not yet invoiced,
  what is in stock, and how much the open orders are **short by** (more promised than is on the shelf).

It saves as a CSV (`report: 'open-documents'`) with the same two tables.

## Audit

`estimate.`, `sale_order.` and `delivery_challan.` followed by `created`, `updated`, `cancelled`, `invoiced`
(when it goes on an invoice) and `reopened` (when that invoice is voided).

## Not built yet

the customer's own price list on a document.
