# Advanced party management gaps in StorePro 1.3.0

17 December 2026 · [Vyapar research](vyapar-advanced-party-management.md) · [Delivery plan](planning/VYAPAR_ADVANCED_PARTY_MANAGEMENT_GAP_PLAN.md)

**Give collectors an overdue-only view alongside the existing age filter.** A reproducible example shows why. Two ₹500 bills issued on the same day appear together on the 30-day reminder list. Only one is overdue. The list follows its age rule correctly, but a collector needs due dates to decide whom to contact.

## Baseline and test results

Pulled `docs/vyapar` with fast-forward only and fetched GitHub main. Reviewed [c961f14](https://github.com/gowtham0210/storepro_erp/commit/c961f14bb96de25d464b57b4410b1fcb7a3d0ec0). This supersedes older branch comparisons in the credit and supplier notes for the workflows covered here.

Vitest 5.0.5 ran on temporary archives of that commit with locked production dependencies installed without lifecycle scripts and workspace development tools. **144 existing tests in 20 files passed.** The selection covered customer records, credit, allocations, statements, supplier terms and dues, reminders and ageing. A second run of the reminder suite passed five tests, including four repeats and one new temporary test. The test exercised real StorePro services on a migrated test database. No production records or messaging services were used.

## Reproduction — age and overdue status

Using the fixture in `src/main/reports/creditReminders.test.ts`, create two credit-enabled customers, set different payment terms, move the store clock back 45 days, sell ₹500 on account to each and return to the reporting date. Neither has repayments. Compare `creditService.listInvoices` with `reportService.creditReminders` by customer ID.

| Customer | Invoice status on day 45 | Older than 30 days | Older than 60 days |
|---|---|---:|---|
| 15-day terms | Overdue by 30 days | ₹500 | Excluded |
| 60-day terms | Due in 15 days | ₹500 | Excluded |

Both rows entered the 30-day report. The invoice service marked only the first overdue. At 60 days neither row appeared, including the overdue one. This isolates the difference between the two filters. It does not show that StorePro sent anyone an incorrect message.

**Why.** The reminder report subtracts recent positive ledger entries from the current balance, floors the result at zero and excludes zero results. The invoice service checks outstanding amount and the saved bill terms. A bill is overdue the day after its due date. Without saved terms the service uses the store's overdue-days threshold.

The receivables and payables reports answer a third question. Their shared ageing helper applies credits to the oldest charges first and ages residual charges from the charge date in 0–30, 31–60, 61–90 and over-90-day bands. Explicit invoice allocations and on-account money can make invoice-level dues differ from this account-level distribution.

## Capability comparison

| Area | StorePro at c961f14 | Opportunity |
|---|---|---|
| Directory | Separate customer and supplier records, archive and restore workflows | Add group filters across lists. Preserve stable IDs and separate ledger permissions. |
| Segmentation | Customer price list assignment and sales analysis by customer | A general-purpose party group and group sales/purchase roll-up were not found. Changing a reporting group should leave prices unchanged. |
| Credit limits | Per-customer enablement, store default or individual limit, approvals and audit | Retain existing checks. Show limits and available credit beside outstanding amounts where authorized. |
| Statements | Customer and supplier statements have carried-forward balances, transaction rows and running totals | Provide direct navigation from a group or ageing result to the relevant account and document. |
| Due dates | Customer invoices retain their terms. Supplier terms use the supplier bill date or receipt date fallback. | Add due-date bands and invoice drill-down alongside existing charge-age reports. |
| Reminders | Age-filtered list, CSV, customer-level reminder template and a manual share action for active debtors | No per-customer recurring schedule or follow-up history identified. Preview overdue amount separately from total balance. |
| Two-sided relationships | Customer and supplier records have distinct balances | Consider explicit links for the same business. Avoid automatic offsetting. Vyapar's signed export alone cannot justify merging ledgers. |

## Risks to test before implementation

- The reminder query selects positive balances without an active-status predicate. The Customers page offers the reminder button only for an active debtor. Retain historical receivables while checking contact eligibility separately.
- The current reminder template receives the account balance. An overdue-only reminder needs an explicit overdue amount and a list of included invoices. Recheck after payments and returns.
- A group joined from the current directory can change prior-period breakdowns when a party moves. Distinguish current portfolio reporting from group at transaction time.
- Match by stable account IDs. A shared name, phone number or tax identifier should prompt review before linking two records.

## Source map

| Path under `src/` | Evidence |
|---|---|
| `main/reports/reportRepository.ts` near 1047 and `main/reports/reportService.ts` near 514 | Positive balances, cutoff, permissions, sorting and CSV inputs |
| `main/credit/creditService.ts` near 503 and `main/credit/customerAllocations.test.ts` | Due date calculation, payments, stored terms and overdue boundary |
| `shared/ageing.ts`, `main/reports/reportService.ts` near 888 and 949 | Account ageing and charge-date buckets |
| `main/credit/creditService.test.ts`, `main/purchasing/supplierPaymentTerms.test.ts` | Credit limits, approval and supplier due dates |
| `main/credit/customerStatement.test.ts`, `main/purchasing/supplierStatement.test.ts` | Date-range opening and closing balances |
| `shared/schemas/pricing.ts`, `renderer/src/reports/RemindersTab.tsx` | Price-list assignment and age-based reminder filters |
| `renderer/src/pages/CustomersPage.tsx` near 340 and `main/share/shareService.ts` near 181 | Active debtor action and reminder template inputs |
