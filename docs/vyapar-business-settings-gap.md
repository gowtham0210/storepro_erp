# Business Settings gaps in StorePro 1.3.0

17 December 2026 · [Vyapar evidence](vyapar-business-settings.md) · [Implementation plan](planning/VYAPAR_BUSINESS_SETTINGS_GAP_PLAN.md)

**Protect existing settings before adding more switches.** A service-level test showed that saving an old profile with a new receipt footer also reverted a more recent change to the negative-stock policy. StorePro audited both changes, but the second request carried no indication of which section the operator intended to edit.

## Baseline and checks

Pulled `docs/vyapar` with fast-forward only, fetched GitHub main and verified [c961f14](https://github.com/gowtham0210/storepro_erp/commit/c961f14bb96de25d464b57b4410b1fcb7a3d0ec0) before comparing product code. Source references below use that revision. The documentation branch has older application code.

| Vitest 5.0.5 run | Result | Scope |
|---|---|---|
| Existing suites | 89 passed in 11 files | Store profile, first-run setup, schema, modules, permissions and invoice series |
| Focused follow-up | 37 passed in 4 files | Product custom fields, field schema, sale references and a repeat of the store service suite with one extra reproduction test |

The counts overlap. The follow-up test passed by asserting that the undesired overwrite occurred. It was added only to a temporary copy. Both runs used a fresh archive of main, locked production dependencies with install scripts disabled and workspace development tools. The renderer logged undefined query-data warnings for surrounding controls including invoice series, printers, credit and returns. The automated tests do not establish complete screen behavior. No live shop was modified.

## Reproduced issue — a stale profile can undo an unrelated change

**How to reproduce at service level.** Use the migrated database and administrator fixture from `src/main/store/storeService.test.ts`. Take two independent copies of the same initial profile. Advance the test clock between saves.

| Step | Request | Stored result |
|---|---|---|
| Start | Both copies have `allowNegativeStock = false` | Negative stock blocked |
| First save | Set `allowNegativeStock = true` on copy A | Negative stock allowed |
| Second save | Set only `receiptFooter` to “Thank you” on stale copy B and submit its full contents | Footer saved and negative stock blocked again |
| Read the audit entry | Inspect `changes.allowNegativeStock` | A change from yes to no was logged |

**Why it happens.** The renderer merges one section into its current profile and sends the entire object. The IPC schema accepts that profile. The service compares the submitted object to the latest stored values and writes all differences. There is no expected revision in that request. A normal sequential save refreshes the query cache. The test deliberately supplied an older copy and did not demonstrate two live windows producing it.

**Recommended fix.** Include an expected revision and a section identifier. Check the revision and write the validated changes inside one database transaction. Preserve the user's draft on conflict. A retry after refresh should change only the intended section.

## Coverage and gaps

| Area | Verified StorePro behavior | Gap or decision |
|---|---|---|
| Business profile | Store identity, address, regional fields, time zone, business type and currency. Changes are audited. Currency locks after a sale. | The repository reads and updates business ID 1. Multiple firms and a device-default selector would require broader data separation. |
| Settings discovery | Section forms cover store details, regional settings, taxes, stock, receipts, pricing, printing, returns, credit, backup, messaging and modules. | No settings search found on the reviewed page. Add search terms, links to related sections and the reason a control is unavailable. |
| Transaction preferences | Negative-stock policy, sales pricing, payment terms and customer credit already exist. A credit sale can retain the customer's terms at issue. | Show dependencies and historical effects. No equivalent general transaction settings panel for defaults, extra document fields across types or repeat invoices was identified. |
| Invoice numbers | Standard and additional series, active status, optional April financial-year reset, next-number preview and length checks. | Keep the current invoice series. Vyapar additionally scopes prefix checks by firm and transaction type. Evaluate other document types separately. |
| Tax configuration | Region-aware validation, optional tax registration, inclusive pricing and tax rates. | Show affected price and numbering settings before a profile change. Vyapar also exposes separate HSN, place-of-supply, TDS and TCS controls. A control alone cannot establish tax engine coverage. |
| Product fields | Six active fields, position, case-insensitive duplicate checks, archival, search and retained values. | Preserve these capabilities. Explore field-specific report filtering and print visibility using the existing definitions. |
| Sale fields | Purchase order number and date plus up to four label/value pairs retained on the bill and printed on A4. | Add reusable defaults by document type if needed. Retain the original labels and values on saved documents. |
| Access and feature controls | Separate settings view/edit permissions, role assignment limits, module dependencies, planned-module locks and audited switches. | Explain access and dependency restrictions in the UI. Keep profile, user management and operational actions independently authorized. |
| Currency | One store currency. Its code is protected after the first sale. | Multiple exchange rates would affect persisted transaction amounts and reports. Defer until a concrete multi-currency workflow is confirmed. |

## Rules worth preserving

- **Numbering.** Under the current GST-mode rules, a yearly series such as `SALE26-27-000001` fits the software's 16-character limit. `SALES26-27-000001` is too long. Existing long series have compatibility behavior and a warning. A new design must distinguish a legacy series from a new invalid one.
- **Historical fields.** Archiving a product field hides it from normal product search. Reactivating it restores the saved values. Sale references preserve their original wording. Changing customer terms should leave previous sale terms intact.
- **Permissions.** The default manager can view settings and lacks `settings.edit`. The module service also checks permissions, locks the store's required module and prevents disabling a dependency in use.

## Source map

| Path under `src/` | Evidence |
|---|---|
| `renderer/src/pages/SettingsPage.tsx` lines 148–181 and `renderer/src/setup/setup.test.tsx` near 263 | Section merge, full-profile submission and cache refresh |
| `main/ipc/handlers/store.ts`, `shared/schemas/store.ts` | Update contract, profile fields and regional checks |
| `main/store/storeService.ts` lines 89–137 and `main/store/storeRepository.ts` lines 70–134 | Authorization, audit, currency guard and single-business reads/writes |
| `main/modules/moduleService.ts`, `shared/modules.ts`, `shared/permissions.ts` | Module availability, dependencies and permission model |
| `shared/invoiceSeries.ts` and `main/sales/invoiceSeries.test.ts` | Number formatting, checks, annual reset and legacy handling |
| `main/db/migrations/0032_sale_references.sql`, `0034_payment_terms.sql`, `0037_custom_fields.sql` | Saved bill details, payment terms and product field definitions |
| `main/catalog/customFields.test.ts` and `main/sales/billReferences.test.ts` | Field limits, search, visibility, printed references and due dates |
