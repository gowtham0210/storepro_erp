# Vyapar banking and payments

17 December 2026 · Windows desktop · [StorePro comparison](vyapar-banking-payments-gap.md) · [Delivery plan](planning/VYAPAR_BANKING_PAYMENTS_GAP_PLAN.md)

**A recorded payment, a bank movement and a provider settlement can occur on different dates.** Vyapar exposes separate controls for these events. Its online settlement screen also separates the bank transfer from the expense for processing charges. Keep those distinctions when comparing totals.

## Bank accounts and internal movements

The account screen supports multiple accounts, search, balance display, editing, invoice bank details and UPI QR settings. It distinguishes the bank used to collect a payment from the bank selected for printing. The delete path checks eligibility before opening confirmation and can report an account already used in a transaction. The complete deletion policy remains unverified.

| Action | Observed menu mapping | Expected movement from report branches |
|---|---|---|
| Cash to bank | `TXN_TYPE_BANK_ADJ_ADD` | Reduce cash and increase the selected bank |
| Bank to cash | `TXN_TYPE_BANK_ADJ_REDUCE` | Increase cash and reduce the selected bank |
| Bank to bank | `TXN_TYPE_BANK_TO_BANK` | Subtract on the source statement and add on the destination statement |
| Adjust bank balance | Opens with `TXN_TYPE_BANK_ADJ_ADD_WITHOUT_CASH` | Bank-only correction. A separate reduction type appears in report logic. |

The statement reads the selected bank ID to choose the side of a transfer. It can identify the other bank, carry a balance forward and show deposits, withdrawals and running balance. For a cheque transfer the renderer switches to the underlying transaction subtype to determine direction. See the [accounting study](vyapar-accounting.md) for the cash-side logic. Atomic storage and recovery after an interrupted save were not tested.

## Cheques

1. **Find an instrument.** The cheque screen has search, filters, reference number, amount, cheque date and post-dated cheque settings. The UI mentions reminders. Delivery timing remains unknown.
2. **Record a transfer.** The deposit or withdrawal dialog resolves a payment account to a bank ID, supplies the transfer date and description, looks up the linked transaction type and requests a closed status.
3. **Save the change.** The business method reads the previous record, writes the new status and transfer fields, records a modification date and logs the change. A conditional path queues a sync update.
4. **Reopen.** A confirmation action calls a separate method. It writes open status, clears the close description, resets the destination field, updates dates, logs the change and refreshes payment information.

Closing is a user-recorded action in the observed path. No independent bank confirmation was established. Reopening alone does not prove a cheque bounced. Whether the original party balance or historical statement changes after reopening needs a live check.

## Online collections and settlement

The following observations come from the payment integration components. They concern Vyapar's bundled gateway workflow. Support for importing arbitrary bank files was not established.

| Surface | Observed behavior | Important limit |
|---|---|---|
| Online payments | Status labels distinguish unsettled, partially settled and settled. Requested and received amounts appear separately. | Labels alone do not establish how the provider allocates partial payouts. |
| Online settlements | Date, amount settled, fees, tax and identifiers appear in the grid or export. Summary fields cover receipts, charges, refunds and settlements. | Check whether each fee field already includes tax before combining totals. |
| Bank transfer | The action looks for an existing bank adjustment by the gateway's internal transaction key. It can show a completed state. | A lookup alone cannot prove duplicate prevention during concurrent saves. |
| Processing expense | A separate action can create an expense. The proposed entry includes a gateway reference, settlement date and line item. | Transfer completion and fee recording have independent indicators. |
| Excel | The export maps the settlement identifier column to the row's `utr` field. The transfer lookup uses a separate internal key. | Preserve the displayed reference and internal key individually when comparing files. |

An illustrated check uses ₹1,000 received, ₹20 total fees including tax and ₹980 credited to the bank. The original customer receipt explains the sale. The transfer moves ₹980 and the fee accounts for the other ₹20. Counting the deposit as another sale would overstate revenue by ₹980. This is a reconciliation example, not an observed payout.

## Evidence and confidence

The installed `Vyaparapp/resources/app.asar` SHA-256 was rechecked as `ef7a8ede0c9ac1646301f2df7dde1f8ff1abf87026b27cc38a21dfac410f4266`. REA MCP 6.8.0 analyzed nine extracted JavaScript bundles under limits of 3,000 semantic nodes and 300 unknowns. Evidence ID `ev_54be9a4308d3cbb3f8cdb7c9ea979a81d25a97a6c490e8be3da9fb7e534d3fcb`. Temporary copies were removed.

The selection included three BankStatement bundles, two bank-accounts bundles, Cheques UI and Redux actions, CashInHand and the EDC payment transaction helper. A separate local static pass resolved escaped strings and rotated tables in these and additional shared bundles. The following filename fragments locate the main evidence.

| Bundle fragment | Anchors |
|---|---|
| `bank-accounts_index_ts`, `BankStatementController_js` | `canDeletePaymentInfo`, `getFromBankId`, `getSubTxnType` |
| `Cheques_index_tsx` | `setChequeCurrentStatus`, `setTransferredToAccount`, `setTransferDate` |
| `bizLogic-BizLogic_AccountInfo` | `ChequeLogic`, `updateChequeStatus`, `reOpenCheque`, `logTransactionChanges` |
| `payment-integration_components_account-status-banner` | `CreateBankTransferAction`, `CreateExpenseAction`, `prepareDataForOnlineSettlementsExcel` |
| `default-payment-integration_components_accept-payment-online` | `getBankTxnIdForOnlineSettlementDAL`, `COL_BANK_ADJ_PG_VYP_UTI` |

No application scripts were executed, no shop records were accessed and no live payments or provider calls were made. This establishes code paths and UI controls. Availability by plan, exact clearing dates, matching accuracy and failure behavior remain unverified.

## Live checks for a disposable company

- Deposit and withdraw cash, transfer between banks and reverse the transfer. Compare both statements, cash flow and consolidated receipts.
- Issue and receive separate post-dated cheques. Transfer each on a later date and reopen one. Compare the party ledger, bank statement, original payment and audit history on each date.
- With provider test data, compare a partial payout and its remainder. Record the fee before the transfer, then repeat in reverse order. Retry both actions and verify one expense and one bank entry per applicable settlement.
- Compare a refunded payment with the provider export and the local bank statement. Check which identifier survives export and whether fee tax is already included.
