# Subscription, Licensing & App Updates

[Progress and evidence](VYAPAR_RESEARCH_PROGRESS.md) · [StorePro comparison](vyapar-licensing-updates-gap.md) · [Delivery plan](planning/VYAPAR_LICENSING_UPDATES_GAP_PLAN.md)

**A commercial plan, an expired entitlement and an application update appear in separate client flows.**

- `PlansAndPricingPage2` creates a pricing webview with a source and redirect target. The wrapper does not establish current prices or which plans are available to a particular shop.
- A dashboard widget reads licence status and selects different views for expired trial and expired licence. These are widget-level decisions. Access to existing invoices after expiry remains unverified.
- In the title-bar code bundled alongside `AuditTrailsDisplayPopupUtility`, the update action sends a check request on the connected path and displays a connectivity message otherwise. In `Index1.js` the shared sync update-required callback surfaces an old-database error.

Manual checking and sync incompatibility are observable. The installed bundle alone cannot establish release cadence, installer verification, subscription renewal rules or rollback guarantees.
