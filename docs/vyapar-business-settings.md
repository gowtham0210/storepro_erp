# Vyapar Business Settings

17 December 2026 · Windows desktop · [StorePro comparison](vyapar-business-settings-gap.md) · [Delivery plan](planning/VYAPAR_BUSINESS_SETTINGS_GAP_PLAN.md)

**The most useful finding is how settings interact.** Turning on payment terms also enables bill-by-bill tracking. Blocking sales with insufficient stock can trigger a warning about repeat invoices. A prefix already used on a transaction cannot be removed through the observed control.

## Settings map

| Area | Observed controls | Evidence level |
|---|---|---|
| Firms | Add or edit a firm, firm name, GSTIN, default firm, logo, signature and bank details for invoices | UI and feature-access check. A device-specific default is offered. |
| Transaction entry | Automatic numbering, transaction time, reference, default cash sale, quick entry, purchase order details, payment terms and document names | Keys and labels, plus the linked payment setting below |
| Numbering | Prefix selection by firm and transaction type, default selection and used-prefix protection | Save and delete checks traced |
| Tax | Country-specific setup, GST, HSN/SAC, place of supply, inclusive pricing, item tax, reverse charge, TDS, TCS and e-invoice options | Setup methods and settings keys. No filing or tax calculation tested. |
| Stock and items | Negative stock, low-stock warning, units, MRP, batch, expiry, manufacturing date, serial tracking and wholesale prices | Keys, descriptions and conditional callbacks |
| Custom fields | Item settings, additional transaction fields, report filters and invoice column controls | Components and settings keys |
| Control of access | User roles, transaction edit or delete passcode, audit trail, feature restrictions | UI evidence. Exact role grants and enforcement remain unverified. |
| Currency | Base currency, symbol, manual exchange rates, live-rate switch and rate history | Settings UI and validation messages. Actual conversion and posting remain open. |
| Operations | Backup, sync, message templates, reminders and receipt hardware options | Settings inventory only. Separate workflow studies are needed. |

The settings screen includes search text, help descriptions and section identifiers. A search result can explain a preference and lead to the relevant section. Some controls also depend on country or feature access. A key in the bundle does not establish availability to every shop.

## Effects traced in the settings code

| User action | Observed result | What remains to verify |
|---|---|---|
| Turn payment terms on | The transaction settings callback requests a save of bill-by-bill tracking as enabled. | Check the reverse direction and whether either change survives a failed save. |
| Enable the block on sales below zero stock | If repeat invoices are enabled and a warning predicate passes, the handler opens a warning dialog. Otherwise it toggles directly. | Check how a scheduled invoice behaves when stock is short. |
| Turn the main MRP option off | The checkbox callback sets the dependent MRP tax option to false in component state. | Reload and confirm persistence and the effect on existing items. |
| Disable accounting | A guard checks for journal entries or system-defined accounts. When triggered it restores the enabled state and shows an error. | Confirm exactly which account types block the change in a new company. |
| Add a transaction prefix | Duplicate lookup receives the proposed value, transaction type and selected firm ID. Creation records firm, type and default status. | Confirm normalization, cross-firm reuse and counter behavior. |
| Delete a prefix | The eligibility check returns false if a transaction already uses the prefix. | Check whether archival or retirement is available elsewhere. |

### Firm identity and numbering

The screen distinguishes a firm from a device preference. It offers a choice to make a firm the default only on the current device. The add-firm action references a feature-access identifier. This does not establish that every edition supports multiple firms or that each firm uses a separate database.

The settings bundle has individual prefix accessors for invoices, tax invoices, estimates, delivery challans and payment-in. It also exposes automatic numbering. A prefix and a running counter are different pieces of configuration. The exact reset calendar, handling of concurrent saves and reservation of numbers after cancellation were not established.

### Custom fields and printing

Item custom fields have a configuration dialog, a report filter and a separate print setting. The [printing study](vyapar-invoice-printing.md) traced per-field print visibility and width. Transaction settings also describe adding fields to sales and purchases. Test whether those definitions are shared across transaction types and whether renaming a field changes a historical document.

### Tax and currency

The tax setup bundle has separate India, Gulf and Nepal methods. Settings include a company tax switch and controls for individual billing features. These observations describe available software paths. They do not establish a jurisdiction's requirements.

Multi-currency components distinguish adding a currency, entering or fetching a rate and updating its symbol. Separate error messages cover partial saves. Check the resulting state after a failed rate fetch and whether historical documents retain the rate used at posting.

## Reproduction and limits

The installed `Vyaparapp/resources/app.asar` SHA-256 was rechecked as `ef7a8ede0c9ac1646301f2df7dde1f8ff1abf87026b27cc38a21dfac410f4266`. REA MCP 6.8.0 analyzed two overlapping sets of six bundles, seven unique files. Both runs capped semantic nodes at 3,000 and unknowns at 300.

- Settings run `ev_5d47cd24f87986c84d2dfbe1b97e5544578aee8f62bfc6e2aa023bc3a2a292b1`
- Tax setup run `ev_935c4dc83782e371e3aa467e061615e9ea3888ea2dfdaab8b372fad96cdc29b0`

A separate local static pass resolved escaped strings and rotated string tables. The following archive filename fragments and identifiers locate the evidence.

| Filename fragment | Anchors |
|---|---|
| `Settings_Settings_jsx` | `moreTransactionSettingsCallback`, `handlePreventNegativeStockSaleToggle`, `toggleMrpCheckbox`, `isAnyJournalEntryCreated`, `isPrefixExist`, `isPrefixUsedInTxn` |
| `CompanySetup_TaxSetup` | `setupIndiaTax`, `setupGulfTax`, `setupNepaliTax` |
| `Settings_multi-currency_index` and `Settings_multi-currency_utils` | Exchange-rate history, manual entry and live-rate controls |
| `Cache_CustomFieldsCache`, `itemCustomFields_icfReportsFilter`, `Settings_ItemTableCustomization` | Field definitions, report selection and printed columns |

Temporary source copies were removed. No Vyapar application code ran, business data was read or settings were changed. The behavioral findings describe code paths. Access restrictions, cross-device propagation and persistence require live checks in a disposable company.
