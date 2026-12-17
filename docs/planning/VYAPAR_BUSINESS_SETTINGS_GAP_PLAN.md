# Business Settings delivery plan

17 December 2026 · Proposed work against StorePro 1.3.0 at `c961f14`

[Vyapar settings research](../vyapar-business-settings.md) · [StorePro comparison and reproduction](../vyapar-business-settings-gap.md)

**Release goal** — An authorized operator can find a preference, understand its effect and save it without losing another operator's work. Existing shops should retain their current behavior after upgrade.

## 1. Protect profile updates · P0

Start with the full-profile overwrite reproduced in the comparison. Keep the change narrowly scoped to the store profile. Module and printer settings use their own services.

1. Add the stale-copy scenario to the migrated database tests. Change the expected outcome to preserve the newer stock policy. Exercise the same scenario through IPC.
2. Introduce a monotonically increasing profile revision. Return it with the profile and require the expected revision on edits. Give existing stores an initial revision during migration.
3. Accept only the fields belonging to the submitted section. Read the current row, check the revision, merge the section, validate the entire resulting profile and save inside one transaction. Include invoice-prefix updates and the audit entry in that transaction.
4. Reject stale writes with a conflict response. Show the changed values, preserve the draft and let the operator review and retry. Never silently resubmit an old full profile.
5. Enforce `settings.edit` in the main process. Reject unknown fields and unauthorized changes even if a caller skips the form. A no-op should create no audit entry or revision change.

**Acceptance** — A and B load revision 1. A enables negative stock and saves revision 2. B tries to save a receipt footer against revision 1. B sees the conflict and retains the footer draft. After refresh and confirmation, revision 3 contains both changes. The second successful audit entry includes only the footer. Repeat with simultaneous edits to the same field, a failed validation, a read-only manager and two writes within one millisecond.

## 2. Make settings easy to find · P1

Create a searchable index over the existing settings sections. Each result should expose its title, common search terms, section link and an availability explanation. Read the current value from the owning service. Avoid duplicating settings values in a second registry.

| Search example | Destination | Context to show |
|---|---|---|
| GSTIN, tax included | Store tax settings | Region, registration and a sample inclusive or exclusive price |
| Bill number, prefix, yearly reset | Invoice series | Next number, reset behavior and any length warning |
| Overselling, negative stock | Stock policy | Whether a sale can take stock below zero |
| Payment terms, due date | Customer or supplier terms and credit preferences | Where defaults apply and which saved bills retain their original terms |
| Custom fields, extra details | Catalogue fields or sale references | Explain the difference between a reusable product attribute and a bill-specific value |
| Logo, signature, PDF | Printing and sharing | Link to the [printing plan](VYAPAR_INVOICE_PRINTING_GAP_PLAN.md) for printer-independent PDF export |

**Acceptance** — Keyboard users can search, enter a section and return to the results. A view-only user can read permitted settings without an enabled save action. A disabled module shows its dependency or availability reason. Search results never expose hidden customer data or settings values the role cannot read.

## 3. Preview effects before applying changes · P1

Use the same rules as the owning service for preview and save. Show the current and proposed value and any dependent changes. Avoid automatically enabling a second feature unless both effects are explained and the user confirms them.

- **Invoice series.** Show the next number for the current and following financial years. Test 31 March and 1 April in the store time zone. Preserve used series and distinguish legacy warnings from rejected new prefixes.
- **Tax and region.** Show a sample price and the impact on invoice numbering. Validate the registration and region together. Preserve posted amounts and previously issued documents.
- **Stock and modules.** Show why a required module is locked. Disabling an optional module must preserve data. If scheduled sales are introduced later, define their behavior when stock is insufficient.
- **Credit.** Show a sample due date before changing terms. Verify an existing credit bill retains its original terms and a new one uses the updated value.

**Acceptance** — Cancel leaves the database unchanged. A failed dependent update rolls back the entire change. The audit log shows the effective changes once. Reopen the application to verify persistence.

## 4. Reuse fields and document defaults · P2

Build on existing product fields and bill references. Allow optional saved label presets by document type, with display order and print visibility. Snapshot the actual label and value when posting. Keep numeric calculations independent of free-text values.

**Acceptance** — Create a delivery reference, issue a bill, rename the preset and reprint the old bill. Its original wording remains. The next bill uses the new label. Product field archival and reactivation preserve saved values and the six-field limit. Reject a fifth bill detail under the current contract.

## Separate product decisions

- Multiple firms require isolation of documents, stock, balances, numbering, access, exports and backups. Validate those boundaries before offering a device-default firm selector.
- Multi-currency requires a base currency, saved transaction rates, rounding rules and historical reporting. Preserve the current post-sale currency lock in the meantime.
- Additional role controls should build on existing permissions and audit events. A UI passcode alone cannot authorize an otherwise forbidden operation.

## Rollout and recovery

Back up a representative store and verify restoration before migrating. Compare profile, series, module state, prior invoices and permissions before and after upgrade. Release write protection first, then settings search and previews. If a conflict or migration failure prevents editing, preserve the saved profile and draft, keep read access available and diagnose the rejected write before retrying.
