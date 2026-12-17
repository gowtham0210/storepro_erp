# Multi-Godown & Warehouse Management delivery plan

[Research](../vyapar-warehouse.md) · [Gap analysis](../vyapar-warehouse-gap.md) · [Progress](../VYAPAR_RESEARCH_PROGRESS.md)

1. Assign an initial warehouse to existing movements and reservations. Reconcile totals by variant before changing how balances are read.
2. Save both sides of a transfer together under one transfer ID. Require distinct active locations, positive quantities and authority over both. Recheck availability on save.
3. Show opening, incoming, outgoing, reserved and available amounts per warehouse. Link reversals to the original transfer.

**Acceptance checks** — Run the 12/4/5 example in the comparison. Under a strict policy refuse a move of 9. Repeat the successful request and verify totals remain 6 and 11. Interrupt the second write and verify neither side changes. Check that one serial cannot appear in both locations.
