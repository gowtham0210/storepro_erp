# Vyapar — customer credit, repayments, party ledger

Scope: step 1 of Vyapar gap analysis (`vyapar-reverse-engineering.md`).
Method: static read of on-screen labels / field names decoded from string literals in Vyapar's obfuscated renderer bundles. No logic recovered, app not run. Labels prove a feature exists in the UI, not exact rules.

Bundles read: Party Statement report, Party Report, Payment Reminder, Set Party Payment Reminder, Payment Transaction (sale/purchase form), Party Statement print template.

## Observed (from labels)

### Party model
- Party has: name, phone, email, GSTIN, address, billing name/address, group, **credit limit**
- Party report columns: Party Name, Phone No., **Receivable Balance**, **Payable Balance**, **Credit Limit**; totals "Total Receivable" / "Total Payable"; group filter ("All Groups"), date filter, Excel export, print
- Follow-up on 17 December 2026 — the [Party Report export](vyapar-advanced-party-management.md) places a single signed amount in one of the two columns. Whether the underlying account can carry both gross balances simultaneously remains unverified.
- Party active/inactive toggle (dialogs in parties bundle)
- Party can be saved inline from the sale form ("Party save direct from sale")

### Credit at sale time
- Sale form shows **"Available Credit Limit"** and **"Total Credit limit"** for the chosen party
- Payment terms + **Due Date** per invoice; "PaymentTerm updated"
- Invoice totals area: Total Received, Balance Due, Remaining Balance, Round Off, Discount
- Party mandatory for some flows (repeat invoice, e-invoice)

### Repayments (payment-in)
- Payments can be **linked to bills**: "Linked Amount", "has been delinked from bill", "One of the Payments linked to this invoice has changed. Please rectify the link before you can save the invoice."
- **Advance / unused balance**: "ADVANCE AMOUNT", "Unused Balance" — overpayment kept as party advance
- Payment fields: Payment Type, Payment Ref No., Paid Amount, Total Paid / Total Received
- Cannot change firm while a transaction is linked
- Online payment link: "Failed to fetch payment gateway token", accept-payment-online banner

### Party ledger / statement
- Party Statement report columns: Date, Txn Type, Invoice/Bill No., Ref No., Total Amount, **Txn Balance**, Payment Type, Payment Ref, **Payment Status**, **Received / Paid**, **Debit**, **Credit**, **Running Balance**, Receivable Balance, Payable Balance, Total
- Header block: party name, contact, email, GSTIN, address
- Printable and exportable
- Opening balance entry — not confirmed in these bundles; likely, verify

### Reminders
- Payment Reminder screen: list of parties with amount due, search party, sort, select many, **bulk SMS** ("send bulk sms"), per-party phone; warns when phone number missing; needs internet
- Set Party Payment Reminder: per-party reminder dates, reset dates, recipient number required
- WhatsApp bulk share is a separate bundle (not read here)

### Other credit-adjacent bundles (not read)
- Credit Line (lending product), Credit Score, Loyalty Points, Party Smart Connect — likely out of scope for StorePro

## Inference (medium confidence)
- Balance is derived per party from transactions (sales − payments, purchases − payments), shown on two sides (receivable/payable).
- Credit limit is a soft check at billing time: shown as available limit; whether it blocks or only warns is **unknown**.
- Payment-to-invoice linking is many-to-many-ish (link/delink, unused balance) — payments can be allocated to specific bills or left as advance.

## Unknowns
- Whether credit limit blocks or warns
- Allocation rules (oldest-first auto-allocate vs manual only)
- Opening balance handling, write-offs, interest/late fees
- Reminder scheduling (is it automatic or manual send only)
- Schema (tables/columns) — not read

## Compare with StorePro
| Vyapar | StorePro today |
| --- | --- |
| Party receivable balance | Not present (customers: no credit, M17 MVP) |
| Credit limit + available limit on sale | Not present |
| Sale on credit / balance due | Not present; sales must be fully paid |
| Payment-in linked to bills, advance | Not present |
| Party statement (debit/credit/running) | Supplier statement only, on `release-1.1/supplier-dues`; none for customers |
| Payment reminders (SMS) | Not present |
| Party group, inactive toggle | Customers archive exists; no groups |

## Suggested StorePro design (derived, for review)
- Add `customer_credit_limit_minor` on `customers`; derive balance, never store (data-model rule 2)
- Allow sale with payments < total only if customer set and within limit (setting: block vs warn)
- New append-only `customer_payments` (+ `customer_payment_allocations` → sale) ; unallocated remainder = advance
- Customer statement view: sale = debit, payment/return = credit, running balance; mirror the supplier statement from `release-1.1/supplier-dues`
- Reuse supplier-dues patterns (payment terms, due date, reversal) for symmetry
- Reminders: list of overdue customers + manual send; SMS gateway deferred

## Open questions
- Block or warn on credit limit?
- Allocate oldest-first automatically, or manual per bill?
- Need opening balances on import?
- SMS/WhatsApp reminders in 1.1, or just an overdue list?
