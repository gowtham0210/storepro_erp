# Data management gap analysis

17 December 2026 · [Vyapar evidence](vyapar-data-management.md) · [Implementation plan](planning/VYAPAR_DATA_MANAGEMENT_GAP_PLAN.md)

Compared against [StorePro main at c961f14](https://github.com/gowtham0210/storepro_erp/tree/c961f14bb96de25d464b57b4410b1fcb7a3d0ec0) after pulling the documentation branch and refreshing main. This assessment covers recovery and data exchange. It assumes no compatibility between Vyapar and StorePro backup formats.

## P0 · Explain what restore actually verified

StorePro creates a SQLite snapshot and a companion `.db.meta.json` file containing the saved SHA-256 digest. Copying the database alone loses the reference digest. The restore service still checks database integrity and schema compatibility. The valid-file panel in `src/renderer/src/backup/BackupSettings.tsx` displays **Integrity verified** in both valid cases. Without metadata the checksum field shows a shortened computed hash. An operator cannot tell from that value alone whether it matched the original.

A temporary extension to the manual backup test in `src/main/backup/backupService.test.ts` confirmed the distinction using a disposable store.

| Input to validateBackup | Valid | Checksum verified | Recommended display |
|---|---|---|---|
| Original database and matching metadata | Yes | Yes | Database checks passed. Checksum matches saved metadata. |
| Same database copied alone to a new filename | Yes | No | Database checks passed. Original checksum unavailable. |
| Copy with a metadata digest of 64 zeroes | No | No | Checksum mismatch. Restore blocked. |

Keep recovery possible when the companion file is lost. Explain the missing comparison and tell operators to copy both files. Matching a companion file does not establish who created the backup. This finding concerns the clarity of the restore screen. The service correctly rejected the mismatch.

## Capability comparison

| Area | StorePro today | Gap or decision |
|---|---|---|
| Backup | `src/main/backup/backupService.ts` supports chosen folders, scheduled backups, pruning of old automatic backups and failure reporting. The [recovery guide](backup-and-recovery.md) documents unencrypted SQLite snapshots. | Vyapar exposes a Drive workflow. No dedicated Drive integration was found in the reviewed StorePro source. A local write to a synced folder cannot confirm remote availability. |
| Restore | StorePro validates the selected file, rejects newer schemas, migrates older ones and takes a pre-restore copy. The backup UI separates backup and restore permissions. | Vyapar can open a prepared company through its switcher. StorePro's replacement workflow needs clear source and destination identification. A company switcher is a separate product decision. |
| Products | The [CSV importer](data-import.md) previews mapped columns, validates variants and commits atomically. Tests include rack locations, custom fields and conflicting pack data. | An Excel adapter could reuse these rules. Vyapar's separate batch error display is useful where one item has several lots. Define lot ownership before writing batch quantities. |
| Customers | `src/main/customers/customerImport.test.ts` verifies preview, credit, opening balances, permission checks and rollback on audit failure. | A second import of historical invoices could double count balances. Establish a cutover and reconcile totals by customer before accepting history. |
| Export | `src/main/reports/reportExportAs.test.ts` covers numeric workbook cells, PDF output, cancellation, audit and access control. | A report workbook does not establish Tally voucher compatibility. No dedicated Tally exchange or Vyapar backup reader surfaced in the reviewed main and renderer paths. |

## Verification

All 35 existing tests passed across nine suites in a temporary copy of the pinned source using Vitest 5.0.5. The run included five main-process backup suites, renderer backup settings, product import, customer import and report export. The renderer logged warnings for undefined mocked settings queries. A separate focused rerun passed with the additional missing-file and mismatch assertions above. The temporary assertions were discarded.

These checks exercised StorePro with test fixtures. They did not exercise a cloud provider, Vyapar backup file or Tally installation.
