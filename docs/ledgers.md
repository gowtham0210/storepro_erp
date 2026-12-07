# Party ledgers: customer credit and supplier dues

How StorePro records money owed between the store and the people it deals with (Release 1.1:
modules M15 and M17, task `R11-05`). This is a **design note**. The tables and screens come in
Phases 9 and 10 of `docs/planning/RELEASE_1_1_TASKS.md`; the decisions below are what those tasks
build to.

It follows the rules in `docs/data-model.md`: money in minor units, nothing stored that can be
derived, history never edited, one transaction per business event.

## 1. The idea

A **ledger** is a list of entries for one person, each one a dated amount. The **balance is the sum
of the entries**. There is no stored balance column that someone could change.

| Ledger                        | Who           | A positive balance means        | A negative balance means                                         |
| ----------------------------- | ------------- | ------------------------------- | ---------------------------------------------------------------- |
| Customer account (receivable) | Each customer | **The customer owes the store** | The store holds credit in the customer's favour                  |
| Supplier account (payable)    | Each supplier | **The store owes the supplier** | The supplier owes the store (credit notes larger than the bills) |

Both use one rule: **positive means money is still to be paid to the person who is owed it.** So the
same screens, ageing and reversal code serve both.

## 2. Where the entries come from

The project already builds its stock ledger as a view over the documents that cause stock to move
(`v_inventory_movements`). Money ledgers do the same: **a document is the source of truth, and the
ledger view reads it.** A second copy of an amount would be a second thing to keep right.

### Customer account

| Entry                         | Source document                                         |               Sign                |
| ----------------------------- | ------------------------------------------------------- | :-------------------------------: |
| Sale on credit                | `sale_payments` row on the new `credit` payment method  |                 +                 |
| Voided sale                   | `sale_voids` of a sale that had a credit payment        |                 −                 |
| Refund applied to the account | `return_refunds` row on the `credit` method (see below) |                 −                 |
| Repayment                     | `customer_receipts` (new)                               |                 −                 |
| Opening balance               | `customer_credit_entries`, kind `opening` (new)         |                 ±                 |
| Adjustment                    | `customer_credit_entries`, kind `adjustment`            |                 ±                 |
| Reversal                      | `customer_credit_entries`, kind `reversal` (§4)         | opposite of the entry it reverses |

### Supplier account

| Entry           | Source document                                                           |   Sign   |
| --------------- | ------------------------------------------------------------------------- | :------: |
| Goods received  | A **posted** `goods_receipts` (draft receipts never count)                |    +     |
| Payment         | `supplier_payments` (new)                                                 |    −     |
| Credit note     | `supplier_credit_notes` (new), from a purchase return or entered directly |    −     |
| Opening balance | `supplier_ledger_entries`, kind `opening` (new)                           |    ±     |
| Adjustment      | `supplier_ledger_entries`, kind `adjustment`                              |    ±     |
| Reversal        | `supplier_ledger_entries`, kind `reversal` (§4)                           | opposite |

The views are `v_customer_ledger` and `v_supplier_ledger` (one row per entry, with a running
balance by `occurred_at` then entry id) and `v_customer_balances` and `v_supplier_balances` (one
row per party). **Each view is the single definition** of those numbers, as `v_sale_totals` is for
sales, and a test checks the arithmetic against totals worked out separately.

## 3. Credit is not cash

A sale on credit is a sale (it has an invoice, tax and stock effect) but **no money has been
received**. A repayment is money received but **is not a sale**.

- The reports' **collections** count money received: cash, UPI and the other real methods on
  sales, plus repayments, shown on their own line. The `credit` method is **never** counted as
  collected.
- Gross and net **sales** do not change because of credit. Repayments never appear in sales.
- A repayment receipt says "Payment received", is numbered from its own sequence, and is not a
  tax invoice.
- Tax is charged when the sale is made, not when it is paid.

## 4. Mistakes: reverse, never edit

Entries are append-only (database triggers refuse `UPDATE` and `DELETE`, like the audit log).

- To undo a payment, repayment, credit note or adjustment, add a **reversal**: a new entry for the
  opposite amount that names the entry it reverses (`reverses_entry_id`), with a **reason**, who
  did it and who approved it.
- An entry can be reversed **once** (unique constraint). A reversal cannot itself be reversed:
  enter the correct entry again.
- The original stays visible in the statement with its reversal beside it.
- A voided sale is already a reversal in the same spirit: `sale_voids` does the work, and the
  ledger view shows a matching row.

## 5. Settling documents: allocations

A payment can be set against specific documents, or left **on account**.

- `customer_receipt_allocations` link a repayment to invoices; `supplier_payment_allocations` link
  a payment to goods receipts (bills).
- **Allocations never change the balance.** The balance depends only on the entries. Allocations
  only decide which invoice or bill shows as paid, part-paid or unpaid.
- Rules, enforced by the service and by a trigger: an allocation is more than zero; allocations on
  one payment add up to no more than the payment; allocations on one document add up to no more
  than what it is worth (an invoice's credit part, or a bill's total).
- A document's paid state is **derived**: unpaid (nothing allocated), part-paid, paid. It is never
  stored.
- **Ageing** (how old the money owed is) assumes the **oldest documents are settled first** when a
  payment is on account. This is worked out in the report, not stored, so changing an allocation
  never rewrites history.

## 6. Refund to the account

One mechanism covers two cases: **a return on a credit sale** and **a refund to store credit**.
A return's refund can be paid on the `credit` method, which adds a negative entry to the
customer's account.

- If the customer owes money, the refund first reduces what they owe.
- Any remainder is credit in the customer's favour (a negative balance). It is used up by the next
  credit sale before any amount is added to what they owe.
- No till money moves. The return receipt says "Credited to account".
- A customer is required for this method.
- Built in `M16-10`: the return service accepts any amount on this method between what the invoice still owes and what is due.

## 7. Opening balances

Stores that start with money already owed enter it once.

- One `opening` entry per party (a unique index that ignores reversed ones). To correct it,
  reverse it and enter it again.
- Dated on the go-live day the owner chooses, and audited.
- Customer opening balances can come from the CSV import (`M17-17`).

## 8. Limits and checks

- A customer may buy on credit only if marked **Allow credit**, and must have a **credit limit**
  above zero.
- A sale that would take their balance above the limit is stopped unless a user holding
  `credit.override` approves it (the manager-approval flow in `docs/permissions.md` §5). The
  approver is recorded on the sale's audit entry.
- Suppliers have no limit. Supplier **payment terms** (days) set each bill's due date.
- No interest and no late fee. "Overdue" means older than the store's overdue-days setting
  (default 30) and is only used for ageing, lists and reminders.

## 9. Atomic, audited, permissioned

Each business event saves **all** its rows and its audit entry in **one transaction**; a failing
audit write rolls the lot back and a retry works once (tests in the style of `M15-07` and
`M16-07`).

| Event                          | Permission                                         | Audit action (planned)                              |
| ------------------------------ | -------------------------------------------------- | --------------------------------------------------- |
| Sale on credit                 | `credit.sell` (+ `credit.override` over the limit) | `sale.created` with the credit amount               |
| Customer repayment             | `credit.collect`                                   | `credit.repayment_recorded`                         |
| Customer reversal / adjustment | `credit.collect` with manager approval             | `credit.entry_reversed`                             |
| Credit limit change            | `customer.manage` + `credit.override`              | `customer.credit_limit_changed`                     |
| Supplier payment               | `supplier.pay`                                     | `supplier.payment_recorded`                         |
| Supplier payment reversal      | `supplier.pay` with manager approval               | `supplier.payment_reversed`                         |
| Purchase return / credit note  | `purchase.return`                                  | `purchase.returned`, `supplier.credit_note_created` |

## 10. Tests every ledger task must include

- The balance equals the sum of the entries, and equals bills − payments − credit notes (or sales
  on credit − repayments − refunds) worked out separately.
- A reversal restores the balance and leaves the original in the statement.
- A document cannot be over-allocated; a payment cannot be over-allocated.
- Credit is never counted as collected; repayments are never counted as sales.
- Backup and restore keep every balance (`M20-08`), and upgrading a store with no credit changes no
  figure (`M30-11`).

## 11. Not covered in Release 1.1

Interest and late fees, automatic reminders, bank reconciliation, cheque clearing (a cheque is
recorded when written), GST input credit, and merging duplicate parties.

## 12. Supplier account as built (migration `0009`, task `M15-08`)

The tables and views for the supplier account exist. So far the opening balance (`M15-09`), payments (`M15-10`), their allocations to bills (`M15-11`)
and payment reversals (`M15-12`) are written; see [`purchasing.md`](purchasing.md) §9 to §12. Credit notes and purchase returns (`M15-13`, `M15-14`) are written too; see §17 of that file.

| Object                         | What it is                                                                                                      |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `supplier_payments`            | One row per payment: number (`PV000001`), repeat-save key, supplier, when paid, method, amount, reference, note |
| `supplier_payment_allocations` | Which bills a payment settles. Can be added or removed, never edited                                            |
| `supplier_credit_notes`        | One row per credit note (`SCN000001`)                                                                           |
| `supplier_credit_note_items`   | Its lines: goods sent back (receipt line and quantity) or a described amount. Their sum is the note's value     |
| `supplier_ledger_entries`      | Opening balances, adjustments and reversals                                                                     |
| `v_supplier_bills`             | Each posted receipt with its total, amount settled, amount outstanding and `payment_status`                     |
| `v_supplier_ledger_entries`    | Every entry, signed. The single definition the other views read                                                 |
| `v_supplier_ledger`            | The statement: every entry with the balance after it                                                            |
| `v_supplier_balances`          | One row per supplier: opening, adjustments, billed, paid, credited and balance                                  |

Points that differ from, or add detail to, the sections above:

- **A reversal stores no amount.** It names what it reverses in one of three columns (payment,
  credit note or ledger entry), and the view works out the opposite amount from the original. The
  two can never disagree.
- **Payment methods** are `cash`, `upi`, `bank_transfer` and `cheque`, held on the payment itself.
  They are separate from `payment_methods`, which are the ways customers pay at the counter.
- **A reversed payment keeps its allocations**, but they stop counting, so the bill shows as unpaid
  again. A reversed payment cannot be allocated.
- **Statement order** is `occurred_at`, then reversals after other entries of the same moment (a
  reversal never comes before what it reverses), then `source_table`, then `source_id`.
- **Credit notes (`M15-13`, `M15-14`, migration `0020`):** a return is a credit note of kind
  `return` with goods lines, numbered `PRT`; a credit note with no goods is `SCN`. Goods lines
  appear in `v_inventory_movements` as `purchase_return` (stock out), and as
  `purchase_return_void` when reversed. `supplier_credit_note_allocations` sets a note against
  bills, with triggers keeping a bill's total allocations within what is owed. Setting credit
  against bills never changes the balance, only a bill's `payment_status`. `v_supplier_bills`
  counts payments and credit notes together. `v_supplier_credit_notes` gives each note with its
  allocated and available amounts. The audit codes are `supplier.credit_note_recorded`,
  `supplier.credit_note_allocated` and `supplier.credit_note_reversed`. No tax is worked out.

## 13. Customer account as built (migration `0010`, task `M17-04`)

The tables and views for the customer account exist. Credit limits (`M17-05`), opening balances
(`M17-06`) and pay on credit at the counter (`M17-07`) are written; see
[`customers.md`](customers.md) §7 to §9. Repayments (`M17-09` to `M17-11`) come next.

| Object                          | What it is                                                                                                            |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `payment_methods` kind `credit` | The store's one **On account** method. Paying with it puts the amount on the customer's account; no money is received |
| `customers.allow_credit`        | Whether the customer may buy on credit (default no)                                                                   |
| `customers.credit_limit_minor`  | Their limit; null means the store-wide default (`M17-05`)                                                             |
| `customer_receipts`             | One row per repayment: number (`RCP000001`), repeat-save key, customer, when received, method, amount, reference      |
| `customer_receipt_allocations`  | Which credit invoices a repayment settles. Can be added or removed, never edited                                      |
| `customer_credit_entries`       | Opening balances, adjustments and reversals                                                                           |
| `v_customer_invoices`           | Each credit invoice not voided: charged on account, refunded to the account, settled, outstanding, `payment_status`   |
| `v_customer_ledger_entries`     | Every entry, signed. The single definition the other views read                                                       |
| `v_customer_ledger`             | The account statement: every entry with the balance after it                                                          |
| `v_customer_balances`           | One row per customer: opening, adjustments, sold on credit, refunded, repaid and balance                              |

Points that differ from, or add detail to, the sections above:

- **The credit method is one row in `payment_methods`**, of kind `credit`, added by the migration
  as **On account** (or **On account (credit)** when the store already used that name). There can
  be only one; it can be renamed but not archived, deleted or turned into another kind. Since
  `M17-07` the billing counter offers it; expenses, returns and the payment method settings never
  do.
- **The database checks who may use it:** a sale on credit needs a customer marked **Allow
  credit**; a refund to the account needs the sale to have a customer; expenses and repayments
  must be real money. The **limit** is checked by the checkout service (`M17-08`), not by the
  database, because a manager may approve a sale over it.
- **A void is its own reversal.** Voiding a credit sale adds a `void` entry for the opposite of
  what it put on the account, under the `sale` total, and drops the invoice from
  `v_customer_invoices`. A repayment can't be set against a voided invoice.
- **A refund to the account reduces the invoice it came from first**, up to what that invoice put
  on the account. Anything more is credit on the account (a negative balance), not on the invoice.
- **A reversal stores no amount.** It names the repayment or entry it reverses, and the view works
  out the opposite amount. A reversed repayment keeps its allocations, but they stop counting.
- **Statement order** is like the supplier account: `occurred_at`, then reversals **and voids**
  after other entries of the same moment (so they never come before what they undo), then
  `source_table`, then `source_id`.
