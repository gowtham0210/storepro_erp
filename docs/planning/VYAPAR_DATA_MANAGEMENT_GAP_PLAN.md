# Data management delivery plan

17 December 2026 · [Vyapar research](../vyapar-data-management.md) · [StorePro gaps](../vyapar-data-management-gap.md)

## P0 · Make recovery decisions clear

Use the existing validation result in `BackupSettings.tsx`. Show database health and checksum comparison separately. Display the current store, incoming store, backup date when available, schema upgrade requirement and the effect of replacing the current database. Tell the operator to keep the database and metadata together after backup.

| Scenario | Acceptance criterion |
|---|---|
| Matching metadata | Show the successful comparison and retain the normal confirmation step. |
| Missing metadata | Say that the original checksum is unavailable. Allow recovery after the existing database checks pass and the operator confirms. |
| Mismatch, corrupt database or unsupported newer schema | Block replacement, explain the reason and leave the active store unchanged. |
| Older supported backup | Show the upgrade notice. Verify migration on a staged copy and preserve the original source. |
| Failed safety copy | Stop before replacement and show how to retry. |

Promote the temporary three-file comparison into permanent service and renderer tests. Run a recovery drill with a populated disposable store. Compare invoice counts, stock quantities, outstanding balances and audit records before and after restore. Account for the new restore audit event.

## P1 · Import spreadsheets through the existing preview

1. Start with an XLSX product template. Read item codes and barcodes as text so leading zeroes survive. Show the worksheet and original row number for every error.
2. Map rows into the CSV importer's existing validation and commit path. Reject ambiguous headers, report duplicate identifiers and flag conflicting pack-level values. Keep preview read-only and enforce import permissions again at commit.
3. Handle batch rows only after defining the item key, lot key, expiry rules and source of opening stock. If a sheet lists ten units and two lots of four and six, the resulting stock must be ten. Flag any mismatch before commit.
4. Test invalid rows, cancelled previews, permission changes and audit failures. Each must leave the catalogue unchanged. Compare a valid workbook with equivalent CSV input in separate empty stores.

## P1 · Rehearse migration before writing history

Choose a source company and cutover date. Begin with supported product and customer files. Produce a reconciliation sheet with source totals, proposed totals, differences and excluded rows. Track customer receivables separately from sales totals.

For a customer owing ₹1,000, importing ₹1,000 as an opening balance and the same unpaid invoice as history would create ₹2,000 of debt. Require a single source for that balance. Demonstrate that a repeated preview and a repeated batch cannot introduce duplicate debt or stock. Take and verify a safety backup before the first write.

## P2 · Evaluate two independent integrations

- **Tally exchange** — Agree on a target version and obtain representative, authorized fixtures. Map ledgers, voucher identities, dates, tax, returns and rounding. Start with a filtered export. Stop on an empty result. Reconcile voucher counts, debit and credit totals and outstanding balances in a disposable destination before enabling history import.
- **Off-device recovery** — Define encryption and key recovery before uploading store data. Track local completion, remote transfer and download verification separately. Test interruption, duplicate requests, expired authorization and a restore onto a fresh installation. Retain the last recoverable copy through failed transfers.

Keep both integrations optional. A successful local restore drill is the first release milestone.
