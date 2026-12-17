# Vyapar advanced party management

17 December 2026 · Windows desktop · [StorePro comparison](vyapar-advanced-party-management-gap.md) · [Delivery plan](planning/VYAPAR_ADVANCED_PARTY_MANAGEMENT_GAP_PLAN.md)

**A party's balance, overdue invoices and sales activity answer different questions.** The Party Report classifies an account balance by sign. Sale Ageing groups outstanding invoice amounts by days past due. The group report aggregates commercial activity, including some fixed asset and job work transactions. Each report needs its own reconciliation.

## Directory, grouping and account status

The party screen exposes group creation, group selection, active and inactive status, and payment reminders. The status handler calls the party business logic to update the record. Separate bulk status dialogs exist. Whether an inactive party can settle an old invoice or appear in each report needs a live test.

The group report joins a transaction to a name record by ID and then to its current group. It supports dates, firm and store filters. The query groups by group ID and transaction type. **Implication** — changing a party's group may reclassify earlier sales when a report is regenerated. The query joins the current assignment. Confirm with a before-and-after export. Check unassigned records separately because the group join is an inner join.

### What counts as group activity

For each transaction type the loader adds the recorded cash, balance and loyalty amounts. It then combines those totals as follows.

| Displayed measure | Calculation traced in the loader |
|---|---|
| Sales | Sales + fixed asset sales − sale returns |
| Purchases | Purchases + fixed asset purchases + job work out − purchase returns |

For example, ₹1,000 sales, ₹200 fixed asset sales and ₹100 sale returns produce ₹1,100 group sales. Purchases of ₹600, fixed asset purchases of ₹250, job work out of ₹50 and purchase returns of ₹40 produce ₹860 group purchases. These are illustrative inputs. The result cannot be used to infer how much cash changed hands.

## Party balance and statement

The Party Report Excel path reads one signed amount per row. It sends a negative value's magnitude to payables and a nonnegative value to receivables. The opposite cell starts empty. Credit limit appears when the column is selected and the party's limit is enabled with a nonzero value. Optional contact, tax and custom-field columns also appear.

This corrects an inference in the earlier [credit](vyapar-customer-credit.md) and [supplier](vyapar-supplier-dues.md) notes. Two column headings do not establish simultaneous gross amounts on a single row. The underlying storage rules and any offsetting of customer and supplier obligations remain open. A limit in an export also does not establish when the sale screen blocks or approves excess credit.

The statement renderer has an accounting view with debit, credit and running balance plus a pinned total row. Other state fields track sales, purchases, expenses and money in and out. Reconcile one date range against its opening balance, transactions and closing balance before comparing the statement with an ageing report.

## Sale ageing and reminders

The ageing processor reads invoice date, due date, current balance, original amount components, reference, prefix, party and group. It compares invoice due date with the selected report date. It adds **current outstanding balance** to the applicable bucket. The invoice detail retains both amount and balance.

| Days past due | Destination |
|---|---|
| Due today or later | Current |
| 1–30 | First overdue bucket |
| 31–45 | Second overdue bucket |
| 46–60 | Third overdue bucket |
| 61 or more | Fourth overdue bucket |

The report sums current plus all four buckets and retains an invoice list for drill-down. The traced accumulator uses the party name as its key and stores the ID on the result. Test duplicate display names if the master permits them. A historical report date alone does not prove that later receipts are excluded from the supplied current balances.

The party screen carries a reminder date and frequency. One WhatsApp path checks for a phone number and tests whether the party owes money before opening creation or editing. The sale ageing screen includes WhatsApp, email and SMS actions. Delivery, retries, opt-out handling and whether scheduled actions send automatically were not verified.

## Evidence and live checks

REA MCP 6.8.0 analyzed nine JavaScript bundles from the installed archive. SHA-256 `ef7a8ede0c9ac1646301f2df7dde1f8ff1abf87026b27cc38a21dfac410f4266`. Evidence ID `ev_e17a7530a24394f67936d7d622b7b6475e7d9aa5e00268fb13369c5d376ee7fa`. Limits were 3,000 semantic nodes and 300 unknowns. Temporary copies were removed.

A separate local static pass resolved escaped strings and rotated tables. The last row below identifies an additional shared database bundle used to check the group calculations.

| Archive filename fragments | Evidence |
|---|---|
| `Parties_components_landing`, `PartyActiveInactiveDialogs` | Status changes, group controls, debtor check and reminder state |
| `PartyReportContainer`, `PartyStatementReportContainer` | Signed amount, limit, custom fields, debit and credit columns |
| `SaleAgeingReportContainer` | `processSaleAgingReportData`, due-day boundaries and invoice rows |
| `PartyGroupSalePurchaseReportContainer`, `SalePurchaseReportByPartyContainer` | Group filters and report entry points |
| `PaymentReminderController`, `SetPartyPaymentReminderController` | Reminder configuration and notification date |
| `dbManager-DBManager_DALLayer_AuditTrails` | Query and loader for `getSalePurchaseReportByPartyGroup` |

No live Vyapar scripts ran, shop records were accessed or messages sent. In a disposable company, compare two parties with similar names, a group reassignment, a partially paid bill, a subsequent reversal and a reminder cancelled after full repayment. Check day 30/31, 45/46 and 60/61 boundaries in both grid and export.
