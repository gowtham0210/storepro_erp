# Vyapar — loyalty points

Step 3 of Vyapar gap analysis. Method: constant names and keys decoded from four renderer bundles (Dashboard, Landing, Onboarding, Points Setup). Display text lives in a constants bundle I did not read, so rules are **inferred from key names**, not confirmed. No logic recovered, app not run.

## Observed (constant keys)

### Setup (2-step wizard: reward, then redeem)
- Landing + onboarding page, "Enable now" / "Setup now" / "Continue setup"; stored as settings `SETTING_LOYALTY_ENABLED`, `SETTING_LOYALTY_SETUP`
- **Reward rule:** `REWARD_POINT`, `REWARD_CONVERSION`, `MINIMUM_INVOICE_REWARD`, `MINIMUM_VALUE_TO_REWARD` — points earned per amount spent, with a minimum invoice value to earn
- **Redeem rule:** `REDEEM_POINT`, `REDEEM_VALUE`, `PER_POINT_VALUE`, `MINIMUM_INVOICE_REDEEM`, `MINIMUM_INVOICE_VALUE`, `MAXIMUM_INVOICE_PERCENT`, `MAX_INVOICE_PERCENT` — points convert to money; redeem only above a minimum invoice; cap redemption at a % of the invoice
- **Expiry:** `POINT_EXPIRY`, `EXPIRY_DURATION`, `POINT_VALIDITY` (unit: Days), `EXPIRY_STATUS`
- Setup editable later (`EDIT_SETUP`); disable shows a warning pop-up (`DISABLE_LOYALTY_POP_UP`, `LOYALTY_DISABLED_MESSAGE`)

### Dashboard
- Overview cards + party grid. Columns: party name, phone, party type, party balance, available points, active points, points earned, points redeemed/claimed
- Search by party; add party directly into the loyalty program (name, phone, opening balance; name/phone validation)
- **Party profile + transactions** screen: per-party loyalty transaction list (earned, redeemed, adjusted, expired, opening balance) tied to invoices
- **Manual adjustment:** add or reduce points, date, reason/type, current vs updated points, validation (`ADJUSTMENT_POINTS_ERROR_LABEL`, `VALID_DATE_ERROR`)
- **Opening balance** of points per party (`TXN_TYPE_LOYALTY_OPENING_BALANCE`, `LOYALTY_OPENING_BALANCE_ERROR`)
- Role gate: `UrpRoleAccessHelper` (user role permissions apply)
- Remote-config gated (`FirebaseRemoteConfigKeys`) — feature may be rolled out per account
- Share tray (`VShareTray`) — likely sends points balance to customer; **unconfirmed**

## Confirmed from display text (constants bundle `Constants_Accounting_ChartOfAccount…`)
- **Earn:** worded as "for every [amount] spent the user receives 1 point" (example text uses 100 spent = 1 point); rate is configurable. Point value is set in the redemption step.
- **Expiry:** "if validity is 30 days, any point the user earns will not be usable after 30 days" → expiry is **per earned point**, rolling from earn date. Optional.
- **Editing setup** does not change previously awarded or redeemed values unless the transactions themselves are edited (rules are not retroactive).
- **Disabling** stops both awarding and redemption; asks "Yes, Disable" confirmation.
- Dashboard columns: Party Name, Points Earned, Points Claimed, **Total Discount Claimed**, Available Points, Party Balance, Phone.
- Add-party-to-loyalty form: mobile number, party name (duplicate name rejected), loyalty points opening balance (must be > 0).
- Events `Loyalty_sale_save` and **`Loyalty_sale_return_save`** → sale returns are handled by loyalty; direction of the effect not read.
- **`Loyalty_message_shared`** + message HTML constants → points message sent to customer.
- Redemption shows up as a **discount** on the sale (`loyalty-points-reduction`, DISCOUNT) — not a payment mode.
- Landing pitch: increase repeat users, increase ticket size, customer loyalty.
- Some strings still resolve through the obfuscator's string array and were not read (e.g. the "start text", min-value wording, reasons list).

## Inference (medium confidence)
- Points are a per-party ledger of typed entries (opening, earn, redeem, adjust, expire); balance derived.
- Earn happens when an invoice is saved; redeem is chosen on the sale form; both limited by the minimums and max-% cap above.
- Points tied to party, so a party record (phone) is required to take part.

## Unknowns
- Exact rounding (floor?), whether tax/discount is excluded from earning base
- How a sale return changes points (event exists; effect not read)
- Redemption order across expiring points (likely oldest first; unconfirmed)
- Whether purchases touch points (likely not)
- Exact minimum-value-to-redeem and max-% wording (obfuscated strings)

## StorePro today
- Not present. Customers module exists (M17 MVP, no credit); no points, no tiers, no discount-from-points. Pricing/discount engine (M10) and returns (M16) exist and are the integration points.

## Suggested StorePro design (derived, for review)
- Only after customer credit ships: reuse the party-ledger pattern (`docs/ledgers.md`): append-only `loyalty_ledger_entries` (earn, redeem, adjust, expire, opening, reversal); balance derived by view.
- Settings: enabled, earn rate (points per currency amount), min invoice to earn, point value, min invoice to redeem, max % of bill, expiry days.
- Billing: show customer's available points; redeem applies as a discount line (as Vyapar does), reported separately, never folded into cash (FR-082 style rule).
- Setup changes apply to future sales only (matches Vyapar).
- Returns: reverse points earned on returned value; restore redeemed points proportionally (needs a rule).
- Permission `loyalty.adjust` for manual changes; every entry audited.
- Reports: points issued / redeemed / expiring in 30 days.
- Keep it out of 1.1 unless a pilot store asks; low priority vs credit.

## Open questions
- Is loyalty wanted for grocery pilot, or defer?
- Earn base: bill total, or net of tax and discount?
- Returns reverse points?
- Expiry: yes/no, and FIFO?
- Customer must have a phone to join?
