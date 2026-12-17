# Vyapar research progress

**29 of 29 studies complete** · 10 of 10 in this backlog · 0 remaining

The denominator is the agreed research list. Additional Vyapar features may exist. The [initial scan](vyapar-reverse-engineering.md) was incomplete. The starting point was 19 studies, 15 dedicated gap analyses and 14 plans at [dc27853](https://github.com/gowtham0210/storepro_erp/tree/dc27853/docs). Some topics below deepen earlier work.

A completed row means the static research, comparison and proposed acceptance checks have been documented. It makes no claim that StorePro implements the feature or that every Vyapar behavior was verified live. Priorities are research priorities. Each completed row and its three linked files are committed together.

| # | Priority | Module | Research status | Documents |
|---|---|---|---|---|
| 1 | P0 | Multi-Godown & Warehouse Management | Complete | [Research](vyapar-warehouse.md) · [Gap](vyapar-warehouse-gap.md) · [Plan](planning/VYAPAR_WAREHOUSE_GAP_PLAN.md) |
| 2 | P0 | Purchase & Procurement Management | Complete | [Research](vyapar-procurement.md) · [Gap](vyapar-procurement-gap.md) · [Plan](planning/VYAPAR_PROCUREMENT_GAP_PLAN.md) |
| 3 | P0 | Advanced Pricing & Discount Management | Complete | [Research](vyapar-pricing-discounts.md) · [Gap](vyapar-pricing-discounts-gap.md) · [Plan](planning/VYAPAR_PRICING_DISCOUNTS_GAP_PLAN.md) |
| 4 | P1 | Online Store & E-commerce | Complete | [Research](vyapar-online-store.md) · [Gap](vyapar-online-store-gap.md) · [Plan](planning/VYAPAR_ONLINE_STORE_GAP_PLAN.md) |
| 5 | P1 | Fixed Assets & Depreciation | Complete | [Research](vyapar-fixed-assets.md) · [Gap](vyapar-fixed-assets-gap.md) · [Plan](planning/VYAPAR_FIXED_ASSETS_GAP_PLAN.md) |
| 6 | P1 | Loan & EMI Management | Complete | [Research](vyapar-loans-emi.md) · [Gap](vyapar-loans-emi-gap.md) · [Plan](planning/VYAPAR_LOANS_EMI_GAP_PLAN.md) |
| 7 | P1 | Service Reminders & After-Sales | Complete | [Research](vyapar-service-reminders.md) · [Gap](vyapar-service-reminders-gap.md) · [Plan](planning/VYAPAR_SERVICE_REMINDERS_GAP_PLAN.md) |
| 8 | P1 | Audit Trail & Transaction Security | Complete | [Research](vyapar-audit-trail.md) · [Gap](vyapar-audit-trail-gap.md) · [Plan](planning/VYAPAR_AUDIT_TRAIL_GAP_PLAN.md) |
| 9 | P2 | POS Hardware & EDC Integration | Complete | [Research](vyapar-pos-hardware.md) · [Gap](vyapar-pos-hardware-gap.md) · [Plan](planning/VYAPAR_POS_HARDWARE_GAP_PLAN.md) |
| 10 | P2 | Subscription, Licensing & App Updates | Complete | [Research](vyapar-licensing-updates.md) · [Gap](vyapar-licensing-updates-gap.md) · [Plan](planning/VYAPAR_LICENSING_UPDATES_GAP_PLAN.md) |

## Evidence and verification

Compared with [StorePro main at c961f14](https://github.com/gowtham0210/storepro_erp/tree/c961f14bb96de25d464b57b4410b1fcb7a3d0ec0) after refreshing GitHub. The source references in the comparisons use that revision. No production data, payments, device connections or account changes were used.

The installed Windows archive has SHA-256 `ef7a8ede0c9ac1646301f2df7dde1f8ff1abf87026b27cc38a21dfac410f4266`. REA MCP analyzed selected JavaScript bundles. We inspected decoded strings and branches separately without running Vyapar code. Labels indicate intended UI, while branches support decisions. Neither establishes server behavior or accounting entries.

Both REA runs recorded 22 integrity discrepancies with `record-and-continue`. Mismatched content remains untrusted. The archive digest identifies the observed build. The static results do not certify installed files.

- Rows 1–5 · REA parent evidence `ev_1b68862c5299149c160957d4e50c6b729ce38d773900bb3cf55d51b0396f03bb`
- Rows 6–10 · REA parent evidence `ev_9dc4d728376a6e72ba4173c14bafd72e659f3202e2a85b0e5065cec602798abe`


## StorePro test baseline

Vitest 5.0.5 passed 287 checks in 19 suites using disposable copies of the pinned source. The first run passed 243 checks in 17 suites. Two suites could not load because the temporary checkout omitted `licence-server`. Restoring that source in a fresh checkout let the remaining 44 tests pass. Coverage includes inventory, purchasing, supplier returns, pricing, document conversion, warranty, audit, printing, licensing, rollout and updates. These tests cover existing behavior. The proposed acceptance cases in the plans have not been implemented.

## Earlier research

| Area | Studies |
|---|---|
| Sales and counterparties | [Sales transactions](vyapar-sales-transaction-types.md) · [Customer credit](vyapar-customer-credit.md) · [Supplier dues](vyapar-supplier-dues.md) · [Parties](vyapar-advanced-party-management.md) · [Loyalty](vyapar-loyalty-points.md) |
| Finance | [Accounting](vyapar-accounting.md) · [Banking and payments](vyapar-banking-payments.md) · [Expenses and income](vyapar-expenses-income.md) · [GST](vyapar-gst-compliance.md) · [Reports](vyapar-reports-analytics.md) |
| Operations | [Inventory](vyapar-inventory.md) · [Manufacturing](vyapar-manufacturing.md) · [Field and van sales](vyapar-field-sales-van-sales.md) · [Printing](vyapar-invoice-printing.md) |
| Administration | [Settings](vyapar-business-settings.md) · [Messaging](vyapar-business-communication.md) · [Data management](vyapar-data-management.md) · [User access](vyapar-user-management.md) · [Device sync](vyapar-multi-device-sync.md) |

## Maintenance

Use `git log --oneline -- docs/VYAPAR_RESEARCH_PROGRESS.md` to find each completion commit. Add any newly discovered scope as a separate backlog before changing the denominator above.
