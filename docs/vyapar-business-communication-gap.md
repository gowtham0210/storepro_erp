# Business communication gap analysis

17 December 2026 · [Vyapar research](vyapar-business-communication.md) · [Proposed work](planning/VYAPAR_BUSINESS_COMMUNICATION_GAP_PLAN.md)

Compared with [StorePro main at c961f14](https://github.com/gowtham0210/storepro_erp/tree/c961f14bb96de25d464b57b4410b1fcb7a3d0ec0) after refreshing GitHub. The documentation branch contains an older application snapshot.

## Highest priority findings

**The default reminder can call a future balance due.** In a temporary test, a customer with 60-day terms bought ₹100 on credit. The invoice returned `overdue: false` on the sale date. The default reminder still contained “₹100.00 is due”. The account balance was correct. The wording can prompt early collection.

The customer list offers Remind for active customers with positive balances. In `src/main/share/shareService.ts`, reminder composition checks `customer.view` and a positive balance. It supplies store, customer and balance to the template. It never selects overdue invoices. In contrast, `src/main/credit/creditService.ts` compares each outstanding invoice's due date with today and falls back to store terms when the date is missing. Use neutral balance wording for the existing action. Reserve overdue wording for the sum of overdue outstanding amounts.

**The share dialog can ask for a nonexistent attachment.** Reminders return `pdfName: null`. The dialog hides the PDF action but its instructions and both channel success messages still ask for a PDF. Separately, the default invoice says the file is attached even when the clerk skips saving it. The handoff carries text and recipient details. The clerk must attach any file manually. See the [printing comparison](vyapar-invoice-printing-gap.md) for the A4 setting dependency.

## Capability comparison

| Workflow | StorePro evidence at the pinned revision | Remaining decision |
|---|---|---|
| Personalize a message | `src/shared/messageTemplates.ts` defines invoice, quotation, sale order, delivery challan and reminder templates. It validates variable names and substitutes blank text for missing values. | Preview with real available fields. Omit optional date clauses when a date is missing. |
| Contact one customer | `src/renderer/src/share/ShareDialog.tsx` allows text edits, PDF saving and WhatsApp or email handoff. The WhatsApp helper normalizes ten-digit Indian numbers. | Keep manual sending available. Decide separately whether SMS or provider integration justifies its costs. |
| Choose a collection audience | `src/main/reports/reportService.ts` supports age filtering. The Remind action in `src/renderer/src/pages/CustomersPage.tsx` targets one customer. | Age and contractual overdue status can diverge. Build a review list using the credit service and make filtered selection explicit. |
| Track outcomes | `shareService.open` calls the external adapter and records `share.opened` with a label and channel, excluding the body. | Display “Opened” for handoffs. Provider acceptance, failure and delivery require independent evidence. |
| Repeat or batch reminders | The reviewed paths expose no equivalent to Vyapar's per-party frequency controls, bulk dispatch or mixed result counts. | Start with a review queue. Add scheduling and retries only after defining recipient permissions, duplicate handling and observable results. |

## Verification

Vitest 5.0.5 passed 30 checks across four suites in a temporary copy of the pinned source. The total includes 29 existing checks and one temporary Net 60 reproduction. The renderer emitted warnings for undefined mocked settings queries. No external messaging service was used.

- `src/main/share/share.test.ts` covers composition and adapter handoff. To reproduce the extra case, copy the payment reminder test, set customer terms to 60 days before checkout, assert the first invoice is not overdue and retain the existing due-text assertion.
- `src/shared/messageTemplates.test.ts` and `src/renderer/src/share/share.test.tsx` cover template and dialog behavior.
- `src/main/reports/creditReminders.test.ts` covers the report path. See also the [party analysis](vyapar-advanced-party-management-gap.md).

The temporary case confirms current behavior. A permanent regression test should assert the corrected wording when implemented.
