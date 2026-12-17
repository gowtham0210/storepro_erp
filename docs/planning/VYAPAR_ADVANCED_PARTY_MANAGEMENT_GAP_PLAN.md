# Advanced party management delivery plan

17 December 2026 · Proposed changes against StorePro main at `c961f14`

[Vyapar evidence](../vyapar-advanced-party-management.md) · [Comparison and test fixture](../vyapar-advanced-party-management-gap.md)

**First release goal** — A collector can see which invoices are overdue, explain the amount and prepare a reminder for the right customer. Existing account ageing, statements, credit approvals and supplier allocations keep their current rules.

## 1. Add a due-date view · P1

Keep the current age filter. Offer separate choices for “Balance older than” and “Invoices overdue”. Explain the basis beside the date control and in exports.

- Reuse the invoice service's saved terms and store fallback. Display the effective due date, days late, original amount, allocations, outstanding amount and customer ID. Label any fallback date.
- Group outstanding invoices by stable customer ID and keep invoice drill-down. Use current, 1–30, 31–45, 46–60 and over 60 days late for the new view. Keep existing account-age bands unchanged.
- Show account balance, overdue invoices and unapplied credits separately. Flag discrepancies for review. Avoid requesting payment on an invoice that could already be covered by an unapplied receipt.
- Show supplier bills in a distinct payable view. Use supplier terms and dates. Restrict customer reminder actions to receivables.
- Check report and account permissions in the main process for lists, drill-downs and exports.

**Acceptance** — Port the two ₹500 bills from the [fixture](../vyapar-advanced-party-management-gap.md) into a permanent integration test. At day 45, the 30-day age view includes ₹1,000 across these customers and the overdue-only view includes ₹500. Allocate ₹200 to the overdue bill. The overdue total becomes ₹300. Test the due date, one day later, every band boundary, a reversal, an advance and a customer without saved terms.

## 2. Introduce party groups · P1

Start with one optional reporting group per customer or supplier and a visible unassigned group. Keep price list membership independent. Use the account type and ID together to avoid collisions.

1. Support create, rename, archive, restore and assignment. Show the affected count and a preview before bulk changes. Audit previous and new assignments.
2. Filter directory, outstanding balances and follow-up lists by current group. Preserve archived accounts in financial history. Disable contact actions for inactive parties.
3. For period sales and purchases, preserve the group at posting. Use an explicit unknown historical group where earlier membership cannot be reconstructed. Attribute linked returns to the original group.
4. Reconcile group activity to the corresponding StorePro sales and purchase reports. Define whether fixed assets or job work belong in each measure before using the Vyapar group report as a comparator.

**Acceptance** — Move a customer from Retail to Wholesale after an invoice. The old invoice stays in Retail for historical reporting. The current portfolio moves to Wholesale. New sales follow the new group. Selling prices, credit limits and balances remain unchanged. Include two similar names, an unassigned supplier, a return after reassignment and a bulk operation denied by permissions.

## 3. Add follow-up scheduling and history · P1

Begin with a local task queue and operator-reviewed communication. Store next follow-up date, optional repeat interval, assigned operator, preferred channel and pause reason. Opening WhatsApp or email records a handoff. Only record delivery when evidence exists.

- Recheck active status, permissions, contact details, balance, outstanding invoices and prior attempts when a task becomes due and immediately before handoff.
- Cancel paid reminders and refresh partial payments. Pause disputed amounts and opt-outs. Prevent duplicate tasks after app restart or repeated clicks.
- Preview recipient, relevant invoice references, overdue subtotal, overall balance and date. Require recipient review and keep each customer's statement separate.

**Acceptance** — Schedule two customers with similar names. Pay one in full before the follow-up date. Only the other remains eligible. A payment during preview forces recalculation. A missing number, inactive party or unavailable channel leaves a visible task with a reason. No test sends a real message.

## 4. Link related accounts · Conditional

Offer a reviewed link between a customer and supplier representing the same business. Retain separate records, statements, approvals and permissions. A link grants no additional access. Any future offset needs an explicit authorized accounting workflow.

**Acceptance** — A linked customer owes ₹800 and the shop owes the supplier ₹500. An authorized owner sees both figures. A customer-only viewer cannot see supplier amounts. Linking or unlinking creates no financial posting and changes neither balance.

## Release checks

Run the existing credit, customer, supplier, statement and reminder suites. Add role-specific IPC and renderer checks, CSV reconciliation and a migrated backup restore. Compare prior balances and statement totals before and after enabling groups. Pilot the read-only due-date view first. Disable scheduling independently if duplicate or stale tasks appear, preserving audit history.
