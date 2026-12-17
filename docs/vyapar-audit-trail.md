# Audit Trail & Transaction Security

[Progress and evidence](VYAPAR_RESEARCH_PROGRESS.md) · [StorePro comparison](vyapar-audit-trail-gap.md) · [Delivery plan](planning/VYAPAR_AUDIT_TRAIL_GAP_PLAN.md)

**The transaction history viewer compares versions.** In `AuditTrailsDisplayPopupUtility`, the popup takes a transaction type and ID and derives a separate audit lookup ID. A branch handles party-to-party transfers. Opening the viewer also records an edit-log viewing event with the transaction type.

In `components_AuditTrails_AuditTrails`, the comparison reads two change logs and passes an omission set selected by transaction group to `compareAuditTrailsTxnObject`. A field absent from the visible difference may have been excluded from display. This does not establish whether the underlying record retains that field.

The [settings study](vyapar-business-settings.md) found edit and delete passcode controls. The static review did not establish their coverage, retention periods or whether viewed events are part of the permanent audit history.
