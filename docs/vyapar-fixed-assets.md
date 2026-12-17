# Fixed Assets & Depreciation

[Progress and evidence](VYAPAR_RESEARCH_PROGRESS.md) · [StorePro comparison](vyapar-fixed-assets-gap.md) · [Delivery plan](planning/VYAPAR_FIXED_ASSETS_GAP_PLAN.md)

**Quantity and value are separate in the asset register.** The `fixedAsset_FixedAsset` view includes in-hand quantity, current value and an asset transaction grid. Transaction references include opening, fixed-asset purchase and fixed-asset sale. The depreciation command opens an adjustment form with a new transaction ID still unset.

The display logic uses an adjustment's sign to choose appreciation or depreciation wording. The deletion dialog references a failure for assets with transactions. This supports a history-aware UI. It does not prove how deletion is enforced in storage.

**Scope** — The inspected path supports operator-entered value changes. No automatic depreciation calendar, useful-life calculation, disposal gain formula or tax policy was verified.
