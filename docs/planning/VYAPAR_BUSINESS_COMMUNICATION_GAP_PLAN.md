# Business communication delivery plan

17 December 2026 · [Research](../vyapar-business-communication.md) · [Gap analysis](../vyapar-business-communication-gap.md)

Proposed changes for StorePro. Each phase can ship independently once its prerequisites are met.

## P0 · Make the existing handoff accurate

- Change the default reminder to “Hello {customer}, your outstanding balance at {store} is {balance}.” Preserve merchant-edited templates. Check how saved defaults are stored before migrating existing stores.
- Remove automatic attachment claims from the invoice default. Use the presence of a document and the PDF save result to choose instructions. For reminders, show “Review the message and send it in WhatsApp” or the equivalent email instruction.
- Keep the audit event as `share.opened`. A failed external launch must leave the draft editable and produce no opened event.

**Release checks** — Repeat the Net 60 case with ₹100 outstanding. Verify the balance appears without a due claim. Verify a settled account cannot compose a reminder. Test both channels with a reminder, a skipped or cancelled save and a saved invoice. Only the saved invoice should prompt the clerk to attach the saved file.

## P1 · Review overdue balances

Reuse the credit service's business date, terms fallback and outstanding amounts. Group eligible invoices by customer. Show total outstanding, overdue subtotal, earliest overdue date and contact status. Let the clerk open each draft individually and recheck eligibility immediately before handoff. Keep account reminders available separately.

| Fixture | Expected result |
|---|---|
| ₹600 overdue and ₹400 due next month | Show ₹1,000 outstanding and ₹600 overdue. An overdue draft requests ₹600. |
| ₹200 paid against the overdue invoice during review | Refresh to ₹400 overdue and require review of the changed draft. |
| Due today or fully paid | Exclude from the overdue list. |
| Search hides a checked customer | Show the visible selection count and exclude hidden rows from the action. |
| Two customers share a phone number | Flag for review. Keep balances and drafts separate. |
| Missing contact or restricted access | Explain the blocked action. Enforce permissions in the main process. |

A scheduled reminder can initially create a review task. Recheck settlement, contact preferences and duplicate tasks when it becomes due. A task never implies permission to send.

## P2 · Evaluate provider-backed dispatch

Proceed only after selecting a supported channel, establishing pricing and defining opt-out, retention and role controls. Require explicit batch approval with recipient count, channel, cost where known and a per-recipient preview.

Track each attempt by store, recipient, purpose, invoice set, channel and reminder period. Persist a duplicate-prevention key before dispatch. Separate validation failures, provider acceptance, confirmed delivery, definite failure and unknown outcomes. Reconcile unknown outcomes before retrying. Avoid storing message bodies in general audit logs.

**Release checks** — With a fake provider, select three recipients. Block one invalid number, accept one request and fail one. Retry only the failed request after revalidation. Simulate timeout, duplicate callbacks, quota exhaustion, restart and opt-out. Confirm the accepted recipient receives no second request and the operator can reconcile every selected row.
