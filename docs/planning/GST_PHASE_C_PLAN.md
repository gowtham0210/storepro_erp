# Plan: inter-state sales (IGST) and place of supply — GST phase C

Status: **all 7 steps built (2026-12-13)**. Not for release until a GST practitioner confirms section 3. Step 2 must not be released before a GST practitioner confirms section 3. Date: 2026-12-12. Follows `GST_EXPORT_PLAN.md` (phases A and B are built).

## 1. The problem in plain words

When a shop sells to a customer with a GSTIN in **another state**, the law says to charge **IGST**
(one tax, the full rate), not CGST plus SGST. StorePro always splits the tax into CGST and SGST.

There is also an inconsistency to fix first: the A4 invoice already prints a **place of supply** taken
from the buyer's GSTIN (`placeOfSupplyOf` in `src/shared/invoiceA4.ts`), so a sale to a Chennai buyer
from a Mumbai shop can print "Tamil Nadu (33)" next to CGST and SGST lines. The tax and the printed
state disagree. Fixing this is the main reason for phase C.

## 2. What the code does today (found by reading it)

| Area | Today |
| --- | --- |
| Tax split | `taxComponents(regime, rate)` in `src/shared/pricing.ts`. Regime `gst` always returns CGST + SGST. `IGST` exists as a code and in the `tax_components` table, but nothing creates it. |
| Bill calculation | One pure function, `calculateBill(bill, rules)`, shared by the till screen (`cart.ts`) and checkout (`salesService.ts`). Rules are `{ pricesIncludeTax, regime, roundingMinor }`. |
| Stored tax | `sale_item_taxes` keeps one row per component with rate and amount. Sales and these rows cannot be changed. The invoice, returns, reports and the GST export all read these rows. |
| Returns | Credit tax is copied from the sale's own tax rows, so a return follows whatever the sale used. No change needed once sales are right. |
| Customers | Name, phone, address, GSTIN. No state field. A sale keeps a snapshot of the customer's details (`sale_customer_details`). |
| GSTIN checks | `gstinProblem()` in `src/shared/regions.ts` checks format, the check character and the store's state. The GST export uses a weaker shape-only check (`isGstinShape`). |
| Exchange | Takes the customer from the original invoice. |
| Store state | `businesses.region_code`, and the first two digits of the store GSTIN. |

## 3. Rules to implement (to be confirmed by a GST practitioner)

1. **Place of supply for goods** is where the goods are delivered. At a counter, a customer who
   takes the goods away is treated as supplied in the **store's state**, whatever their GSTIN says.
2. So IGST applies only when the sale is **delivered to another state**. A shop that ships to
   customers elsewhere needs a way to say so on the bill. A buyer's GSTIN alone is not proof.
3. **Recommended default:** a registered buyer (valid GSTIN) whose state differs from the store's gets
   IGST, **and the cashier can change it** to "Supplied in our state" with one choice on the bill. An
   unregistered buyer is always supplied in the store's state (B2C small), except an invoice to an
   unregistered buyer in another state above ₹1 lakh (B2CL), which needs the buyer's state.
4. IGST rate = the full GST rate. Cess is unchanged. Discounts, rounding and inclusive or exclusive
   prices work exactly as today; only the split changes.
5. Prices that include tax keep the same shelf price: the bill total does not change, only the tax
   lines (IGST instead of CGST + SGST). This is an important property to test.
6. Mixed bills are not allowed: one place of supply per invoice.

## 4. Design

### 4.1 One new fact per sale
Add `sales.place_of_supply_code` — a two-digit GST state code, such as `27`. It is stored on the sale
and never changes (sales are immutable). Only an inter-state sale keeps a code. An empty code means the store's state: every older sale,
and every sale supplied inside the state (decided while building step 2). A new table is **not** needed.

Why on the sale and not derived each time: the customer's GSTIN or the store's state can change later,
and a reprint or report must give the same answer as the first print.

### 4.2 Pricing rules gain a "supply" value
- `PricingRules` gets `supply: 'intra' | 'inter'` (default `'intra'`).
- `taxComponents(regime, rate, supply)` returns `IGST` at the full rate for `regime = 'gst'` and
  `supply = 'inter'`. The check that the rate must be even no longer applies to IGST.
- `calculateBill` is otherwise unchanged. Its property test (60 random bills) is extended to run both
  ways and check the totals are the same.

### 4.3 Deciding the supply
A small pure function in `src/shared/gst.ts`:
`supplyFor({ storeStateCode, buyerGstin, override })` → `{ supply, placeOfSupplyCode }`.
The till screen and `salesService.checkout` both call it, so they always agree. The server decides;
the screen only previews.

### 4.4 Customers
- Optional **state** on a customer (a drop-down of states, filled from the GSTIN's first two digits
  when a GSTIN is typed). Needed for unregistered buyers delivered to another state (B2CL).
- The customer form checks the GSTIN with `gstinProblem` (check character), so a typing mistake is
  caught when the customer is saved, not when the auditor finds it.

### 4.5 Till screen
- When a customer with a GSTIN in another state is chosen, show a line under the total:
  "Supplied to Tamil Nadu: IGST charged" with a **Change** link ("Customer collects here: CGST and SGST").
  The change needs no permission but is written to the audit log with the sale.
- The held-bill and exchange flows carry the same choice.

### 4.6 Printing
- A4 invoice and thermal receipt: place of supply comes from the stored code, and the tax table shows
  IGST. `invoiceA4.ts` already orders IGST; the A4 tax table needs a check with IGST rows.
- Credit note (A4 and thermal): copies the sale's place of supply and shows IGST.

### 4.7 Reports and the GST export
- **GSTR-1 B2B:** the place of supply is the stored one; tax columns show IGST where it applies.
- **GSTR-1 B2C large (new sheet):** unregistered buyer, inter-state, invoice value above ₹1 lakh.
  **B2C small** then excludes those invoices, and is grouped by state **and** rate.
- **HSN, 3.1 and credit notes** already read the component codes, so they pick up IGST without change.
- 3.1(a) gains the inter-state split table "supplies made to unregistered persons, by state".
- Replace the shape-only `isGstinShape` with `gstinProblem` so a GSTIN with a wrong check character is
  listed as a problem in the notes.
- The note "every sale is treated as inside the store's state" is removed.

### 4.8 Migration and old data
- Migration `0028_place_of_supply.sql` (`0027` is taken by supplier returns in 1.2.2): add the column to `sales` (nullable), add the customer state
  column. No old row is changed in meaning: a null place of supply means "the store's state".
- Upgrade tests (the 1.1 upgrade and old-backup tests) must ignore the new columns, as was done for
  `gst_rate_bp`.

## 5. Build steps (each its own commit, with tests)

1. **Shared logic** (about 1 day) — **done 2026-12-13** (`supply` in `PricingRules`, `taxComponents(regime, rate, supply)`, and `supplyFor` in `src/shared/gst.ts`; tests in `pricing.test.ts` and `gst.test.ts`; nothing calls it yet, so no sale changes): `supply` in `PricingRules`, `taxComponents`, `supplyFor`, state
   helpers; unit and property tests (same totals either way; IGST equals CGST + SGST).
2. **Database and checkout** (about 1 day) — **built 2026-12-13** (migration `0028`, `CheckoutInput.supply`, `SaleDetail.placeOfSupplyCode`, the decision in `SalesService`, exchanges priced the same way; tests in `sales/interStateSale.test.ts`. A customer with a GSTIN in another state now gets IGST by default, so the screens must offer the cashier's choice (step 4) before this is released): migration, `salesService` decides and stores the place of
   supply, audit entry, returns and exchanges follow the sale. Backend tests with sales in the same
   state, another state, no customer and an override.
3. **Customers and GSTIN checking** (about half a day) — **built 2026-12-13** (`customers.state_code` in migration `0028`; a GST store cleans and checks a customer's GSTIN, including the check character, when it is saved; the customer form has a State list that a GSTIN fills in; the CSV import does not check the check character yet, and the GST export still lists a bad number it finds in older data): state field, check on save.
4. **Till screen** (about 1 day) — **built 2026-12-13** (new channel `sales:preview-supply`; a line under the customer shows "Delivered to 33 Tamil Nadu: IGST is charged" or "Customer collects the goods here" with one button to change it; the bill preview and totals follow; the choice goes to checkout. Held bills and the exchange screen do not keep the cashier's choice yet: a resumed bill is decided from the customer again, and the cashier can choose again): preview, change link, held bills, tests.
5. **Printing** (about 1 day) — **built 2026-12-13** (the A4 invoice and the A4 credit note print the place of supply kept on the sale, so the state always agrees with the tax; the receipt shows IGST from the sale's own tax rows. Still to check on paper and PDF: a real print): A4 invoice, receipt, credit note.
6. **GST export** (about 1 day) — **built 2026-12-13** (`GSTR-1 B2C large` sheet, B2C by state and rate, B2B state from the sale, the GSTIN last-character check, new notes; the GSTR-3B 3.1 inter-state table for unregistered buyers is not made yet): B2C large sheet, state-wise B2C, notes, tests.
7. **Docs and the sample shop** (about half a day) — **built 2026-12-13** (`pricing-and-tax.md`, `reports.md`, `customers.md`; the sample shop has a Bengaluru customer with one IGST bill): add one registered customer in another state so
   the sample shows an IGST bill.

About 6 working days.

## 6. Risks and how to handle them

- **Rule risk.** The place-of-supply rule for counter sales is a legal question. Do not ship step 2
  without a GST practitioner confirming section 3. If unsure, keep the override visible.
- **Bill totals must not move.** Tested by the property test in step 1 and by an end-to-end sale.
- **Immutable sales.** A wrong IGST bill cannot be edited. It is corrected with a credit note and a new
  invoice, as today. The choice screen should make the effect clear before payment.
- **Old receipts and reports** keep their CGST and SGST rows. Only new sales can carry IGST.
- **Printing layouts** with a single wide tax column need a visual check on paper and PDF.

## 7. Questions for the owner

1. Do these shops deliver goods to other states, or sell to other-state businesses who collect the
   goods in person? (This decides the default in section 3.3.)
2. Who confirms the rule: does the shop have a GST practitioner we can send section 3 to?
3. Is a large inter-state sale to a buyer without a GSTIN (above ₹1 lakh) realistic for a retail store?
   If not, B2CL can wait.
4. Should the cashier be allowed to change the supply, or only a manager (`discount.override` style)?
