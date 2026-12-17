# Vyapar accounting and finance

17 December 2026 · Windows desktop · Static research

[StorePro comparison](vyapar-accounting-gap.md) · [Delivery plan](planning/VYAPAR_ACCOUNTING_GAP_PLAN.md) · [Transaction types](vyapar-sales-transaction-types.md)

## What the reports answer

A shop owner can ask how much money changed hands, how much cash should be in the drawer, or where a transfer went. Vyapar has separate report paths for these questions. A deposit from cash into a bank illustrates the distinction. Cash Flow subtracts the amount, the destination bank gains a deposit and the Day Book renderer has no ordinary sales receipt for that transfer.

| Question | Surface | Evidence in this build |
|---|---|---|
| What happened during the day? | Day Book | Transaction total, payment type, money in, money out, difference, transaction filters, Excel and print options |
| How did physical cash change? | Cash Flow | Opening cash, cash in and out, running cash, closing cash and a zero-amount toggle |
| What is on hand now? | Cash in Hand | Total, transaction search, cash type and an Adjust Cash action |
| How can money move? | Bank Accounts | Account search, current balance, cash deposit, withdrawal, bank transfer and bank adjustment actions |
| What changed one account? | Bank Statement | Deposit, withdrawal, running balance, opening and balance forward |
| What does the business own and owe? | Balance Sheet | As-of date, account groups, assets, equity and liabilities, opening differences and Excel export |

## Evidence and limits

REA MCP 6.8.0 inspected the installation and analyzed temporary copies of six renderer bundles. The first full response exceeded the transport limit. A second run with a larger response buffer succeeded. The analysis capped semantic nodes at 3,000 and unknowns at 300. The findings below come from separately decoding escaped strings and resolving rotated string tables in memory, then reading the report branches. No application JavaScript was executed. No shop records were accessed.

- Installed archive at `%LOCALAPPDATA%\Programs\Vyaparapp\resources\app.asar`
- SHA-256 `ef7a8ede0c9ac1646301f2df7dde1f8ff1abf87026b27cc38a21dfac410f4266`
- REA analysis ID `ev_6ecc2dfcf5f82fde82a2edcd1850a11c7b217647225e9d359dda9b5858acbf93`. Temporary inputs and the raw response are outside this repository.
- To locate each source, search the archive directory for the unique filename fragment below. **Branch** identifies a calculation in the renderer. **UI** identifies a label, field or action. **Check** marks a question for a live test.

| Key | Bundle fragment | Search anchors |
|---|---|---|
| D | `DayBookReportContainer_jsx` | `getCashAmount`, `dayBookMoneyIn`, `dayBookMoneyOut` |
| F | `CashFlowReportContainer_jsx` | `loadTransactionsForCashFlowReport`, `runningCashInHand` |
| C | `CashInHand_index_tsx` | `getCashInHandTransactions`, `AdjustCashModal` |
| A | `bank-accounts_index_ts` | `MoneyTransferModal`, `adjust-bank-balance` |
| B | `BankStatementController_js` | `getFromBankId`, `TXN_TYPE_BANK_BALANCE_FORWARD` |
| S | `BalanceSheetNew_tsx` | `BalanceSheetExcelHelper`, `getAccountClosingBalance` |

## Day Book and Cash Flow

**Branch D.** The row builder reads an amount through `getCashAmount`. For payment-in and payment-out it combines that value with discount and redeemed amount for the displayed total. For ordinary sales it combines the value with outstanding balance and redeemed amount. Money columns use the movement amount separately. Journal rows read two dedicated fields. **Check** how the upstream loader populates the amount for split tenders, discounts and redemptions. The accessor name alone cannot establish a cash-only filter.

**Branch F.** The loader receives dates, firm and the zero-amount flag, initially off. Under firm ID zero the component requests cash as of the preceding day and the end date. The other branch initializes the balances to zero. The row calculation starts from opening cash and updates the running amount in sequence. **Check** the reported closing figure against the last row under each firm filter and in exports.

| Event with a nonzero amount | D money column | F running cash effect when supplied a cash amount |
|---|---|---|
| Sale, purchase return, payment-in, other income, sale order advance | In | Increase |
| Purchase, sale return, payment-out, expense, purchase order advance | Out | Decrease |
| Cash adjustment up or down | In or out | Increase or decrease |
| Deposit cash into bank or withdraw from bank | Neither ordinary in nor out branch | Deposit reduces cash, withdrawal increases it |
| Bank-only increase or decrease | In or out | No matching cash adjustment branch |
| Party-to-party receipt or payment | In or out | No corresponding ordinary cash branch |
| Journal | Separate in and out fields | Apply signed amount |
| Opening cash | No ordinary receipt branch | Apply signed amount if an opening row is supplied |

These are renderer classifications. A loader may omit transactions or supply zero. An order's full face value cannot be inferred from its movement. F also substitutes the cheque transfer subtype before classifying movement and treats loan instalments, processing fees and charges as outflows. Clearing dates and pending cheque treatment remain open.

## Cash and bank workflows

**UI C and A.** Cash in Hand connects cash payments to a searchable history and an adjustment action. A multiple-cash-account flag exists. Bank Accounts exposes three transfer directions and a separate balance adjustment. Payment gateway status and invoice printing settings also appear here. Neither a settlement matching workflow nor the availability of multiple drawers was verified.

**Branch B.** The statement adds a signed balance forward to the running value. An opening entry also changes the balance and is displayed by sign. For bank-to-bank transfers the source side subtracts the amount and identifies the destination. The other side identifies the source and adds the amount. This supports tracking both sides of a transfer. Atomic posting, edit history and reversal rules require database or runtime evidence.

## Balance Sheet

**Branch S.** The Excel helper reads asset and equity/liability closing balances from the account hierarchy. It adds the opening difference account to the liability-side total. When the absolute difference between the two totals is at most 0.01, the helper sets the displayed liability-side total equal to assets. This is presentation logic in the export. It provides no evidence that underlying balances were corrected.

The visibility test considers opening balance, period debits, period credits and defaults. It excludes opening balance equity in that path and filters certain tax accounts by country. Current assets, current liabilities, capital and profit and loss appear in the component. An older Balance Sheet bundle also exists. Which screen opens by default, how inventory is valued and how profit is posted remain unverified.

## Live checks still needed

Use a disposable company with known opening balances. Capture on-screen rows and exports before and after each event.

1. Split a sale across cash, bank and credit. Compare the bill, D movement, F cash and B deposit. Repeat with a credit-only sale and toggle zero rows.
2. Deposit cash, transfer between two banks, then withdraw. Check each running balance and whether D shows neutral rows. Reverse once and compare both dates.
3. Record a cheque, clear it on a later date and inspect pending and cleared statements. Repeat with a rejected cheque.
4. Compare the same dates across all firms and one firm, including a backdated cash adjustment. Compare the prior closing with the next opening.
5. Compare S on screen and in Excel with an opening difference of 0.01 and then 0.02. Trace the difference account separately.
