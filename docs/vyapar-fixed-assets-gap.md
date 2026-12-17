# Fixed Assets & Depreciation gap analysis

[Research](vyapar-fixed-assets.md) · [StorePro baseline](VYAPAR_RESEARCH_PROGRESS.md) · [Plan](planning/VYAPAR_FIXED_ASSETS_GAP_PLAN.md)

The [accounting study](vyapar-accounting.md) and inventory research cover financial reports and stock. In StorePro, `src/main/expenses/expenseService.test.ts` records category, payment method and operator. Inventory adjustments change goods on hand. Neither path supplies the full history of a business-owned machine acquired, revalued and later disposed of.

**Gap** — No dedicated asset register or depreciation workflow surfaced in the reviewed main or renderer source. Start with a separate register and explicit value changes. Decide how to present them in financial reports before automating entries.
