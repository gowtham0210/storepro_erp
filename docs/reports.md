# Reports, dashboard and CSV export

How StorePro reports on sales, stock, purchases and expenses, and saves reports as files (PRD FR-090
to FR-096 in section 6.9; modules M19 and M22-03). **Manage → Reports** opens on
Overview (the dashboard) and lists every other report on the left, under group headings
(`src/renderer/src/reports/reportGroups.ts`); a narrow window shows a dropdown instead. A new report is added to one group there. Section 2 describes the main ones.

## 1. What the figures mean (M19-02)

The definitions live in one place, `src/shared/reports.ts` (`REPORT_METRICS`), and the screens, the
CSV files and this page all use those words. **Gross sales, discounts, tax, refunds, net sales and
collections are separate lines and are never folded into one "total"** (FR-096).

| Figure         | Meaning                                                                                             |
| -------------- | --------------------------------------------------------------------------------------------------- |
| Bills          | Completed sales that were not voided, counted on the day they were billed                           |
| Gross sales    | Quantity × price for every item, before any discount. Tax is inside it when prices include tax      |
| Discounts      | Line discounts plus each line's share of any bill discount                                          |
| Tax            | GST or sales tax on those bills. Already inside the billed total, whichever way the store prices    |
| Round-off      | The adjustment that rounds each bill to the store's rounding step                                   |
| Billed total   | What customers were charged: gross − discounts, plus tax when prices exclude it, plus round-off     |
| Refunds        | What was paid back on returns taken in the period (goods and tax), counted on the day of the return |
| Net sales      | Billed total − refunds                                                                              |
| Collected      | Money received on those bills, by payment method. **On account** is not money received (`M17-07`)   |
| Sold on credit | The part of those bills put on customers' accounts. Shown on its own line; not collected            |
| Paid back      | Refund money paid out on returns in the period, by payment method                                   |
| Net collected  | Collected − paid back, by payment method                                                            |
| Voided         | Bills cancelled after billing; left out of everything above and shown on their own line             |
| Average bill   | Billed total ÷ bills, rounded half up to the minor unit                                             |

Rules that apply everywhere:

- **Finalised transactions only.** A sale counts once it is completed; held bills never do.
- **Reports show the current state.** A sale voided later disappears from the day it was billed on.
- **Reversals count on their own day.** A refund is counted on the day of the return, whenever the sale
  was made. So a past day's figures change only through voids. A period that holds a return but not its
  sale shows the refund against no bills, and a negative net.
- **The store's day.** A day is midnight to midnight in the store's time zone (**Settings**), including
  23 and 25 hour days when the clocks change. A bill at 23:59 and one at 00:01 are on different days even
  though they are a minute apart. Both ends of a period are included.
- **Exact money.** Every amount is an integer in minor units summed from stored amounts. The only thing
  rounded is the average bill.
- **Each invoice's own price basis.** If the store changed between prices that include tax and prices
  that exclude it, sales on either side keep their own basis.

## 2. The reports

All need `report.view` (administrators and managers). Pick a period with the **From** and **To** dates or
a quick period (Today, Yesterday, Last 7 days, This month, Last month). It is kept in the address, so a
reload or a tab change keeps it, and it starts as today at the store. A backwards period is refused on
screen without asking; a period is at most 731 days.

| Tab             | Shows                                                                                                                                               | Task     |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Overview        | Net sales, bills, average bill, refunds; how the figures are made up, line by line, each with its definition; money by payment method; voided bills | M19-03   |
| Sales           | One row for every date in the period (quiet days show zeros) and a Total row                                                                        | M19-04   |
| Top items       | Items by net sales value or net quantity: sold − returned in the period, voided sales left out, items with no net sales left out                    | M19-05   |
| Stock           | Stock on hand **now** (no period), worth at cost, low and out-of-stock counts, items with no cost price flagged                                     | M19-06   |
| Items by party  | What each customer bought less returns, or what was bought from each supplier, item by item                                                         | Plan 1.4 |
| Stock detail    | Opening, in, out and closing stock of each item in the period, with the closing value at today's cost price                                         | Plan 1.1 |
| Stock movements | Every movement across all items in the period, with the document behind it                                                                          | M19-06   |
| Purchases       | Posted goods receipts by supplier and one by one. Drafts are not purchases                                                                          | M19-07   |
| Expenses        | By category and by how it was paid, by the date spent; voided expenses on their own line                                                            | M19-08   |
| Returns         | What came back, by reason, goods, cashier, item and day; value refunded and goods written off; every returned line                                  | M16-15   |

- **Stock value** is on hand × cost price, rounded like an invoice line. Only stock above zero and with
  a cost price is valued; negative stock is not.
- **Stock by category** (Stock tab) covers every item the filters match, not just the page on screen, and adds up to the totals.
- **Stock detail** reads `v_inventory_movements` only. In and out follow the sign of each movement, so a voided bill is stock out on its
  sale day and stock in on the day it was voided. Closing stock of one period is the opening stock of the next, and for a period ending
  today it equals stock on hand (tests check both). An archived item is listed only if it had stock or moved. The closing value uses
  today's cost price, because cost prices on past dates are not stored.
- **Items by party** counts a return on the day of the return, returns without an invoice included, so a customer can have a negative row.
  Sales amounts include tax and leave out round-off; they add up to **Sales by category** less its refunds. The supplier side adds up to
  **Purchases**: posted receipts only, and goods sent back are not taken off.
- **Purchases** are the supplier bills posted in the period: goods, GST and total (with round-off). Bills posted before
  GST was added to them count at their old total and are marked "GST not included".
- **Top items:** quantities in different units (kg and pieces) aren't comparable, so rank by value to
  compare across them.
- **Expenses** carry a business date, not a time, so they are matched on that date as entered.
- **Returns** (M16-15) counts returns on invoices and returns without an invoice, on the day of the
  return. _Value refunded_ is the refund for the goods, tax included, and adds up to **Refunds** on the
  sales report (a test checks it). _Goods written off_ is the refund value of lines whose goods were
  marked as written off; it is what the customer was refunded, not what the goods cost. A line with no
  reason shows as _Not recorded_. An exchange's return is counted like any other return. The CSV
  (`returns_…`) holds a table for each grouping and then every returned line.

## 3. How the numbers are kept right (M19-09)

- One definition of every total: reports read the ledger views (`v_sale_totals`,
  `v_sale_return_totals`, `v_inventory_movements`, `v_stock_on_hand`), so a report can't add things up
  differently from an invoice.
- **Reconciliation tests** (`src/main/reports/reportService.test.ts`) check each figure against totals
  worked out separately from the invoices (`salesService.get`) and returns: gross, discounts, tax,
  round-off and billed total equal the sum of the invoices; collections plus sold on credit equal
  billed; net collected equals net sales when nothing was sold on credit; the daily rows add up to the period total; and the store-day edges (23:59 and 00:01,
  the first and last instants of a day) and a 25-hour daylight-saving day land on the right dates.

## 3a. Credit reminders (M17-16)

**Credit reminders** lists customers who still owe money from more than a chosen number of days
ago, with phone numbers, for calling them; nothing is sent. Repayments settle the oldest money
first, so the part owed for longer is what they owe less what was added in those last days. It has
no period: it is as of today. See [`customers.md`](customers.md) §18.

## 3h. Day book (M19-21)

**Day book** lists every bill, customer return (with or without an invoice), customer repayment,
supplier payment and expense in the period in time order, with money in and money out. A bill's
money in is what was paid (not what went on account), and a return's money out is what was paid
back (not what went back on the customer's account).

## 3g. GST data for the auditor (Excel)

**Reports → GST** is shown to stores in India that have a GSTIN saved. Pick a period, check the
figures on screen, and press **Export to Excel** (needs `data.export`). The plan and the reasons
behind it are in `docs/planning/GST_EXPORT_PLAN.md`. Phase A reports sales; **phase B** adds purchases and input tax credit (ITC).

The workbook `gst_<from>_to_<to>.xlsx` has these sheets:

| Sheet             | Holds                                                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Summary           | Store, GSTIN, period, sales, credit notes and net by CGST, SGST, IGST and cess, counts, and the notes                                        |
| GSTR-1 B2B        | Invoices to buyers with a valid GSTIN: one row per invoice and rate, with invoice value and place of supply                                  |
| GSTR-1 B2C        | Every other sale less its returns, added up by state and rate. Below zero when there are more returns than sales                             |
| GSTR-1 B2C large  | Invoices above ₹1 lakh to unregistered buyers in another state                                                                               |
| Credit notes      | Returns taken against an invoice, one row per note and rate, with the whole note's value, the place of supply and where the note is reported |
| HSN B2B, HSN B2C  | HSN, description, unit, quantity, value and tax by rate; sales minus credit notes                                                            |
| Documents issued  | One row for each number series (and financial year): first and last number, how many, and how many cancelled                                 |
| GSTR-3B 3.1       | Outward supplies after credit notes: taxable, and nil rated or exempt                                                                        |
| Purchase register | Every received line: supplier, GSTIN, bill number and date, item, HSN, rate, taxable value, GST, and whether credit is claimable             |
| GSTR-3B ITC       | Table 4(A)(5): credit by CGST, SGST and IGST, plus what could not be counted                                                                 |
| Sales register    | Every invoice line, for the auditor's checking                                                                                               |
| Notes             | What the file does not cover                                                                                                                 |

Rules:

- **Same figures as the other reports.** The query reads the same sale and return views as the
  Overview tab; a test checks that tax and taxable value add up to its totals. Voided invoices are left
  out of the figures and counted as cancelled in documents issued.
- **Registered buyer** means the GSTIN on the sale (or, for older sales made before StorePro
  saved customer details with the bill, on the customer) has the right shape and a real state
  code (`src/shared/gst.ts`). A badly typed number is listed as B2C and named in the notes. The
  last (check) character must be right too (`isValidGstin` in `src/shared/regions.ts`); the same
  check is used for suppliers.
- **History stays fixed.** A sale keeps the customer's name and GSTIN saved on the bill
  (`sale_customer_details`), even when that GSTIN was blank and the customer is given one later (a
  saved blank stays B2C). Only sales from before StorePro saved those details (no row in
  `sale_customer_details`) still read the customer's record of today, and the notes count them.
- **Each credit note goes to one place** (`creditNotePlace`). A buyer with a valid GSTIN: credit notes, registered. A
  buyer without one whose original invoice was B2C large: credit notes, unregistered; the original invoice's value
  decides, also when it is from an earlier month. Everyone else: taken off the B2C sheet. The sheet lists all of them and
  marks the last kind "Already taken off B2C", so nobody enters them twice. A test checks that B2B, B2C and B2C large,
  less the other credit notes, equal GSTR-3B 3.1.
- **Number series** are worked out from the number itself (`seriesOf`), because a sale does not store its series: the longest
  known prefix that fits, else the text before the last 6 digits (the shop changed its prefix later).
- **Invoice numbers longer than 16 characters** in the period are counted in the notes.
- **Money is a number** in rupees with two decimals, not text, so the auditor can add it up.
- **Purchases and ITC (phase B).** A goods receipt line now stores the GST rate the supplier charged
  (`goods_receipt_items.gst_rate_bp`, migration 0026). The receipt form shows a **GST %** field on each
  line for stores in India with a GSTIN, starting from the item's own rate (for lines against an order,
  from the item's current rate). The cost on a line is the price **before** GST. Posted receipts in the
  period count, by the day they were posted. The supplier's GSTIN decides the tax: the same state as the
  store gives CGST and SGST (half each), another state gives IGST. A supplier with no GSTIN gives
  no credit, one with a wrong GSTIN gives none either and is marked "Check GSTIN" and named in the notes, and a line with no rate is marked "Rate missing"; neither is guessed at. Posted receipts also keep the supplier's name and GSTIN and each line's item name and HSN from the day the receipt was posted (migration 0039 filled older ones once). Later edits to the supplier or item do not change past periods, with one exception: if the GSTIN on the receipt was blank or wrong and the supplier now has a valid GSTIN, the corrected GSTIN is used so the tax credit can be claimed, and the notes name the receipt (at most 10, then "and N more"). If the GSTIN on the receipt was already valid, clearing or changing it on the supplier later does not change past periods.
- **Place of supply and IGST.** A sale delivered to another state carries IGST and its state (see
  `docs/pricing-and-tax.md`). **GSTR-1 B2B** shows the state of each invoice. **GSTR-1 B2C** is added up by
  state and rate. **GSTR-1 B2C large** lists an unregistered buyer's inter-state invoice above ₹1 lakh,
  one row per invoice and rate; B2C then leaves those invoices out. A customer's GSTIN counts only when
  its last character is right; a number with a typing mistake is listed as unregistered, with a note.
- **Not covered yet.** The GSTR-3B inter-state table for unregistered buyers, by state, is not made.
  Purchase returns to suppliers carry no GST and are not
  taken off the credit. Credit to be reversed (table 4B) is not worked out. Returns taken without an
  invoice carry no tax and are not credit notes. The notes sheet says so. A GST practitioner should
  check the layouts before a return is filed from them.
- The export is written in the audit log as `report.exported` with report "GST data".

## 3f. Reconciliation of the Release 1.1 reports (M19-15)

`src/main/reports/reportReconciliation.test.ts` runs two long random months (about 460 actions in
all): credit sales, part-paid bills, repayments and their reversals, returns that restock or write off,
voids, opening balances, supplier bills with and without payment dates, supplier payments and their
reversals. Afterwards every new report is compared with a figure worked out in the test from the raw
tables, without the ledger views the reports read:

- **Owed to us / We owe:** each customer's and supplier's balance, the totals, the age groups (which add
  up to the balance), money paid ahead, and overdue on each supplier.
- **Collected:** money on bills equals the non-credit payments on bills that were not voided;
  repayments equal the receipts that were not reversed. Credit ("on account") is never in what was
  collected, and recording a repayment changes nothing in the sales report.
- **Profit:** sales before tax and cost equal the bill and return lines worked out line by line, and tie
  to the sales report (billed, less round-off, tax and the refunds before tax).
- **Sales by cashier, category and customer:** each split's rows add up to the sales report.

## 3e. Sales by cashier, category and customer (M19-14)

The **Sales by** tab splits the period's sales three ways. Each split adds up to the sales report for
the same dates (billed total, discounts, tax, refunds and net sales), and the Total row of each CSV is
that same figure.

- **Cashier:** bills rung up by each cashier. A refund counts for the cashier who **processed the
  return**, like the Returns tab. Also shows how much of each cashier's bills was put on account.
- **Category:** made from the bill lines, so a bill with items from two categories counts in both
  (the bill count in the Total row is the real number of bills). Round-off belongs to a whole bill, not
  to a category, so it is shown on its own line and is in the totals. Items with no category are
  "No category". A refund counts for the category of the goods that came back.
- **Customer:** bills by who bought; bills with no customer are "Walk-in customers". A refund counts for
  the customer of the bill it came off, or the customer named on a return without a bill. A customer
  with only a refund shows a negative net. Needs `customer.view`, because it shows customer names.

Voided bills are left out. The screen shows the 200 rows with the most sales; the CSV
(`sales-by-cashier_…`, `sales-by-category_…`, `sales-by-customer_…`) has them all. Tests:
`src/main/reports/salesBreakdown.test.ts`.

## 3d. Credit and collections on the dashboard (M19-13)

Below the sales figures, the **Overview** has a **Collected** block for the chosen period (today until
another is chosen), and two figures as of today:

- **Total collected** is money that came in: payments taken on bills (cash, UPI and the other methods) plus
  **customer repayments**, by payment method, with the two kept in separate columns. Sales put on
  account are **not** collected, and refunds are not taken off (they are on the sales report).
- **Customer repayments** are counted on the day received. A repayment that was reversed is left out.
  A repayment is never part of sales: it does not change bills, billed total or net sales.
- **Owed to the store** and **Owed by the store** are the same totals as the **Owed to us** and
  **We owe** tabs.

Tests: `src/main/reports/collectionsReport.test.ts` checks that bills' part equals the sales report's
collected figure, that credit is never in it, that reversals are left out and that the owed figures
equal the two tabs.

## 3c. Profit and margin (M19-12)

**Profit** (for people with `report.profit`: administrators and managers) shows, for a period, by day,
category and item:

| Figure                   | Meaning                                                                                                                                                    |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sales before tax         | What was sold after discounts, without tax or round-off, less the same on goods that came back. Voided bills are left out.                                 |
| Cost of goods sold       | The **cost price recorded on the bill line when it was sold** times the quantity. A later change to a cost price does not change past profit.              |
| Profit                   | Sales before tax minus cost of goods sold, on lines that had a cost price. It is before rent, wages and other expenses.                                    |
| Margin                   | Profit as a percentage of those lines' sales before tax.                                                                                                   |
| Sales with no cost price | Sales before tax on lines that had no cost price when sold, and on returns without an invoice. Kept out of profit and margin so they are never overstated. |

How returns count: a return on an invoice takes off the sales before tax it refunded, on the day of
the return. If the goods **went back on the shelf** their cost is taken off too. Goods **written off or
set aside** keep their cost, because the store lost them. A return without an invoice has no recorded
cost, so it goes into "Sales with no cost price".

The sales-before-tax figure ties to the sales report: billed total, less round-off, less tax, less
(refunds minus the tax refunded). Tests in `src/main/reports/profitReport.test.ts` check that, the
hand-worked figures and the CSV. The screen shows the 100 items with the most profit; the CSV
(`profit_<dates>.csv`) has all of them.

## 3b. Owed to us and We owe (M19-10, M19-11)

Two tabs show money on accounts as it stands today, so neither has a period.

- **Owed to us** lists each customer who owes money, largest first, with what they owe split into
  **0–30, 31–60, 61–90 and over 90 days**, and the date of their last repayment. The total at the top
  is the sum of the rows.
- **We owe** lists each supplier the store owes, largest first, with the same four age groups, how
  much is **overdue** (on bills whose payment date is before today) and how much is **due this week**
  (bills due from today to six days later, today included). Bills with no payment date are in the age
  groups but in neither of the other two.

How age is worked out (written once in `src/shared/ageing.ts`): every entry on an account either
raises what is owed (a credit sale, a purchase bill, an opening balance) or lowers it (a repayment, a
payment, a refund put back on the account, a credit note). Lowering entries settle the **oldest money
first**; what is left keeps its own date, and its age is the number of store days from that date to
today. So the four groups add up to the balance on the account exactly, and a customer or supplier
whose account is in credit has no age.

Money on accounts that are **in credit** (a customer who paid ahead, a supplier paid before a bill) is
shown on its own as **Paid ahead**. It is never taken off what is owed to someone else. Overdue and
due this week never exceed what the account owes, so a payment that was not set against a bill still
reduces them.

Both tabs save as CSV (`receivables_<today>.csv`, `payables_<today>.csv`), with the same totals row.
The tests are in `src/main/reports/receivablesPayables.test.ts` and `src/shared/ageing.test.ts`.

## 4. CSV export (M22-03, FR-095)

Each tab has **Export CSV** for people who hold `data.export` (administrators and managers). It asks
where to save (the operating system's save dialog; nothing is written until a place is chosen, and
closing the dialog writes nothing and isn't an error).

- **It reconciles with the screen.** The file is built from the same report the screen shows (all of
  it, not just the page on screen), by `src/shared/reportCsv.ts`. The Total row of the sales file is the
  summary on screen; tests compare each file with its report and with the invoices.
- **Format.** UTF-8 with a byte-order mark so Excel keeps names and the rupee sign. Money is a plain
  decimal (`1249.00`, no symbol or grouping) and quantities have no trailing zeros, so spreadsheets read
  numbers. Times are the store's own.
- **Spreadsheet formula injection is blocked.** A text cell that starts with `=`, `+`, `-`, `@`, a tab or
  a carriage return (a product named `=HYPERLINK(...)`) is written with a leading apostrophe so it stays
  text. Real numbers, including negative amounts, are left as they are.
- **Files:** `sales_2026-10-19_to_2026-10-20.csv` (a single day: `sales_2026-10-19.csv`),
  `top-items_…`, `items-by-customer_…`, `items-by-supplier_…`, `stock_<today>.csv`, `stock-detail_…`, `stock-movements_…`, `purchases_…`, `expenses_…`, `returns_…`, `profit_…`, `sales-by-…`, `receivables_…`, `payables_…`. The sales,
  purchases and expenses files hold more than one table, each with its own header and Total row,
  separated by a blank row.
- **Large exports.** Stock and movements include every row; an export of more than 500,000 rows is
  refused with a request to choose a shorter period.
- **Audit.** Every saved export records `report.exported` (the report, the period, the number of rows
  and the file name, not the folder). A write failure gives a plain message ("check the folder can be
  written to and that the file isn't open in another program").

## 5. Where things are

| What         | Where                                                                                   |
| ------------ | --------------------------------------------------------------------------------------- |
| Definitions  | `src/shared/reports.ts`                                                                 |
| Queries      | `src/main/reports/reportRepository.ts`                                                  |
| Service      | `src/main/reports/reportService.ts` (`exportReport` for CSV)                            |
| Validation   | `src/shared/schemas/reports.ts`                                                         |
| IPC channels | `reports:*` (`src/main/ipc/handlers/reports.ts`)                                        |
| CSV          | `src/shared/csv.ts`, `src/shared/reportCsv.ts`, `src/main/reports/electronFileSaver.ts` |
| Screens      | `src/renderer/src/pages/ReportsPage.tsx`, `reports/`                                    |

## 6. Not done yet

- **Profit and margin reports** (sales cost snapshots are stored, but cost accounting wasn't asked for).
- **Reports by cashier, category or customer**, and hourly sales.
- **A dashboard on the home screen.** It is the Reports page's first tab.
- **Printing reports.** Export to CSV and print from a spreadsheet.
- **Excel (.xlsx) and PDF export.**
- **CSV product import** (M22-01, M22-02) is in the backup-and-import workstream.
