# Banking and payments gaps in StorePro 1.3.0

17 December 2026 · [Vyapar evidence](vyapar-banking-payments.md) · [Delivery plan](planning/VYAPAR_BANKING_PAYMENTS_GAP_PLAN.md)

**Start with account identity.** StorePro already records how a customer or supplier paid. A method such as UPI cannot by itself identify the destination account, the date a bank credited it or the payout that covered it.

## Comparison baseline

Pulled `docs/vyapar` with fast-forward only and fetched GitHub main first. Reviewed [main at c961f14](https://github.com/gowtham0210/storepro_erp/commit/c961f14bb96de25d464b57b4410b1fcb7a3d0ec0). This is the same product revision as the [expenses study](vyapar-expenses-income-gap.md). The documentation branch carries older product code.

| Workflow | Current StorePro behavior | Gap or decision |
|---|---|---|
| Counter collection | Configurable cash, UPI, card and other methods, plus built-in customer credit. Supports split payments, cash tender, change and references. | Retain existing method behavior. Store the receiving account per non-cash leg. |
| UPI | Generates a payment URI and records a cashier-entered reference with an unverified notice. | Separate payment request, recorded receipt and independently matched settlement. |
| Supplier payments | Cash, UPI, bank transfer and cheque use a dedicated method field. A cheque needs its number. Requests have unique retry keys. Allocations link payments to supplier bills. | Supplier methods are independent of checkout methods. Both need account attribution. Bill allocation cannot establish bank clearance. |
| Cheque tracking | Supplier cheque reference and payment date exist. A customer cheque can be described through a generic method and reference. | No dedicated incoming and outgoing cheque register, transfer date, current clearing state or post-dated queue identified. |
| Bank accounts | No bank account register, account-level opening, internal transfer pair or bank statement found. | Add stable account IDs and account-specific movements. Keep historical unknown destinations visible. |
| Gateway reconciliation | No provider settlement import, payout allocation or fee-to-transfer link found. | Start with a reviewable file import. Automated provider integration can follow. |
| Reversals | Supplier ledger entries retain reversal links. Day Book excludes reversed supplier payments. | Decide how users can retrieve a prior close and trace a later reversal separately. |

The comparison reviewed schemas, payment rules, migrations and report code. Searches for account identity, cheque status and settlement identifiers found no dedicated workflows in the reviewed revision. Vyapar's static evidence supports gateway-specific settlement actions. A general bank statement importer is a StorePro proposal.

## Reproduced supplier cheque behavior

Ran the supplier payment branch from `dayBookRows` unchanged against an in-memory SQLite fixture. Used the supplier payment and ledger entry table definitions and payment reversal uniqueness index from migration 0009, plus a minimal supplier lookup. Each range used local midnight in India and an exclusive next-day boundary.

| Step | Day Book for 15 Dec | Day Book for 16 Dec |
|---|---:|---:|
| Record ₹500 supplier cheque 004512 on 15 December | ₹500 out | No row |
| Add a reversal dated 16 December, then rerun both ranges | No row | No row |

The original payment still existed. The query filters by payment date and excludes a payment whenever any ledger entry reverses it. The reversal lookup has no date cutoff. The supplier branch does not add a compensating row on the later date. This explains how the current report can change after an earlier export. It does not establish that a bank ever debited or refunded ₹500.

The fixture isolated report SQL. It did not run the full migration chain, service approval flow, renderer, export or bank integration. Preserve this behavior in a regression test before deciding whether to add a historical view. A returned cheque that never cleared should not create a fictitious bank credit.

## Implications for delivery

- **One customer payment may have several destinations.** A ₹1,000 bill split ₹300 cash, ₹500 UPI and ₹200 on account has ₹800 of recorded receipts. Only ₹300 enters cash. The ₹500 requires a destination and settlement evidence.
- **A payment key and a bank reference serve different purposes.** Keep retry protection for saves. The same cheque number can recur on another account. A human-entered reference alone is insufficient for automatic matching.
- **Fees cross module boundaries.** A gateway charge recorded as an [expense](vyapar-expenses-income-gap.md) must reduce profit once. A separate bank transfer should leave [sales and profit](vyapar-reports-analytics-gap.md) unchanged.
- **Reuse the earlier bank plan.** The [accounting plan](planning/VYAPAR_ACCOUNTING_GAP_PLAN.md) already specifies transfer and balance tests. Extend the same register with cheque and settlement links.

## Source map

| Path under `src/` at c961f14 | Evidence |
|---|---|
| `shared/payments.ts` | Payment kinds, reference normalization, verification notice, cash change and split calculations |
| `shared/a4Extras.ts` near line 83 | UPI payment request construction |
| `shared/schemas/purchasing.ts` near 108 and 188 | Supplier methods and mandatory cheque number |
| `main/db/migrations/0009_supplier_dues.sql` near 70–107 and 155–189 | Payment date, request key, allocations, reversal links and uniqueness |
| `main/purchasing/supplierPayments.test.ts` near 142 | Cheque reference validation examples |
| `main/reports/reportRepository.ts` near 1210–1262 | Non-credit collection totals and supplier reversal exclusion |
