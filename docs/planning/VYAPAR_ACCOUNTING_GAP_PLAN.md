# StorePro accounting and finance delivery plan

17 December 2026 · Proposed work against 1.3.0 at `8af3f20`

[Vyapar research](../vyapar-accounting.md) · [StorePro gap analysis and SQL fixture](../vyapar-accounting-gap.md) · [Cross-module dependencies](STOREPRO_GAP_ANALYSIS.md)

**First release target** — A cashier can explain the closing cash count, and the owner can trace a discrepancy to the underlying payment or refund. The following rules are proposed StorePro behavior. No application changes ship with this plan.

## 1. Correct Day Book totals · P0

Start here. This fix can ship independently of new tables and screens.

- Add the three-event fixture from the gap analysis to a repository integration test using a fully migrated database. First reproduce ₹780 net instead of ₹730.
- Extend `dayBookRows` with a separate return branch using `no_invoice_returns.returned_at` and a left join to customers for walk-ins. Aggregate refunds by header, excluding credit from paid amounts. Avoid multiplying refund rows by returned items.
- Reuse the customer return label. Retain a source discriminator and source ID for navigation because IDs from the two tables can overlap. Keep credit-only returns visible with zero money out.
- Verify `reportService.dayBook`, the shared report contract, `DayBookTab` and CSV together. Keep the existing `report.view` check.

**Exit test** — The sample produces three rows, ₹800 in, ₹70 out and ₹730 net. A ₹50 refund split ₹30 cash and ₹20 credit adds exactly ₹30 out. A credit-only refund adds zero. Test a normal return, exchange, walk-in, multiple items, same numeric ID across tables, void and reversal. With 501 rows the visible limit must leave totals and full export intact.

## 2. Separate cash movement from other tenders · P0

Depends on phase 1. Build a shared read model over existing payment records before introducing new manual entries.

| Source | Money movement | Cash register effect |
|---|---|---|
| Sale payment | In for each non-credit leg | Cash leg only, net of change |
| Invoice or no-invoice refund | Out for each non-credit leg | Cash refunded only |
| Customer receipt including order advance | In once at collection | Cash received once, zero when applied later |
| Supplier payment | Out when paid | Cash paid only |
| Expense | Out by payment method | Cash expense only |
| Credit extended or applied | Zero | Zero |
| Internal transfer, once enabled | Zero consolidated external movement | Signed cash side only |

Use integer minor units. Carry source type, header ID, payment leg ID, effective business date, recorded timestamp, method, account if known and reversal reference. Aggregate by document for Day Book and by leg for cash. Resolve ties by effective time and stable source key. Derive dates in the store timezone. Retain original entry time for audit.

**Exit test** — With ₹1,000 opening cash and the phase 1 fixture, expected closing cash is ₹1,230. UPI contributes ₹500 to receipts and zero to cash. The following day's opening equals ₹1,230. Check a store-midnight boundary, a date with no activity, a backdated expense, change given, and an advance later applied to a bill. A void or reversal must remove the effect exactly once.

## 3. Count and close the till · P0

Depends on phase 2. Start with one till per shop. Multiple simultaneous drawers require an explicit till identity before enabling them.

1. Record a verified opening amount, actor, time and cutover date. Use a documented count at cutover when older records cannot establish the opening. Exclude earlier movements from that opening onward to prevent double counting.
2. Show opening, cash in, cash out, expected close and a chronological drill-down to source documents. Require permission, reason and actor for manual increases or decreases.
3. Record counted cash and compute variance as counted minus expected. Require a reason for a difference. Never post a balancing entry automatically.
4. Save an immutable close with its included movements and export. Lock duplicate close attempts in a transaction. A later correction must flag a changed period and preserve the original close. Require manager approval for a replacement close linked to its predecessor.

**Exit test** — Count ₹1,225 against ₹1,230 expected. Show a ₹5 shortage, retain the reason and leave receipts unchanged. Verify unauthorized adjustment denial, retry after interruption, two close attempts, a late reversal, export and backup restoration. The owner must be able to reproduce the original and corrected totals.

## 4. Bank accounts, transfers and statements · P1

Depends on stable movement identities in phase 2. Keep provider reconciliation as a separate project.

- Give each account an ID, name, opening date and signed opening balance. Archive accounts without deleting history. Record account identity on new payment legs. Flag ambiguous historical mappings for review.
- Use one transfer ID and two opposite legs in one database transaction. Reject self-transfers, nonpositive amounts and duplicate requests. Reverse both legs together. Record bank-only adjustments separately with a reason.
- Show opening, deposits, withdrawals, counterparties, references, running balance and closing per account. Export the same ordered rows. Distinguish recorded payments from provider-confirmed settlements.

**Independent test** — Start with ₹1,000 cash, ₹500 in bank A and ₹100 in bank B. Deposit ₹200 into A, move ₹150 from A to B and withdraw ₹50 from B into cash. End with ₹850 cash, ₹550 in A and ₹200 in B. Combined funds remain ₹1,600. External receipts, expenses and profit stay unchanged. Simulate failure after the first leg and verify neither leg persists. Reverse the transfers in reverse order and recover all openings.

## 5. Balance Sheet decision · Conditional

Before committing to a full ledger, resolve supplier gross payables, advance ownership and historical export discrepancies in the workflow review. Confirm whether shops require a native balance sheet or an accountant export.

If proceeding, define a chart of accounts and reviewed opening balances. Map cash, banks, receivables, payables, stock valuation, taxes, fixed assets, loans, capital and retained earnings. Require balanced journal entries, source links, period controls and explicit reversal rules. Reconcile the trial balance to each subsidiary ledger and investigate every opening difference. Preserve exact minor-unit totals in both display and export.

**Release gate** — Debits equal credits, assets equal liabilities plus equity, party and stock control totals agree with their reports, and each amount can be traced to an opening or a source entry. Hold publication on any unexplained difference.

## Rollout and recovery

Ship phase 1 with regression tests. Compare phase 2 totals against independently counted days before enabling close. Pilot phase 3 in one shop. Back up and test restoration before schema changes. If totals diverge, disable new write actions, preserve posted evidence and reconcile the affected period before resuming. Keep reports readable during recovery.
