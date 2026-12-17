# Vyapar business communication

17 December 2026 · Windows desktop · [StorePro comparison](vyapar-business-communication-gap.md) · [Delivery plan](planning/VYAPAR_BUSINESS_COMMUNICATION_GAP_PLAN.md)

Vyapar supports two distinct workflows. A clerk can share a transaction with one party. A collections operator can search a party list, select recipients and initiate reminders. Bulk WhatsApp sharing adds a validation stage and separate results for successful and failed attempts.

## From transaction to message

| Decision | Evidence in the installed renderer |
|---|---|
| Which actions appear? | `MessageActionRenderer` references email, WhatsApp, SMS and Vyapar network sharing. It checks country support for SMS/WhatsApp and tests sale type and network eligibility for network sharing. |
| Who can use them? | Role checks populate `hasSmsSendAccess` and `hasTxnMsgEnabled`. The WhatsApp path checks a setting and transaction messaging access before calling `TxnSMSWhatsappUtility.sendMessage`. These checks establish UI behavior only. |
| What can the message contain? | `MessageCache` exposes transaction-specific options, current balance, web invoice, footer, payment link, owner copy and automatic network sharing. A setting alone does not establish the default or the exact text sent. |
| What if a number is missing? | The action renderer references an invalid phone handler. The bulk view includes an add-phone prompt and a connection check with QR login. |

## Selecting reminder recipients

1. `PaymentReminderController` accepts a supplied party list or calls `getPaymentReminderList`. It initializes the current list from that source.
2. Search compares uppercase names with the uppercase query. The controller tracks both the original and filtered lists.
3. `sendSMSToMultipleParty` filters the **current list** by checked state, maps those rows to party IDs and checks for an empty selection. A checked row outside the current search results therefore falls outside this SMS action.
4. The controller also references WhatsApp. The identical selection rule has yet to be verified for that channel. The [party study](vyapar-advanced-party-management.md) covers debtor eligibility, phone checks, reminder date and frequency. These controls do not establish when a background service runs.

## Bulk WhatsApp outcomes

The `WhatsAppBulkShare` bundle filters out null results and computes `validationErrorCount` from the input count minus the valid count. It calls `sendMediaMessage` only when at least one valid message remains. A single valid message travels as one object and multiple messages as an array.

The result handler distinguishes full success, full failure and mixed results. The mixed result displays both counts. A listener handles `WA_DAILY_MESSAGE_LIMIT_REACHED`. Neither a numeric quota nor its reset time was established. The [Print Center limit](vyapar-invoice-printing.md) applies to a different operation.

For example, three selected rows with one invalid number leave two candidates for dispatch. If one attempt then fails, the operator needs to distinguish the invalid contact from the failed attempt. Whether Vyapar combines those counts in every result view remains unverified. A success count alone cannot confirm receipt or reading.

## Evidence and limits

REA MCP analyzed eight extracted JavaScript bundles from the installed Windows `app.asar`. Static inspection of decoded literals and surrounding branches supplied the observations above. The selection also included `SetPartyPaymentReminderController`, `PrintCenterContainer`, `marketing-tools-info` and `OnlineStoreCustomMessageModal`. Marketing and online-store labels alone were insufficient to establish campaign behavior.

- Archive SHA-256 `ef7a8ede0c9ac1646301f2df7dde1f8ff1abf87026b27cc38a21dfac410f4266`
- REA operation `analyze_javascript_application` · evidence `ev_d67f64886d0f6a38ad40f6b748c7bca15cd2aee1523ad202e4b3be3b07557823`

No live account was connected, customer records accessed or messages sent. Provider delivery receipts, billing, persistence of failures and retry behavior remain open questions.
