# Vyapar — sales and transaction types (reference)

Research only. Static read of Vyapar desktop `app.asar` strings. No StorePro comparison, no design advice.

Tags: **OBS** = observed literal (bundle cited) · **INF** = inferred (confidence; alternative) · **UNK** = not found (next read). Not found ≠ does not exist.

---

## 1. Scope, method, limits

| Item | Detail |
|---|---|
| Target | `C:\Users\GowthamS\AppData\Local\Programs\Vyaparapp\resources\app.asar`, sha256 `ef7a8ede0c9ac1646301f2df7dde1f8ff1abf87026b27cc38a21dfac410f4266` (REA inventory) |
| Extraction | asar header parsed in Python; 508 non-vendor `.js` bundles copied to the session scratchpad. App not run; install and `%APPDATA%\Vyaparapp` untouched. |
| REA | `analyze_javascript_application` (15 selected bundles) hit its 300 s per-source deadline and parsed 0 files. It contributed artifact identity and inventory only. Evidence `ev_b3e6e00a…`. 22 integrity mismatches on unpacked native `.node`/`.dll` files (normal post-pack signing). |
| De-obfuscation | Bundles use javascript-obfuscator with a plain string array plus a rotation checksum. Arrays were decoded **statically in Python**: the array was parsed, the `parseInt` checksum replayed, and `_0x…(0x..)` lookups inlined as literals. No bundle JS was executed. 475 of 508 bundles decoded. The 33 left were vendor-like or extraResources (gpm-ui chunks, logger, licence pages), not needed. Control flow was not de-obfuscated and no code is copied here. |
| Skipped | `default-features_gpm-ui_dist_esm_index_js` (12.0 MiB, UI kit). |
| Deviation | `utilities-…AgGridComponentRenderer…ApiUtility…8eec98` is 8.06 MiB, just over the ~8 MB rule. It was **included** because it is core non-vendor code (it holds `getTxnTypeForUI` and context-menu rules). |
| Limits | Labels show that features and rules exist in the UI. Runtime order and edge cases are not verified. Some messages are built at runtime ("Specified " + X + " No. …"). |

Bundle short names used below:

| Short | Bundle |
|---|---|
| KMP | `default-packages_kmp-shared-core_runtime_vyapar-shared-core_js-…df7dcc` (txn ids, settings map/defaults, error map, schema) |
| CONST | `constants-Constants_Accounting_ChartOfAccount_AccountCategoryHierarchy_ts-…d137ef` (display names, statuses, themes, e-invoice mapping) |
| UTIL | `utilities-Utilities_AgGridComponentRenderer_tsx-Utilities_ApiUtility_…8eec98` |
| SPC | `salePurchaseContainer-UIComponent_jsx_SalePurchaseContainer_PaymentTransaction_jsx-…8fc74e` (sale/purchase form) |
| GLB | `default-packages_global_dist_index_js…` (form ARIA labels/test-ids) |
| BIZ | `bizLogic-BizLogic_AccountInfo_ts-…db3159` |
| DAL | `dbManager-DBManager_DALLayer_AuditTrails_AuditTrailsDAL_ts-…d32572` |
| CL | `dbManager-DBManager_DALLayer_creditLine_creditLineDAL_ts-…27e00c` (data-fix expected values) |
| CONV | `uicontroller-UIControllers_ConvertToReturn_js-UIControllers_ConvertToSalePurchase_js-…4cc99a` |
| ORD | `uijsx-UIComponent_jsx_OnlineStore_OnlineOrders_OnlineOrders_jsx-UIComponent_jsx_SalePurchaseO-841cfc` |
| EP | `uijsx-UIComponent_jsx_estimate-proforma_index_tsx` |
| DCC | `uijsx-UIComponent_jsx_DeliveryChallanContainer_jsx` |
| BULK | `…BulkConversion_BulkConversion_tsx` |
| SET | `settings-UIComponent_jsx_Settings_Settings_jsx-…7e75a4` |
| FIRM | `uijsx-UIComponent_jsx_AddEditFirmDialog_jsx-…2d3d3a` (also hosts POS billing UI) |
| EINV | `default-features_e-invoicing_src_index_ts-features_van-sales…152889` (repeat invoice, lite sale, URP) |
| UAE | `default-features_e-invoicing_src_countries_uae_*` |
| EDC | `components-components_EDCPayments_…` bundles |
| SHK | `constants-Constants_EventPropKeys_PartyEventProps_js-…977c11` (shortcut table) |
| LITE | `features_lite-sale_pages_LiteSaleForm_LiteSaleProvider_tsx` |
| GSTST | `utilities-Utilities_TxnTypeCellRenderer_gst-status_ts` |

---

## 2. Transaction type table

Ids come from KMP (`TXN_TYPE_*` hex literals). UI names come from CONST `TxnTypeStringForUI` (the SMS heading is in brackets). Effects come from the app's own sum-up routines: stock (BIZ `updateItemStockQuantity`, CL expected-stock query), party balance (DAL `getExpectedNameBalance`), and cash/bank (DAL `getCashInHandAmount`, `getBankBalanceForAllBanks`). Party "+" means receivable up.

| Id | Const | UI name | Stock | Party | Cash/bank | Convertible to | Tag |
|---|---|---|---|---|---|---|---|
| 1 | SALE | Sale ["Sale Invoice"]; subtypes PoS Sale, Mobile POS Sale, Lite Sale, Sale (Repeating) | − qty | + balance | + received | Credit Note; Cancelled Sale | OBS KMP, CONST, UTIL, BIZ, DAL |
| 2 | PURCHASE | Purchase ["Purchase Invoice"] | + qty | − | − paid | Debit Note | OBS |
| 3 | CASHIN | Payment-In | — | − (cash + discount) | + | — | OBS |
| 4 | CASHOUT | Payment-Out | — | + | − | — | OBS |
| 5 / 6 | R/POPENBALANCE | Receivable / Payable Opening Balance | — | + / − | — | — | OBS |
| 7 | EXPENSE | Expense | — | − if party | − | — | OBS |
| 21 | SALE_RETURN | **Credit Note** ["Sale Return"] | + qty | − | − refund | — | OBS |
| 23 | PURCHASE_RETURN | **Debit Note** ["Purchase Return"] | − qty | + | + | — | OBS |
| 24 | SALE_ORDER | Sale Order | reserved + (open qty − qty on linked sales) | — | advance counted while not complete | Sale (full or partial); bulk Sale | OBS BIZ, DAL |
| 28 | PURCHASE_ORDER | Purchase Order | — | — | advance (conditional) | Purchase (full only) | OBS |
| 27 | ESTIMATE | Estimate (UI also "Estimate/Quotation") | — | — | — | Sale, Sale Order | OBS (in no effect switch) |
| 83 | PROFORMA | Proforma Invoice | — | — | — | Sale, Sale Order | OBS |
| 30 | DELIVERY_CHALLAN | Delivery Challan ("Delivery Note" in Gulf) | reserved + while open | — | — | Sale; bulk Sale | OBS |
| 29 | OTHER_INCOME | Other Income | — | — | + | — | OBS; no party effect INF med (alt: no party field) |
| 60 / 61 | SALE_FA / PURCHASE_FA | Sale FA / Purchase FA | FA − / + | + / − | + / − | — | OBS |
| 65 | CANCELLED_SALE | Sale[Cancelled] ["Cancelled Invoice"] | restored on cancel | reversed | payment links deleted | — | OBS BIZ `cancelInvoice` |
| 66 | STOCK_TRANSFER | Stock Transfer | ± per godown | — | — | — | OBS |
| 70 | JOB_WORK_OUT_CHALLAN | Job work out (Challan) | reserved via adj 73 | — | — | Job work out (71) | OBS |
| 71 | JOB_WORK_OUT | Purchase (Job work) | via mfg/consumption adjs | − | − | — | OBS party/cash; stock INF med |
| 50 / 51 | PARTY_TO_PARTY_TRANSFER_RECEIVED / _PAID | Party to Party [Received] / [Paid] | — | − / + | listed | — | OBS |
| 81 / 82 | JE_PARTY_RECEIVED / _PAID | Journal Entry [Received] / [Paid] | — | via JE | — | — | INF med |
| 10 / 11 / 12 | ADJ_OPENING / ADD / REDUCE | Opening Stock / Add Adjustment / Reduce Adjustment | + / + / − | — | — | — | OBS |
| 52 / 53 | ADJ_MANUFACTURE / CONSUMPTION | Manufacture / Consumption | + / − | — | — | — | OBS |
| 72 / 73 | ADJ_*_CHALLAN | (job-work challan adjustments) | reserved only | — | — | — | OBS |
| 62 / 63 / 64 | ADJ_OPENING_FA / APPRECIATE / DEPRECIATE | Opening Assets / Appreciate / Depreciate | FA | — | — | — | OBS |
| 13–20, 22, 25, 26 | BANK_* / CASH_ADJ_* / CHEQUE_TRANSFER / BANK_TO_BANK / CASH_OPENINGBALANCE | Cash Deposit, Cash Withdraw, Bank Adj, Cheque Deposit/Withdraw, Bank to Bank, Opening Cash … | — | — | cash/bank only | — | OBS |
| 40–45 | LOAN_* | Opening Loan, Processing Fee, EMI Paid, Loan Adjustment, Charges on Loan | — | — | loan account | — | OBS names |
| 67–69 | LOYALTY_* (67 is also PARTY_OPENING) | loyalty points | — | — | — | — | OBS ids; effects UNK |
| 8 / 9 | BEGINNING_BALANCE_PAYABLE / RECEIVABLE | Payable / Receivable Beginning Balance | — | ? | — | — | UNK (read the close-book code) |
| 31 / 32 | LINKED_CASHIN / CASHOUT_OPENINGBALANCE | Prev. linked amount (Payment-in/out) | — | ? | — | — | UNK |
| 74 / 75 | OTHER_ACCOUNT_OPENING | Opening Balance | — | — | — | — | OBS names |

Grouping (OBS unless marked):

| Group | Types |
|---|---|
| Stock + party + cash | Sale, Purchase, Credit Note, Debit Note, Sale FA, Purchase FA |
| Party + cash, no stock | Payment-In/Out, Expense (if party), P2P, Job work out (stock via adjustments) |
| Reserved stock only (non-posting) | Sale Order, Delivery Challan, Job work out challan |
| No posting | Estimate, Proforma; Purchase Order (advance only) |
| Stock only | Stock adjustments, Manufacture/Consumption, Stock Transfer |
| Cash/bank only | Bank/cash adjustments, cheque transfer, Other Income |

Other groups seen: `JOB_WORK_TXN_TYPE_GROUP` = [71, 70]; `VAN_TRACKING_TXN_TYPES` = [1, 3, 7, 21]; `UAE_EINVOICE_TXN_TYPES` = [1, 21, 60]; `TXN_TYPES_ELIGIBLE_FOR_PAYMENT_LINK` = [1]. All OBS CONST/EINV.

Status ids (column `txn_status`, CONST): 1 TXN_OPEN, 2 ORDER_OPEN, 3 ORDER_INPROGRESS, 4 ORDER_COMPLETE, 5 ORDER_PARTIAL_OPEN. Payment status names: paid / unpaid / partial / overdue. Recycle-bin status: 0 default, 1 deleted, 2 restored. All OBS.

---

## 3. Conversion matrix

Link table `kb_linked_transactions` (txn_source_id → txn_destination_id). Closing a source sets status 4; a partial conversion sets status 5 (DAL `closeOrderForm`). OBS.

| From \ To | Sale | Sale Order | Purchase | Credit Note | Debit Note | Job work out | Notes | Tag |
|---|---|---|---|---|---|---|---|---|
| Sale Order | ✔ full or **partial** | — | — | — | — | — | "Would you like to keep this Sale Order open for the remaining items to be invoiced later?" → "Convert as Partial" / "Invoice Normally". Partial SO cannot be edited. Partial works only for SOs edited on desktop. | OBS SPC, ORD |
| Estimate / Proforma | ✔ | ✔ | — | — | — | — | menu options "Convert to Sale" and "Convert to Sale Order"; row shows "Sale Invoice no. X" / "Sale Order no. X" | OBS EP |
| Delivery Challan | ✔ | — | — | — | — | — | optional goods-returned dialog (setting "Goods return on Delivery Challan"); returned qty must be < sold qty | OBS CONV, DCC |
| Purchase Order | — | — | ✔ full only | — | — | — | button shown only when status is Open | OBS CONV, ORD |
| Sale | — | — | — | ✔ "Convert To Return" | — | — | return form prefills the original Invoice No./Date | OBS CONV |
| Purchase | — | — | — | — | ✔ | — | same as above | OBS CONV |
| Several DC + SO (same party) | ✔ bulk | — | — | — | — | — | warnings: currency, TCS/TDS, txn tax, additional-charge tax, godown, transport/UDF variations, reference-number exclusion; "Partial … cannot be bulk converted"; "Sale Orders without item(s) cannot be bulk converted" | OBS BULK |
| Online store order | ✔ | ✔ | — | — | — | — | "CONVERT TO SALE ORDER"; sets `txn_online_order_id` | OBS ORD, DAL |
| Job work out challan | — | — | — | — | — | ✔ | "Conversion to Job work out successful/failed" | OBS BIZ |
| Vyapar-network sale (buyer side) | — | — | ✔ | — | — | — | "Cannot convert payment-linked transactions to purchase." | OBS EDC |
| OCR bill upload | — | — | ✔ | — | — | — | `ocrConvertToBillClicked` | OBS SPC |

| Rule | Tag |
|---|---|
| One-way: once converted (types 24, 27, 83, 30, 28, 70 with status 4), editing is blocked with "This transaction has already been converted. Please close this window." | OBS BIZ |
| Remaining SO qty = SO qty − qty on linked sales | OBS DAL |
| The destination stores `convertedFrom` / `convertedFromTxnTypeId`. A single-source sale copies the source ref no into PO No. | OBS CONV |
| List labels: "Converted To <no>", "Converted To deleted Sale", "Converted to deleted invoice", "Converted qty" | OBS DCC, ORD |
| Does deleting a converted sale reopen its source? | UNK (read the BIZ delete path, `deleteLinkedTransactions`) |
| Is a return linked to its invoice in `kb_linked_transactions`? | INF med: no, only the copied ref no and date (alt: written in the save path) |

---

## 4. Per-type behaviour

List context menu: UTIL `filterContextMenu`. Menu ids: edit, cancelInvoice, delete, duplicate, openPDF, preview, print, rtn, receivePayment, paymentHistory, convertToSaleOrder, generateEInvoice, downloadAttachements, viewHistory. OBS.

| Type | Party | Number series | Statuses | Actions | Key messages | Tag |
|---|---|---|---|---|---|---|
| Sale | optional (cash sale: "Customer Name (Optional)"); required if received < total ("Party should be selected if amount is less than bill total"), for repeat invoices, and for e-invoice/EWB | auto; shared with Cancelled Sale | payment paid/unpaid/partial/overdue; GST status | edit, **cancel (Sale only)**, delete, duplicate, PDF, preview, print, return, receive payment (if not paid), payment history, DC-preview print, e-invoice, e-way bill, view history | "Specified Invoice No. is already used…"; "A few item quantities are not available in your stock…" | OBS UTIL, SPC, KMP |
| Purchase | INF med required (alt: unnamed allowed) | manual party bill no.; duplicate number for the same party → confirm | paid status | edit, delete, duplicate, return, make payment | "Specified <X> No. has already been used for same party. Do you still want to continue?"; "Vendor change is not allowed in edit mode" | OBS BIZ, SPC |
| Credit Note | INF med required | auto ("Return No.") | — | edit, delete, duplicate, make payment (refund), e-invoice | Return No. unique; UAE: "Credit note must reference the original sale invoice" | OBS |
| Debit Note | INF required | auto only if `is_auto_numbering_purchase_return_enabled` | — | edit, delete, duplicate, receive payment | — | OBS |
| Sale Order | INF required | auto ("Order No.") | Open, Overdue, Partial Open, Completed | convert, edit (not when partial or completed), delete, duplicate, print | "Editing a Partial Open Sale Order is not allowed." | OBS ORD |
| Purchase Order | INF required | auto | Open, Overdue, Completed | convert, edit, delete, duplicate | — | OBS |
| Estimate / Proforma | INF required | auto ("Estimate No." / "Proforma Invoice No.") | Open / Completed ("Converted") | convert ×2, duplicate, print, preview, PDF, delete, attachments | each feature behind a setting | OBS EP |
| Delivery Challan | INF required | auto ("Challan No.") | "Overdue: N days", Completed, Cancelled | convert, print (Delivered by / Received by), delete | — | OBS DCC |
| Payment-In / Payment-Out | required | In: auto ("Receipt No."); Out: optional auto | — | edit, delete, duplicate, payment history | "Total received amount cannot be less than the selected linked payments" | OBS |
| Expense / Other Income | INF optional | manual | — | edit, delete, duplicate | — | OBS partly |
| Cancelled Sale | — | shares the Sale series | — | view, PDF, print only | "This canceled sale cannot be deleted as payment was received using a PoS Machine." | OBS UTIL |
| Stock Transfer / adjustments / P2P / loan | — | — | — | view; no duplicate or print | — | OBS |

Share allowed for types 1, 2, 3, 4, 7, 21, 23, 24, 27, 28, 29, 30, 50, 51, 60, 61, 65 (OBS UTIL).

Edit guards (OBS BIZ, KMP):
- order already converted, or Partial Open
- closed cheque
- e-invoice IRN present on types 1/21/60 ("…can not be edited because e-Invoice is already genereted.")
- linked payments ("Payment has been linked for this transaction. So, this bill cannot be edited")
- EDC payment blocks editing the round-off

---

## 5. Sale form field inventory

Main source: GLB `SALE_PURCHASE_FORM_ARIA_LABELS` / `_DATA_TEST_IDS` (176 keys) and SPC. Setting gates are SETTING_* keys.

### 5.1 Header
| Field | Gate | Tag |
|---|---|---|
| Credit / Cash toggle | SETTING_ENABLE_DEFAULT_CASH_SALE | OBS |
| Lite-mode switch | — | OBS |
| Invoice vs Tax Invoice radio | SETTING_TAXINVOICE_ENABLED | OBS |
| Reverse charge toggle | SETTING_ENABLE_REVERSE_CHARGE | OBS |
| Firm / store selector ("You can not change firm when transaction is linked") | SETTING_MULTIFIRM_ENABLED | OBS |
| Txn-level wholesale checkbox | wholesale setting | OBS |
| Party ("Search by Name/Phone", "Add Party") | SETTING_BLOCK_INSTANT_PARTY_CREATION | OBS |
| Billing name | SETTING_ENABLE_DISPLAY_NAME | OBS |
| Phone ("Phone numbers are not saved for cash sale party.") | — | OBS |
| Billing / shipping address (select/change/remove) | SETTING_PARTY_SHIPPING_ADDRESS_ENABLED | OBS |
| Invoice prefix dropdown + Add Prefix | — | OBS |
| Invoice number ("Use only numbers") | SETTING_TXNREFNO_ENABLED | OBS |
| Invoice date (dates beyond 2033 blocked), time | SETTING_TXNTIME_ENABLED | OBS |
| Payment terms, due date (due date must not be before txn date) | SETTING_PAYMENT_TERM_ENABLED | OBS |
| State / place of supply (UAE emirates list too) | SETTING_ENABLE_PLACE_OF_SUPPLY | OBS |
| PO no. / PO date | SETTING_PO_DETAILS_ENABLED | OBS |
| E-way bill no. (+ view/cancel); e-invoice no. (read-only) | SETTING_ENABLE_EWAY_BILL_NUMBER, e-invoice | OBS |
| Additional header fields (text/date; max 60 chars, ≤10 dropdown values) | UDF config | OBS GLB, CONST |
| Currency + exchange rate | multi-currency | OBS |
| Transport (footer): Transport Name, Vehicle Number, Delivery Date, Delivery Location, Field 5/6 (off by default) | delivery UDFs | OBS DAL |
| Credit-limit hint ("Available Credit Limit", "…will exceed the limit by") | party credit limit | OBS |

### 5.2 Line items
| Column | Gate | Tag |
|---|---|---|
| Item category, item code, PO line ref | SHOW_ITEM_CATEGORY / CODE_IN_LINE_ITEM | OBS |
| Item (dropdown shows sale/purchase price, stock, location) | SETTING_SHOW_PURCHASE_PRICE_IN_ITEM_DROP_DOWN | OBS |
| Serial no. | SETTING_ITEM_SERIAL_TRACKING_ENABLED | OBS |
| HSN/SAC | SETTING_HSN_SAC_ENABLED | OBS |
| Description, count, size, model no. | ENABLE_ITEM_* | OBS |
| Batch, expiry, mfg date, MRP | ENABLE_ITEM_BATCH / EXPIRY / MANUFACTURING / MRP | OBS |
| Custom item fields | SETTING_ITEM_CUSTOM_FIELDS | OBS |
| Qty, free qty | SETTING_QUANTITY_DECIMAL, SETTING_FREE_QTY_ENABLED | OBS |
| Unit (secondary unit picked in the same dropdown) | SETTING_IS_ITEM_UNIT_ENABLED | OBS; secondary INF high |
| Price/unit + "With Tax" / "Without Tax" | SETTING_ENABLE_INCLUSIVE_EXCLUSIVE_TAX_ON_TRANSACTION | OBS |
| Discount % / amount; Disc. on MRP % | SETTING_ITEMWISE_DISCOUNT_ENABLED, SETTING_DISCOUNT_ON_MRP_ENABLED | OBS |
| Tax % / amount, cess | SETTING_ITEMWISE_TAX_ENABLED, ADDITIONAL_CESS | OBS |
| ITC eligibility, cost price | purchase side | INF high |
| Amount; footer totals for qty, free qty, discount, tax, cess | — | OBS |
| "Last 5 Sale Prices" hint | SETTING_SHOW_LAST_FIVE_SALE_PRICE | OBS |
| Wholesale price, party-wise item rate | wholesale / party-rate settings | OBS (names) |
| Barcode scan, Quick Entry, Add Row, search lines, column toggles | BARCODE / QUICK_ENTRY settings | OBS |

### 5.3 Totals
| Element | Tag |
|---|---|
| Txn discount % / amount (SETTING_DISCOUNT_ENABLED) | OBS |
| Txn-wise tax (SETTING_TAX_ENABLED); tax-on-tax conflict error | OBS |
| Additional charges ×3 (name, value, tax, SAC; SETTING_AC1..3) | OBS; default names UNK |
| Round off checkbox + amount | OBS |
| Total (editable) | OBS |
| Received checkbox ("Mark transaction as fully paid") + amount | OBS |
| Balance / Balance Due / Remaining Balance | OBS |
| Discount for cash; reverse-charge amount + payable | OBS |
| Linked payments: "TOTAL RECEIVED", "ADVANCE AMOUNT", "Linked Amount", "Unused Amount" (SETTING_BILL_TO_BILL_ENABLED) | OBS |
| TCS / TDS ("Manage TCS/TDS") | OBS; row labels UNK |
| CGST/SGST/IGST breakdown display | INF med |
| Show Profit/Loss | OBS |
| Description, image, document, T&C, no. of copies, "mark online order delivered" | OBS |

### 5.4 Payment at billing
| Element | Tag |
|---|---|
| Several payment-type rows ("Add Payment type", "Total payment") | OBS SPC, EDC |
| Per row: amount, Reference No., Cheque Date, bank account | OBS |
| Credit / partial (received < total → balance) | INF high |
| Payment gateway, EDC card machine, PhonePe QR | OBS |
| Loyalty redemption (`redeemedPoint`, "party doesn't have enough points") | OBS names; UI text UNK |

### 5.5 Tabs, repeat, shortcuts
| Element | Tag |
|---|---|
| Multi-tab form; invoice numbers kept unique across open tabs | OBS SPC |
| Save, Save & New, Share, Print, Generate EWB, Generate e-Invoice, Save & Generate Barcode (last action remembered) | OBS SPC |
| Ctrl+S save · Ctrl+N save & new · Ctrl+P save & print · Ctrl+R share (global list: "Save & Preview") · Ctrl+E EWB · Ctrl+I e-invoice · Ctrl+T/W/Tab tabs | OBS SPC, SHK |
| Alt+S Sale, P Purchase, I Pay-In, O Pay-Out, E Expense, F Sale Order, G PO, M Estimate, K Proforma, R Cr. Note, L Dr. Note, Q Other Income, J P2P, X Journal, Z POS; Alt+D likely Delivery Challan | OBS SHK; Alt+D INF med |
| Duplicate (resets payments to one cash row) | OBS |
| Repeat invoice: Never/Daily/Weekly/Monthly/Yearly, Repeat Every, Starts On, Ends On, Except days, Pause | OBS EINV |
| Repeat rules: party required; base currency only; Sync required; credit/stock limits ignored; per-invoice vs series edit prompt | OBS SPC, EINV |
| Hold / draft bill | UNK (no string anywhere; check POS tab persistence) |
| Max tabs (full form) | UNK |

### 5.6 POS and lite sale
| Element | Tag |
|---|---|
| POS: at most 10 open bills; F2 qty, F3 item discount, F4 remove, F6 unit, F8 charges, F9 bill discount, F10 loyalty, F12 remarks | OBS FIRM |
| POS pay panel: Cash/UPI, Amount Received, Change to Return, Cashier, Partial Pay (needs customer), Multi Pay; one card machine at a time | OBS FIRM |
| Lite sale: name, phone, items, subtotal, discount, balance; full-mode-only settings ignored | OBS LITE, EINV |
| Lite blocked when the bill has MRP-based tax items | OBS KMP |

---

## 6. Settings and rules

Map of 488 SETTING_* → db key names in KMP, defaults from the KMP default switch, labels from SET help groups. All rows OBS unless noted. "A/B" defaults: INF med that A is the new-company default and B the legacy unset value.

| Key | Meaning (label) | Default |
|---|---|---|
| SETTING_TXNREFNO_ENABLED | Invoice/Bill No. | 1 |
| SETTING_TXNTIME_ENABLED / PRINT_TXNTIME_ON_INVOICE | time on txns / on print | 0 / 0 |
| SETTING_ENABLE_DEFAULT_CASH_SALE | Cash Sale by default | 0 |
| SETTING_ENABLE_DISPLAY_NAME | Billing Name of Parties | 0 |
| SETTING_PO_DETAILS_ENABLED | Customers P.O. Details | 0 |
| SETTING_TAXINVOICE_ENABLED | Enable Tax Invoice | 0 |
| SETTING_ENABLE_INCLUSIVE_EXCLUSIVE_TAX_ON_TRANSACTION | Inclusive/Exclusive tax on rate | 1 |
| SETTING_INCLUSIVE_TAX_ON_OUTWARD / INWARD_TXN | default price mode (1 = incl, 2 = excl) | 2 / 2 (excl) |
| SETTING_SHOW_LAST_FIVE_SALE_PRICE | last 5 sale prices | 0 |
| SETTING_FREE_QTY_ENABLED | Free Item Quantity | 0 |
| SETTING_TAX_ENABLED / DISCOUNT_ENABLED | txn-wise tax / discount | 0 / 0 |
| SETTING_ITEMWISE_TAX / DISCOUNT_ENABLED | item-wise tax / discount | 0 / 0 |
| SETTING_IS_ROUND_OFF_ENABLED, ROUND_OFF_TYPE, ROUND_OFF_UPTO | round-off | A1/B0, 1, 1 (enum meanings UNK) |
| SETTING_EINVOICE_ENABLED | E-Invoicing | A1/B'' |
| SETTING_ENABLE_EWAY_BILL_NUMBER | E-way bill no. field | 0 |
| SETTING_GENERATE_ENABLE_EWAY_BILL_NUMBER | Generate E-way Bill | UNK |
| SETTING_REPEAT_INVOICE (`is_repeat_invoice_enabled`) | Repeat Invoices | A0/B'' |
| SETTING_DELETE_PASSCODE_ENABLED | passcode for edit/delete | 0 |
| SETTING_BILL_TO_BILL_ENABLED | Link Payments to Invoices | 0 |
| SETTING_PAYMENT_TERM_ENABLED | Due Dates and Payment Terms | 0 |
| SETTING_DISCOUNT_IN_MONEY_TXN | Discount during payments | 0 |
| SETTING_SHOW_PROFIT_WHILE_MAKING_SALE_ENABLED | Show profit on sale | 0 |
| SETTING_IS_TXN_TERMS_AND_CONDITIONS_ENABLED / TERMS_AND_CONDITIONS | T&C; text "Thanks for doing business with us!" | 1 / A-text |
| SETTING_<TYPE>_TERMS_AND_CONDITIONS + PRINT_<TYPE>_TERM… (Sale Invoice, POS, SO, DC, Estimate, Proforma, PO, Purchase Bill) | per-type T&C | UNK |
| SETTING_PARTY_SHIPPING_ADDRESS_ENABLED / PRINT_PARTY_SHIPPING_ADDRESS | shipping address | 0 / 1 |
| SETTING_SHOW_RECEIVED / BALANCE_AMOUNT_OF_TRANSACTION, SHOW_CURRENT_BALANCE_OF_PARTY | print totals | 1 / 1 / 0 |
| SETTING_PREVENT_NEGATIVE_STOCK_SALE | Stop Sale on Negative Stock | A0/B'' |
| SETTING_SHOW_LOW_STOCK_DIALOG / STOCK_ENABLED | low-stock dialog / stock maintenance | 1 / 1 |
| SETTING_BLOCK_INSTANT_ITEM / PARTY_CREATION | block new items/parties from the form | A0 |
| SETTING_MULTIFIRM_ENABLED / DEFAULT_FIRM_ID | multi-firm | 0 / 1 |
| SETTING_AUDIT_TRAILS | audit trail | 1 |
| SETTING_GST_ENABLED / HSN_SAC_ENABLED / ENABLE_PLACE_OF_SUPPLY | GST | 1 if India (INF med) else 0 |
| SETTING_ENABLE_REVERSE_CHARGE / ADDITIONAL_CESS_ON_ITEM | — | 0 / 0 |
| SETTING_IS_COMPOSITE_SCHEME_ENABLED / COMPOSITE_USER_TYPE | composite scheme | 0 / computed |
| SETTING_TAX_COLLECTED_AT_SOURCE_ENABLED / TDS_ENABLED | TCS / TDS | 0 / 0 |
| SETTING_MRP_TAX_ENABLED | tax based on MRP | UNK |
| SETTING_PRINT_BILL_OF_SUPPLY_FOR_NON_TAX_TXN | bill of supply | 0 |
| SETTING_TXN_WISE_<TYPE>_TAX_ID | last txn-level tax per type | 0 |
| SETTING_ESTIMATE / PROFORMA / ORDER_FORM / DELIVERY_CHALLAN_ENABLED | doc types on | 1 / A1 / 1 / 1 |
| SETTING_DELIVERY_CHALLAN_RETURN_ENABLED | goods return on DC | 1 |
| SETTING_OTHER_INCOME / FIXED_ASSET_ENABLED | — | 0 / 0 |
| SETTING_AUTO_NUMBERING_PURCHASE_RETURN / PAYMENT_OUT | auto-numbering | 1 / 1 |
| SETTING_CUSTOM_NAME_FOR_<TYPE> | rename types (Invoice, Bill, Credit Note, Debit Note, Payment Receipt, Payment Out, Sale Order, Purchase Order, Estimate, Proforma Invoice, Delivery Challan, Expense, Other Income, Tax Invoice) | A = those names |
| SETTING_AMOUNT / QUANTITY_DECIMAL | decimals | 2 / 2 |
| SETTING_BOOKS_BEGINNING_DATE, CLOSEBOOK_* | books start / close book | computed / UNK |
| SETTING_TXN_MESSAGE_ENABLED_<TYPE> (15 types) | auto message per type | UNK |

### Numbering
| Rule | Tag |
|---|---|
| `kb_prefix` (firm, txn_type, value, is_default), UNIQUE(firm, type, value); "Prefix already exists"; a prefix in use cannot be deleted | OBS KMP, SET |
| Types with prefixes: Sale, Credit Note, SO, PO, Estimate, Proforma, DC, Payment-In, Sale FA | OBS SET |
| Next no. = max(numeric ref) + 1 per type set, firm and prefix; Sale and Cancelled Sale share the series | OBS SPC, DAL |
| Allowed chars `a-zA-Z0-9/-`; field editable | OBS CONST, SPC |
| Sale side: duplicate → hard error per type. Purchase/Expense: duplicate for the same party → confirm | OBS BIZ, KMP |
| Reset: close-book "Start Closing Prefix Flow" resets prefixes for the new FY; FY-based prefix suggestion | OBS closebook |
| Default prefix strings (e.g. "SO") | UNK (SET `prefixDefaultVal`) |
| `TXNREFNO_MAXVALUE` purpose | UNK |

### Tax engine
| Rule | Tag |
|---|---|
| Rate types: SGST 1, CGST 2, IGST 3, Other 4, Cess 5, Exempted 6, State cess 7, TCS 8, TDS 9 | OBS CONST |
| Intra vs inter: sale side compares firm state with place of supply; purchase side compares party state. Equal or empty → CGST+SGST, else IGST. "No state selected. Party will be treated as intra-state" | OBS caches, BIZ |
| Item tax and txn tax together → "no tax on tax" confirm | OBS SET |
| Composite: manufacturer/trader 1%, restaurant 5%, service 6%; tax on composite txns blocked | OBS constants-CompositeScheme, SET |
| TCS/TDS per txn (`txn_tcs_*`, `txn_tds_*`); a rate in use cannot be edited | OBS KMP |
| Reverse charge (`txn_reverse_charge`), ITC flags | OBS KMP |
| Export/SEZ only as e-invoice supply types (B2B, SEZWP, SEZWOP, EXPWP, EXPWOP, DEXP) | OBS CONST; txn-level export flag UNK |
| VAT (Gulf/UAE): no tax for non-VAT businesses; e-invoicing only when VAT-registered | OBS UAE, SPC |

### Multi-firm, links, locks
| Rule | Tag |
|---|---|
| "You can not change firm when transaction is linked" | OBS SPC |
| Cash Sale and linked txns are mutually exclusive (both directions) | OBS KMP |
| Back-dating before the books beginning date → confirm only | OBS FIRM |
| Close book: "Company is locked due to closebook" while it runs; cannot close earlier than the previous close | OBS KMP |
| Hard lock date blocking edits | UNK |
| "Stop Sale on Negative Stock" blocks sales | OBS SET |

### Roles (URP)
| Item | Tag |
|---|---|
| Roles: primary/secondary admin, biller, salesman, biller+salesman, field salesman, stock keeper, CA accountant (view/edit), custom | OBS KMP, EINV |
| Actions view/add/modify/delete/share; values NotAllowed 0, Allowed 1, Restricted 2 ("…created by themselves only") | OBS EINV |
| Txn resources: SALE 1, PAYMENT_IN 2, CREDIT_NOTE 3, SALE_ORDER 4, ESTIMATE 5, DC 6, PURCHASE 7, PAYMENT_OUT 8, DEBIT_NOTE 9, PO 10, EXPENSES 11, OTHER_INCOME 12, CANCELLED_SALE 289, JWO challan 314, JWO 315, MOBILE_POS 334 | OBS EINV |
| Default biller+salesman on sale-side docs: view restricted, add yes, edit/delete no, share restricted; no purchase access. Stock keeper: purchase side only. CA view-only: view everything | OBS EINV |

---

## 7. Return, cancel, delete

| Rule | Tag |
|---|---|
| A return is created from the Sale/Purchase row ("Convert To Return"). Header: Return No. plus the original Invoice No./Date (`txn_return_ref_number`, `txn_return_date`) | OBS CONV, SPC |
| Link to the original is the copied ref no and date only | INF med (alt: link in the save path) |
| Return qty capped at original invoice qty | UNK. The only qty cap found is in the DC return-goods dialog. |
| Refund: Credit Note → "Make Payment" (cash out); Debit Note → "Receive Payment" | OBS UTIL, DAL |
| Credit Note lowers receivable, Debit Note raises it; stock +/− as in §2 | OBS DAL |
| Loyalty: a return gives points back (`loyalty_points_returned`); a cancel marks loyalty as CANCEL | OBS names |
| **Cancel is Sale-only.** Steps: permission check → reverse stock → delete cheque → reverse party balance → delete bill-to-bill links → type becomes 65 → loyalty cancel → sync log → audit trail. Confirm text: "…This action cannot be undone." | OBS BIZ |
| Cancel is blocked while an e-invoice or e-way bill exists ("Please cancel e-Invoice first." / "…e-way bill first.") | OBS BIZ, KMP |
| E-invoice coupling: "E-invoice cancelled successfully. Do you want to cancel invoice on Vyapar app as well?" (same prompt for EWB) | OBS SPC |
| Delete vs cancel prompt: delete removes all records; cancel "will preserve the cancelled copy and serial number" | OBS EDC |
| PoS/EDC-paid invoice: cannot be deleted, only cancelled | OBS |
| Deleted txns go to a recycle bin (audit + lines + JSON) and can be restored. Restore fails if the invoice number is taken or taxes have changed. Permanent delete is also offered. | OBS BIZ, KMP |
| Delete blocked by: closed cheque, e-invoice, opening loan / processing fee; passcode if enabled | OBS |
| Audit trail: edit history ("View History", Created/Edited), groups for 11 posting types; Estimate/DC/Proforma not mapped | OBS CONST; "no history for those" INF high |
| Cancelling a sale linked to a partial SO re-evaluates the SO | OBS UTIL; resulting status UNK |

---

## 8. E-invoice, e-way bill, print, share

| Topic | Finding | Tag |
|---|---|---|
| India e-invoice types | Sale, Credit Note, Sale FA ("e-Invoice generation is only supoprted for Sale, Sale FA & Sale Return Txns currently") | OBS SPC |
| EWB generate types | Sale, Sale FA, Delivery Challan; EWB number entered by hand also on Purchase / Purchase FA | OBS UTIL, SPC |
| EWB doc type | Delivery Challan / Bill of Supply (composition party) / Tax Invoice | OBS UTIL |
| Preconditions | firm GSTIN; GSP login; party; place of supply; invoice no. incl. prefix ≤ 16 chars with valid chars; for EWB: ≥ 1 goods item, non-zero tax, taxable value > 0, HSN ≥ 4 digits, date not in the future | OBS SPC, BIZ, CONST |
| Field rules | GSTIN 15 chars; names/addresses 3–100; pincode 6; phone 10–12 | OBS CONST |
| EWB transport | Road/Rail/Air/Ship, transporter ID/name, doc no./date, vehicle no./type, distance | OBS CONST |
| Statuses | e-invoice generated / cancelled / not_generated; EWB generated / entered / none; list column "GST Status" | OBS GSTST |
| UAE | PENDING, IN_PROGRESS, SUCCESS, FAILED, REJECTED; EmaraTax OTP onboarding; time window (value UNK) | OBS UAE |
| Cancel | EWB cancellable within 24 h; e-invoice cancel confirm + `cancelled_einvoice_date`; then optional Vyapar cancel | OBS UTIL, SPC |
| India pending/failed states | — | UNK |
| Print themes | 17 regular (Theme 0–4, GST Theme 1–6, Double Divine, French Elite, Arabic, Tally, Landscape 1–2…) + 6 thermal | OBS CONST |
| Paper | A4/A5, portrait/landscape; thermal 2/3/4-inch/custom; ESC/POS | OBS CONST |
| Print fields | ~40 SETTING_PRINT_* toggles (company, GSTIN, HSN, batch, serial, MRP, tax, bank details, copies, received/delivered by…) | OBS KMP |
| T&C, signature, UPI QR, amount in words (Indian/US), Arabic labels | OBS KMP, CONST; full language list UNK |
| Share channels | PDF (open/save/email), print, WhatsApp (Vyapar or personal), SMS (+ copy to self), email, payment link (Sale only) | OBS |
| Message templates | `kb_txn_message_config` (type, field id: Date, No., Description, Amount, Paid, Balance, Total Balance, Item Details, Payment mode, Header, Footer, Due Date, Transport); default headers per type (e.g. Payment-In "Thanks for making a payment to us!!", DC "Delivery has been initiated!!"); WhatsApp variables Firm_Name, Invoice_No., Invoice_Amount, Party_Balance, Transaction_Type… | OBS DAL, CONST |

---

## 9. Reports fed by each type

| Report | Types | Columns / exports | Tag |
|---|---|---|---|
| Sale | Sale, Credit Note (UI adds Sale FA, Cancelled, JWO) | Date, Order No., Invoice No., Party, GSTIN, Txn Type, Payment Type, Total, Loyalty, Received, Balance, Due Date, Status, Payment/GST status; filters: dates, firm, user, type, payment status, GST status; Excel/PDF | OBS DAL, SaleReportHTML, SalePurchaseReportContainer |
| Purchase | Purchase, Debit Note (+ Purchase FA) | same | OBS |
| Day book | Sale, Purchase, returns, Pay-In/Out, Expense, Other Income, SO, PO, DC, FA, Cancelled, JWO, P2P, bank/cash adjustments | Name, Ref No., Type, Total, Money In/Out | OBS DAL |
| Order txn / order item | SO, PO; open / partial open | Order no, Party, PO no/date, Due, Total, Advance, Balance, Status / Item, Qty, Free Qty, Amount | OBS controllers |
| Party / item-wise, item category | Sale, SR, Purchase, PR (+ FA, JWO for party) | — | OBS DAL |
| Item-wise P&L | Sale, SR, Purchase, PR | — | OBS |
| Bill-wise P&L | per sale invoice | Invoice, Party, Sale Amount, Profit/Loss | OBS; query UNK |
| P&L | sale/purchase/returns/FA, payments, expense, other income, JWO, loan charges + stock value | — | OBS |
| Discount | txn-level (sale, purchase, expense, returns, payments, FA); item-wise discount (Sale) | Party, Sale Discount, Purchase Discount | OBS |
| Tax / tax rate | Sale, Sale FA, SR, Purchase, Purchase FA, PR, Expense, JWO | — | OBS |
| GSTR-1 | Sale, Sale FA, SR (Cancelled handled) — b2b, b2cl, b2cs, cdnr, cdnur, exp, at, nil, hsn, docs; Excel + JSON; "Remove e-invoice txn" option | OBS DAL, GSTR1 |
| GSTR-2 / 3B / 4 / 9 | purchase side ± sale side | Excel | OBS DAL |
| Cash flow, custom report | include SO/PO; estimate, proforma, DC, P2P | — | OBS |

---

## 10. Data hints, import, online orders

| Group | Names (no schema guessed) | Tag |
|---|---|---|
| Tables | kb_transactions, kb_lineitems, kb_linked_transactions, kb_txn_links, kb_closed_link_txn_table, transaction_attributes, txn_payment_mapping, kb_prefix, kb_payment_terms, kb_tax_code, kb_tcs_tax_rates, tds_tax_rates, tnc_txn_type_mapping, kb_txn_message_config, transaction_attachments, audit_trails, loyalty_txn, store_transactions | OBS KMP, DAL |
| Txn header cols | TYPE, SUB_TYPE, DATE, TIME, NAME_ID, FIRM_ID, STORE_ID, REF_NUMBER_CHAR, PREFIX_ID, DISPLAY_NAME, BILLING/SHIPPING_ADDRESS, PLACE_OF_SUPPLY, REVERSE_CHARGE, PO_DATE/REF, RETURN_DATE/REF, DUE_DATE, PAYMENT_TERM_ID, STATUS, PAYMENT_STATUS, CURRENCY_ID, EXCHANGE_RATE, CUSTOM_FIELDS | OBS |
| Money/tax cols | CASH_AMOUNT, BALANCE_AMOUNT, DISCOUNT_*, TAX_*, ITC, ROUND_OFF, TCS/TDS, LOYALTY_AMOUNT, AC1–3 (name, amount, tax, SAC, ITC) | OBS |
| E-docs | IRN_NUMBER, EINVOICE_QR, EWAY_BILL_NUMBER/_GENERATED_DATE/_API_GENERATED, CANCELLED_EINVOICE_DATE, einvoice_status/metadata | OBS |
| Line item cols | QUANTITY, FREE_QUANTITY, UNIT_ID, UNIT_MAPPING_ID, UNITPRICE, DISCOUNT_*, TAX_*, ADDITIONAL_CESS, MRP, BATCH, SERIAL, EXPIRY/MFG, COUNT, SIZE, DESCRIPTION, PO_REF_NUMBER, ICF_VALUES | OBS |
| Payment mapping | TXN_ID, PAYMENT_ID, AMOUNT, CHEQUE_ID, PAYMENT_REFERENCE, EDC_* | OBS |
| Payment gateway | pg_vendor_type, pg_txn_id, pg_txn_utr, pg_txn_vyp_uti; KYC errors (PAN, IFSC, GSTIN…) | OBS KMP; vendor values UNK |
| Bulk import sale/purchase | Not parsed in the app. The file is uploaded to Vyapar cloud for assisted migration (xlsx/csv/xls, ≤ 50 MB, single file, login + internet) | OBS BulkImport_tsx; columns UNK (server-side) |
| Online orders → sale | "ONLINE ORDERS" list, convert to SO/Sale, `txn_online_order_id`, "Mark online order as delivered" | OBS ORD, DAL; order statuses UNK |
| Audit trail | 16 groups (G1 = sale/purchase/returns/orders/FA/expense/other income/cancelled …); field keys PO_DATE, PARTY, LINEITEMS, PAYMENT_TYPES, PLACE_OF_SUPPLY, TXN_REF, TXN_RETURN_REF, REPEAT_INVOICE_TEMPLATE … | OBS CONST |

---

## 11. Unknowns — what to read next

| # | Unknown | Read next |
|---|---|---|
| 1 | Default prefix strings per type | SET `prefixDefaultVal`, KMP prefix defaults |
| 2 | Return qty cap vs original; return ↔ invoice link | SPC save path for SALE_RETURN, `createLinkedTransaction` |
| 3 | Deleting a converted sale reopens its source? | BIZ delete path, `deleteLinkedTransactions` |
| 4 | Party-mandatory per type (non-sale) | SPC/KMP form validators |
| 5 | Effects of types 8/9, 31/32, 67–69 | close-book code, loyalty DAL |
| 6 | SO/PO advance cash condition flag | DAL `getCashInHandAmount` caller |
| 7 | Round-off type/upto enum meanings | SET round-off dropdown |
| 8 | A/B default variant meaning | KMP enum near the default switch |
| 9 | Hard lock date | getters of CLOSEBOOK_PERFORM_DATE |
| 10 | Hold/draft bill, max form tabs | SPC tab state, POS tab persistence |
| 11 | Additional-charge default names, TCS/TDS row labels, loyalty UI text | KMP defaults for SETTING_AC*_VALUE; SPC footer |
| 12 | Full save-time validation list | bizLogic-* validators |
| 13 | India e-invoice API pending/failed states, IRN cancel window | POSBannerEDC einvoice modal, BIZ einvoice-eway |
| 14 | UAE generation time window | UAE marmin capability code |
| 15 | Print language list; theme id ↔ name | CONST theme tables |
| 16 | Payment-gateway vendors; online-order statuses | KMP PG enum; orders-UIComponent_jsx_Orders |
| 17 | Bulk import template columns | server-side; not in app |
| 18 | Txn-level export/SEZ flag outside e-invoice | KMP COL_TXN_* again |

## Unresolved questions
- Run app (UI walkthrough) to confirm INF rows?
- Mine `UIComponent/Index1.js` AI-query metadata (has state enums) further?
- Keep the 8.06 MiB utilities-bundle exception?
