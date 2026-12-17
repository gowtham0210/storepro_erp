# Pricing, discounts and tax

How StorePro calculates line amounts, discounts, taxes, round-off and the amount payable on a bill,
and who may give discounts or override prices (PRD FR-025, FR-033, FR-034; module M10).

## 1. Tax configuration (M10-01)

Every product belongs to a **tax class** (`tax_classes`): a name, a rate in basis points (`rate_bp`,
where `1800` = 18%) and an optional cess (`cess_rate_bp`).

How tax is charged on a bill (`TaxRegime` in `src/shared/pricing.ts`) comes from the store's country
and whether it is registered for tax (`businesses.tax_registration_number`):

| Regime   | When                                 | Components on each taxed line                                                                                                   |
| -------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `gst`    | India (`IN`), registered (has GSTIN) | `CGST` and `SGST`, each at half `rateBp`, or one `IGST` at the full `rateBp` for a sale delivered to another state; plus `CESS` |
| `single` | Outside India, registered            | `TAX` at `rateBp`, plus `CESS`                                                                                                  |
| `none`   | Not registered (`null` tax number)   | None — products keep their tax class for when needed                                                                            |

- **Inclusive vs exclusive (`businesses.prices_include_tax`).** Retail stores in India normally sell
  at MRP-style prices that already include GST (`true` by default). Stores that quote pre-tax prices
  switch this off in **Settings → Tax**.
- **Managing tax rates.** Administrators add, edit, archive and restore tax classes under **Settings
  → Tax rates**. At least one active tax class must remain so new products always have a rate to
  choose from. In India, `rateBp` must be even so CGST and SGST split into equal basis points.
- **Snapshots.** Changing a tax class's rate or the store's tax settings affects new bills only.
  Completed sales keep `sales.prices_include_tax`, `sales.round_off_minor` and the rows in
  `sale_item_taxes` that were recorded at checkout.

## 2. Line and bill arithmetic (M10-02, M10-03, M10-04)

`calculateBill(input, rules)` in `src/shared/pricing.ts` is a pure function with no I/O, shared by
the renderer (live cart totals) and the main process (checkout recomputation in M11). All money is
integer minor units (paise) and quantities are integer thousandths (`quantityMilli`).

For each line $i$:

1. **Gross amount:** $\text{gross}_i = \text{round}(\text{unitPrice}_i \times \text{quantityMilli}_i / 1000)$,
   rounded half away from zero (`multiplyByQuantity`).
2. **Line discount:** either a fixed amount ($\le \text{gross}_i$) or a basis-point percentage of
   $\text{gross}_i$ (`applyRate`), giving $\text{afterLine}_i = \text{gross}_i - \text{lineDiscount}_i$.
3. **Bill discount allocation (M10-03):** a bill-level discount (amount or percentage of
   $\sum \text{afterLine}_i$) is distributed across lines in proportion to $\text{afterLine}_i$ using
   largest-remainder allocation (`allocate`), so the shares add up to the bill discount to the last
   paisa. On every line, $\text{discount}_i = \text{lineDiscount}_i + \text{billDiscount}_i$ (stored
   in `sale_items.discount_minor`) and $\text{net}_i = \text{gross}_i - \text{discount}_i$.
4. **Tax per line:**
   - **Tax-exclusive:** $\text{taxable}_i = \text{net}_i$. Each component $c$ is
     $\text{applyRate}(\text{taxable}_i, \text{rate}_c)$, and
     $\text{total}_i = \text{taxable}_i + \sum_c \text{tax}_{i,c}$.
   - **Tax-inclusive:** let $R = \sum_c \text{rate}_c$. The base before tax is estimated as
     $\text{net}_i - \text{taxIncludedIn}(\text{net}_i, R)$, each component is taxed on that base so
     equal rates (CGST and SGST) always produce equal paise, and
     $\text{taxable}_i = \text{net}_i - \sum_c \text{tax}_{i,c}$ absorbs any rounding paisa so
     $\text{taxable}_i + \text{tax}_i = \text{net}_i = \text{total}_i$ holds on every line.
5. **Bill totals and rounding (M10-04):**
   - $\text{subtotal} = \sum_i \text{total}_i$.
   - $\text{payable} = \text{roundToStep}(\text{subtotal}, \text{roundingMinor})$, where
     `roundingMinor` is one of `1, 5, 10, 50, 100, 500, 1000` minor units (`1` = no rounding,
     `100` = nearest ₹1.00).
   - $\text{roundOff} = \text{payable} - \text{subtotal}$ (stored on `sales.round_off_minor`).
   - `taxSummary` groups tax amounts and taxable values by `(code, rateBp)` for the receipt's tax
     table.

A property test in `src/main/pricing/pricingService.test.ts` inserts 60 randomized bills calculated
by `calculateBill` into SQLite and verifies that `v_sale_totals` reads back the exact same
`gross_minor`, `discount_minor`, `taxable_minor`, `tax_minor` and `grand_total_minor`.

## 3. Discount limits and price overrides (M10-05)

- **Store discount limit (`businesses.max_discount_bp`).** Defaults to `1000` (10% of the bill's
  gross amount). Administrators configure it under **Settings → Rounding and discounts**.
- **`PricingService.authorizeBill(actor, lines, bill)`** checks:
  1. If any line's `unitPriceMinor` differs from its catalogue price, the actor must have
     `price.override` (or a one-time manager approval for `price.override`).
  2. If the bill has any discount (`discountMinor > 0`), the actor must have `discount.apply`.
  3. If `discountMinor / grossMinor` exceeds `maxDiscountBp` (`discountExceedsLimit`), the actor
     must have `discount.override` (or a one-time manager approval for `discount.override`).

## 4. Provisional GST rules and open items (M10-07)

The following rules are implemented as defaults for Indian grocery/retail stores and marked
**provisional** pending review by a GST practitioner (PRD §15):

1. **Default slabs (`src/shared/tax.ts`).** Setup seeds `GST 0% (exempt)`, `GST 5%`, `GST 18%` and
   `GST 40%` (the GST 2.0 slabs from September 2025), with cess at 0%. Stores can edit or add classes
   (e.g. aerated drinks or tobacco with compensation cess) in **Settings → Tax rates**.
2. **Place of supply and IGST (GST phase C, `docs/planning/GST_PHASE_C_PLAN.md`).** A sale is split
   into `CGST` and `SGST` when the goods are supplied inside the store's state, and carries one `IGST`
   at the full rate when they are delivered to another state. `supplyFor` in `src/shared/gst.ts`
   decides, and the main program decides again at checkout:
   - A buyer with a valid GSTIN in another state gets IGST by default. A buyer with no GSTIN, or in the
     store's state, gets CGST and SGST.
   - The cashier can change it on the bill: "customer collects here" (CGST and SGST), or "delivered to
     another state" (IGST, which needs the buyer's state from the GSTIN or the customer's State field).
   - An inter-state sale keeps the state on the sale (`sales.place_of_supply_code`). An empty code means
     the store's own state. The A4 invoice and credit note print this state, so the state printed always
     agrees with the tax.
   - With tax-inclusive prices the bill total does not change; only the tax lines do. With tax added on
     top, IGST can differ from CGST plus SGST by a paisa a line, because each is rounded on its own.
   - Returns and exchanges follow the sale. A store that does not charge GST has no choice to make.
   - **Not released until a GST practitioner has confirmed the rule** (plan, section 3). As of 2026-12-17 version 1.3.0 includes
     it and no confirmation is recorded. The questions to ask are in `plans/gst-fixes.md`, section 7.
3. **Discounts before tax.** Both line and bill-level discounts reduce the consideration before GST
   is computed (CGST Act s. 15(3)(a): discount shown on the invoice itself).
4. **Cess base.** Compensation cess (`CESS`) is computed on the same taxable value as CGST and SGST,
   never compounded on top of GST.

## Release 1.1 decision: configurable pricing (R11-04)

Decided 2026-10-22 for Release 1.1. Being built in tasks `M10-08` to `M10-17`; the tables are done (`M10-08`, section below).

All four kinds of price rule are in scope:

- **Price lists** (for example Wholesale), assigned to a customer.
- **Quantity prices** ("10 or more at this price").
- **Scheduled prices:** a new selling price that starts on a date.
- **Offers** on a product or category for a period.

**Order of choice** for a line: the customer's price list, then a quantity price, then a date
window, then the catalogue price. The result is **worked out before** the bill is calculated, so
`calculateBill`, tax, rounding and the role discount limits are unchanged. Offers do not stack
unless the store allows it. A sale keeps the price it was made at, and reprints show it.
Changing a price needs `price.manage`; a price below cost shows a warning.

### Price list tables (M10-08, migration `0015`)

- **`price_lists`**: a name (unique, any capitals), `is_standard`, and `archived_at`. A list that is in use is archived, not deleted. One list, **Standard**, is created by the migration and can never be archived or duplicated.
- **`price_list_items`**: one price for one product variant in one list. Optional **smallest quantity** (`min_quantity_milli`, `0` means none) and optional first and last **day** (`valid_from`, `valid_to`, store days, both included). A price that is replaced is archived, not deleted, so the history stays. The same price rule cannot be entered twice for a list.
- **`customers.price_list_id`**: the customer's own list. Empty means Standard only.
- **Standard applies to everyone.** A quantity price or a scheduled price that is not tied to one customer group is put on Standard. A customer with their own list is priced from that list first, then from Standard, then from the catalogue selling price. Goods with no price row keep the catalogue price, so nothing changes until a store adds prices.
- Offers on a product or category (`M10-14`) get their own table in a later migration.

### Which price a line gets (M10-09)

`resolveUnitPrice` in `src/shared/pricing.ts` is a pure function. Billing, the cashier's screen and the tests all call this same one.

1. The **customer's own list**, if they have one.
2. The **Standard list**.
3. The **catalogue selling price**.

Inside one list, only rules that fit this line count: the smallest quantity is reached and the sale day is inside the rule's days (both ends included). Of those, the one with the biggest smallest quantity wins (a quantity price beats a plain price). Then the one that started latest wins (a new scheduled price replaces an older one). If two are still equal, the newest entry wins. The order the rules are given in never changes the answer.

The result is used as the line's unit price in `calculateBill`, so tax, rounding and the discount limits are unchanged.

### The price list screen (M10-10)

**Price lists** in the Stock group of the menu; it needs `price.manage` (administrator and manager). Lists are on the left and the chosen list's prices are on the right, each beside the catalogue price.

- **New list, rename, archive.** Names are unique (capitals ignored). Standard cannot be renamed or archived. A list that customers use cannot be archived until they are given another list.
- **Add price.** Choose a product, then enter the price, an optional **from quantity** and an optional **first and last day**. The same quantity and days for the same product is one price, so adding it twice is refused; change the first one instead.
- **Change or remove.** Changing a price edits it in place and the audit log keeps the old and new text. Removing archives it (shown under "Show removed prices").
- **Set from catalogue price.** One plain price (no quantity, no days) for every active product, or one category, at a percentage under or over the catalogue price, rounded to the step you pick (no rounding, or ₹0.05 up to ₹10.00). A plain price already in the list is changed. Quantity and dated prices are not touched. One audit entry covers the whole change.
- **Import CSV.** Columns `sku`, `price`, `min_quantity`, `from`, `to`. Every row is checked and shown first, and a file with any bad row is refused. A row that matches a price already in the list (same product, quantity and days) changes it.
- Channels `price-lists:*`; audit actions `price_list.*`.

### Pricing a customer's bill (M10-11, migration `0016`)

- **Assigning a list.** **Customers → Price list** (needs `price.manage`) gives a customer one list, or none. Standard cannot be assigned because it already applies to everyone. The change is in the audit log (`customer.price_list_changed`). The customer table shows each customer's list.
- **At the counter.** When a customer is chosen, or the quantity changes, the screen asks the main process for each line's price (`prices:resolve`). The answer uses the same rule as checkout (`PriceResolver`, which calls `resolveUnitPrice`). A note under the price says where it came from, for example "Wholesale price", "Quantity price, 10 or more" or "Special price". Take payment waits while the prices are being worked out.
- **Overrides.** Checkout compares the typed price with the price the rule gives. A list price is not an override. A different typed price still needs `price.override` and a reason, and is stored as source `manual`.
- **MRP.** A price in a list can never be above the MRP. Adding a price above it is refused; "Set from catalogue price" holds the price at the MRP and reports how many it held; a CSV row above it is a bad row.
- **What the sale keeps.** `sales.price_list_id` is the customer's list at the time; each `sale_items` row keeps `price_source` (catalogue, standard list, customer list or manual) and the list. The invoice shows "Priced from the X list" and the source of each line. Changing a list later never changes a sale already made.
- **Held bills.** See "Held bills and reprints" below.
- **Exchanges.** The exchange screen takes the customer from the original invoice, so the new items are priced from the same list.

### Quantity prices (M10-12)

- On the **Price lists** screen, **Quantity prices** (the toolbar button, or the button on a product's row) opens a small table of "from quantity" and "price for each" for one product in the chosen list. Saving replaces that product's plain quantity prices in the list. Prices with days, and the price for any quantity, are not touched. Taking a step out of the table archives it, so it stays in the history. Channel `price-lists:set-quantity-prices`; audit `price_list.quantity_prices_set` (before and after in words).
- **Rules.** A quantity is more than zero and used once. A bigger quantity must not cost more for each unit than a smaller one, and the first step must not cost more than the list's own plain price (or the catalogue price if the list has none). No price can be over the MRP.
- **At the counter.** The line gets the step with the biggest "from quantity" that the quantity reaches, and the note under the price says which: "Quantity price, 10 or more" (Standard list) or "Wholesale price, 50 or more" (a customer's list). The price follows the quantity as it is changed.

### Scheduled price changes and the history (M10-13)

- **Schedule price change** (toolbar) takes a product, a new price, the day it starts (today or later) and, if wanted, a quantity. The price now in force for that quantity ends the day before, so it stays in the list as history. If a price was already set to start later, the new price ends the day before that one. Two prices cannot start on the same day. Channel `price-lists:schedule`; audit `price_list.price_scheduled` (says what it replaced).
- **The catalogue price is the starting point.** To change a price for everyone from a day, schedule it in the **Standard** list. The catalogue price itself does not change, so goods with no list price still use it.
- **History.** **History** on a row shows every price the product has had in any list, with where it stands today: In force, Starts later, Ended or Removed. Channel `price-lists:history`.
- **Sales keep their price.** A sale line stores the price it was sold at (`sale_items` cannot be changed), so a later change never changes a bill, invoice or reprint.

### Offers (M10-14, migration `0017`)

- **What an offer is.** A name, a percentage or an amount off each unit, one product or one whole category, a first and last day (both included, store days), and a "can combine" choice. It is on the **Offers** tab of **Price lists** (needs `price.manage`). Offers are archived, never deleted. Channels `offers:*`; audit `offer.created`, `offer.updated`, `offer.archived`, `offer.restored`.
- **Which price it works on.** An offer comes off the price the lists gave (the customer's list, Standard, or the catalogue price), so it works for list customers too. The rule is the pure function `chooseOffers` in `src/shared/offers.ts`; `PriceResolver` calls it after `resolveUnitPrice`. The bill's line calculation (`calculateBill`) is not changed: it just receives the lower unit price.
- **No stacking.** A line gets the one offer that takes off the most (on a tie, the older offer). Offers marked "can combine" add up with each other: if two or more are on, the line gets whichever is better, all of them together or the single best offer. A single combinable offer is not added to an offer that cannot combine. Offers all work on the same price (not one after another) and never take off more than the price.
- **Checkout.** The price a line should have is the price after offers. A cashier can sell at it without an override. Any other typed price needs `price.override` and is stored as `manual`, with no offer on the line. A discount typed on the line, or a bill discount, is limited by the discount limit as before, measured on the price after the offer.
- **What the sale keeps.** `sale_items.offer_id` (the first offer), `offer_name` (all names, joined with " + ") and `offer_saving_minor` (taken off each unit). The invoice shows "Diwali offer: ₹32.00 off each". Renaming or archiving an offer later does not change a sale.
- **At the counter.** The note under a line's price names the offers, for example "Wholesale price · Diwali offer".

### Warning for prices under the cost (M10-15, migration `0018`)

- **The setting.** **Settings → Rounding and discounts → Minimum margin** (`businesses.min_margin_bp`, administrators only, 0% to start). Margin is measured on the price before tax: price before tax minus cost, divided by price before tax. The pure rule is `checkMargin` in `src/shared/margin.ts`.
- **What is checked.** Every way of setting a price: adding or changing a list price, a quantity price, a scheduled price, **Set from catalogue price**, a CSV import, and an offer (the catalogue price after the offer, for every product it covers). A price is **below cost** when the price before tax is under the product's cost, and **under the margin** when it is over the cost but leaves less than the minimum margin. Goods with no cost entered are never warned about.
- **A warning, not a ban.** The server refuses the first request with a plain message ("Ponni Rice 5 kg would sell at ₹250.00, which is below its cost of ₹260.00.") and the screen offers **Save anyway**. Setting prices needs `price.manage`, so that permission is the override: only people who may set prices can accept the warning. Nothing is saved from a many-price change (bulk or import) until it is accepted, and it is accepted for the whole change.
- **Audit.** An accepted warning is noted on the audit entry (`lowPriceAccepted`), shown as "saved although it is under the cost or minimum margin".
- **Not checked.** A cashier's typed price at the counter is the price override rule (`price.override`), not this warning.

### The line calculation does not change (M10-16)

Prices are chosen first (`PriceResolver`: list, quantity price, scheduled price, then offers) and the result goes into `calculateBill` as each line's unit price. `calculateBill`, the rounding and the database views were not changed by any of the pricing work in release 1.1. `src/main/pricing/resolvedBills.test.ts` checks this over 60 random bills priced from a customer list, quantity prices, scheduled prices and offers (some that combine, some that do not), with random line and bill discounts and two rounding settings: the saved sale and the `v_sale_totals` view match `calculateBill` to the minor unit, and none of the lines is recorded as a typed-in price.

### Held bills and reprints (M10-17, migration `0019`)

- **A held bill keeps its price.** When a bill is held, every line priced by the rules (a list, quantity or offer price) or typed in keeps its unit price; only a plain catalogue-priced line that was never priced by the rules is saved without one. When the bill is resumed those lines are locked at the held price.
- **Paying it later.** If the price held with a line was the price the rules gave at the moment it was held, the server marks it checked (`held_bill_items.price_checked`) and accepts that price at checkout without a price override, even if the list price or the offer has changed since. The sale line is saved with no price source, because the price came from the held bill. A hand-typed price is not checked, so a cashier who holds a bill with a typed price still needs the price override when paying it. A held price only counts for the line it was held for.
- **Reprints.** A sale line stores its unit price, price source and offer, and the sale stores the list name, so an invoice reprints with the price it was sold at whatever the lists and offers say later (`sale_items` cannot be changed).
- **Still limited.** Offers and list prices do not widen the discount limit: a discount typed on a line or the bill is measured on the price after the offer and needs `discount.override` above the limit.
