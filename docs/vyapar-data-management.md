# Vyapar data management

17 December 2026 · Windows desktop · [StorePro comparison](vyapar-data-management-gap.md) · [Delivery plan](planning/VYAPAR_DATA_MANAGEMENT_GAP_PLAN.md)

**Choose the operation by what needs to move.** A backup carries company data for recovery. Excel import brings in item and batch rows. Tally migration starts from a source company and selected vouchers. Tally export generates output from a filtered transaction list. Each path has different failure and retry conditions.

## Backup and recovery

| Stage | Observed code path |
|---|---|
| Choose a destination | The UI exposes Backup to Computer, Backup to Drive, Auto Backup and Restore Backup. The `BizLogic_AccountInfo` bundle contains local save dialogs, temporary working paths, filenames ending in `.vyb` and a separate `multipleLocalBackup` routine with a multi-company operation log. |
| Start a Drive backup | A Google Drive in-progress flag blocks another invocation. The handler checks connectivity, distinguishes manual and scheduled operations and prepares a named backup under a company working directory. These branches do not establish upload completion. |
| Start automatically | One delayed callback in `UIControllers_AppLayout` requires a visible document and `getAutoBackUpEnabled()` before calling `autoBackup()`. Frequency and behavior with the application closed remain unknown. |
| Locate the active company | `update-backup-txt` compares stored paths with the company registry and clears stale entries. This helper maintains location files. Its writes provide no evidence of a database snapshot. |

### What happens when restore fails?

The in-company `restoreBackup` handler in `Utilities_AgGridComponentRenderer` obtains the company list and invokes `ImportDatabase`. The database processing code in `BizLogic_AccountInfo` distinguishes several outcomes.

1. A failed validation of the extracted file triggers temporary-file cleanup and returns `CORRUPTED`. A preparation failure has its own cleanup and `ERROR` result.
2. Successful preparation yields a company entry and a final database path. A company eligibility check can still return `LIMIT_REACHED` with the entry. The caller parks the pending open and redirects to the company switcher.
3. Opening the prepared company returns `SUCCESS` on the normal path. If opening throws, the handler attempts to remove the registry entry and clean up the prepared file. Cleanup can itself fail. `CANCELLED` is also a declared result.

The company limit can therefore interrupt recovery **after preparation**. A support workflow should distinguish a pending company from a corrupt file before recommending a second import. The analysis did not establish that every restart resumes a pending operation.

## Import, export and migration

| Operation | Evidence | Limit of the finding |
|---|---|---|
| Item workbook | `ExcelImport_ImportItems_index` contains XLS/XLSX labels, a sample download, item and batch header validators, duplicate code and name errors, and separate primary and batch error indicators. | These are identifiers and UI strings. The transaction boundary, duplicate resolution and whether valid rows can proceed independently remain unverified. |
| Tally to Vyapar | `TallyToVyaparContainer` tracks connection state, company list, selected company, date filters, voucher selection and sync progress. It references company creation, file movement and opening the migrated company. | A connection failure, a file movement failure and a company open failure occur at different stages. Mapping completeness and rerun safety require controlled fixtures. |
| Vyapar to Tally | `TallyExportContainer` resolves grid rows by transaction type and ID. An empty list stops generation with a filter prompt. Otherwise the generator receives transactions, start and end dates and selected types. | The generator call does not establish the output schema or prove that a Tally import reconciles. |

## Evidence quality

REA MCP `analyze_javascript_application` targeted the path helper, item workbook, Tally import and Tally export bundles. Separate static inspection of the installed archive covered the backup, restore and layout branches above. No application scripts ran, no live company data was read and no cloud or Tally connection was made.

- Windows `app.asar` SHA-256 `ef7a8ede0c9ac1646301f2df7dde1f8ff1abf87026b27cc38a21dfac410f4266`
- REA parent evidence `ev_e627e2a97ae402afd48456ce39bd99b830e9914611313fbb97ca569b97282a70`
- REA summary `ev_267f3e939189028b70b3ed5bcbdcd00af9ed8ac2088067b619a307c549b0fa2e`

The initial integrity check failed on an unpacked serial-port component. With `record-and-continue`, REA recorded 22 integrity discrepancies, including native serial-port and printer files. Mismatched bytes remain untrusted. The cause is unknown. Findings describe the observed build only. Backup encryption, retention, cloud recovery and end-to-end migration fidelity need independent verification.
