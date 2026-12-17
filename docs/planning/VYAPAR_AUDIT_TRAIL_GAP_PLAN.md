# Audit Trail & Transaction Security delivery plan

[Research](../vyapar-audit-trail.md) · [Gap analysis](../vyapar-audit-trail-gap.md) · [Progress](../VYAPAR_RESEARCH_PROGRESS.md)

1. Inventory fields already recorded for a price change, edited expense, cancelled order and approved void. Mark fields as recorded, deliberately excluded or unavailable for historical entries.
2. Link the document to its filtered timeline. Show actor, approver, reason and saved differences. Label missing historical values as unavailable. Never infer them from today's record.
3. Restrict read access in the service and keep sensitive inputs out of details. Require a separate approver where the existing policy calls for one.

**Acceptance** — Edit a quantity from 2 to 3 and then to 5. Confirm the first comparison still reads 2 to 3. Force a failed edit and confirm no committed change appears. A cashier without audit permission must be unable to view the history even through a document shortcut.
