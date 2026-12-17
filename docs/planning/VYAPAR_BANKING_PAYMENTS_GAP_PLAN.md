# Banking and payments delivery plan

17 December 2026 · Proposed work against StorePro 1.3.0 at `c961f14`

[Vyapar evidence](../vyapar-banking-payments.md) · [Gap analysis and cheque fixture](../vyapar-banking-payments-gap.md) · [Accounting dependencies](VYAPAR_ACCOUNTING_GAP_PLAN.md)

**Release goal** — The owner can select a bank account, explain its opening and closing balance, identify outstanding cheques and trace a provider payout to the original receipts and fees. The sequencing below is a StorePro proposal.

## 1. Account register and statements · P1

Extend phase 4 of the accounting plan. Use one register across checkout, customer receipts, refunds, supplier payments and expenses. Preserve the distinction between a payment method and a bank account.

- Store account ID, display name, currency, opening date, signed opening amount and active status. Archive used accounts while preserving history. Keep account references masked in summaries.
- Link each movement to a source type, document ID, payment leg ID, effective date, entry time, signed amount in minor units and reversal reference. Support one account per applicable leg. Keep unassigned historical entries explicit.
- Provide a dated statement with opening, deposits, withdrawals, running and closing balance, source drill-down and CSV. Distinguish recorded and bank-confirmed activity. Show outstanding and unmatched amounts separately.
- Save transfers as two linked, opposite entries in one transaction. Reject equal endpoints and duplicate requests. Reverse the pair together. Record a bank-only adjustment with a reason and separate permission.
- Require management permission for account changes and reversals. Check report and export access in the main process. Record actor, previous state, new state and reason.

**Acceptance** — Start with ₹1,000 cash, ₹500 in A and ₹100 in B. Deposit ₹200 into A, move ₹150 from A to B and withdraw ₹50 from B. Expect ₹850 cash, ₹550 in A and ₹200 in B. Combined funds stay ₹1,600. No new revenue or expense arises. A failure between legs leaves neither leg. Repeating a successful request leaves one transfer.

## 2. Cheque register · P1

Keep existing supplier payment and bill-allocation links. Add an instrument ID, direction, party, payment link, cheque number as text, account, issue or receipt date, cheque date and event history. Use the same register for incoming and outgoing instruments. Keep historical cheque references in an unverified state until reviewed.

| Event | Expected effect |
|---|---|
| Issue or receive | Record the instrument and existing party payment once. Show it as outstanding until cleared. |
| Present or deposit | Record the event date and bank. Keep the clearing decision pending. |
| Confirm clearance | Link one signed bank movement to the instrument. Avoid posting the customer or supplier payment again. |
| Reject before clearance | Record the reason. Restore the party obligation through the existing approved reversal path exactly once. No bank movement. |
| Return after clearance | Preserve the original clearing. Link the actual opposite bank movement on its own date and reverse the party effect once. |
| Correct an erroneous status | Append an authorized correction with a reason. Retain the earlier events and enforce valid transitions. |

**Acceptance** — Repeat the [₹500 supplier cheque test](../vyapar-banking-payments-gap.md) in a fully migrated database. Save the original close, reverse on the next day and verify both the current Day Book and the original close remain explainable. Test a post-dated cheque, duplicate cheque numbers on distinct accounts, leading zeros, partial bill allocations and repeated clearance. A bounced cheque fee is a separate expense.

## 3. Provider settlements and reconciliation · P1

Begin with an offline import preview and manual review. Keep the current UPI notice until evidence is linked. Preserve raw provider identifiers, settlement reference, date, currency, gross receipts, refunds, fees, tax components and net deposit. Document whether each provider's fees already include tax.

1. Validate the file and show invalid rows before posting. Deduplicate by provider, merchant and durable event ID. Detect edited repeats and retain the original evidence.
2. Link receipts to payouts through explicit allocations. Permit one receipt across several payouts and many receipts in one payout. Cap allocations at their remaining eligible amounts.
3. Require consistent account, currency, reference and amounts for an unambiguous match. Send duplicate, missing, conflicting or partial records to review. An amount-only match must remain a suggestion.
4. Record the bank transfer and fee expense with separate source links and retry keys. Allow a reviewer to link an existing fee or transfer. Link refunds to existing refund legs to prevent double deductions.
5. Show pending, partial and matched totals. Export exceptions with reasons. A reviewer can undo a match with audit history while preserving the original receipt.

### Reconciliation fixture

| Input or action | Expected result |
|---|---|
| ₹1,000 online receipt, first payout ₹588 with ₹12 fee | ₹600 gross allocated, ₹400 still pending |
| Second payout ₹392 with ₹8 fee | ₹1,000 gross allocated, ₹980 in bank and ₹20 expenses |
| Reimport both payouts | No extra bank movement, expense or revenue |
| Replay with a changed fee under the same ID | Review conflict, preserve original records |
| Separate ₹100 receipt fully refunded before payout | Zero remaining settlement if the provider reports zero fees. Link the existing refund once. |

For the first two payouts, cash changes by zero. Sales remain at their original amount. Net profit falls by ₹20 only if those fees were not already recorded. The example assumes fees include all applicable charges.

## Verification and rollout

Run repository, service, direct IPC, UI and CSV tests on a migrated backup copy. Compare opening amounts and source totals before and after migration. Exercise an interrupted import, concurrent save, restore, unauthorized correction and a closed-period reversal. Pilot one bank and one provider file format. Keep live provider access outside the first release.

If the difference between expected and observed balances cannot be explained, suspend new matching and posting for the affected account. Preserve read access, original statements and audit entries. Resolve the mismatch before resuming.
