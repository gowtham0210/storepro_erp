# Manufacturing delivery plan

17 December 2026 · Proposed P2 work against StorePro main at `c961f14`

[Vyapar research](../vyapar-manufacturing.md) · [Gap analysis and stock test](../vyapar-manufacturing-gap.md)

**Pilot goal** — A shop can record one production run, see its materials leave stock and its finished goods enter stock, and explain the cost of every finished unit. Begin with a single finished variant per run and tracked materials. Handle outsourced work separately.

## 1. Define recipes and units

Add a versioned bill of materials (BOM) with output variant, expected yield, unit and component rows. Each component needs a variant ID, quantity, unit and conversion to the stocking unit. Keep an immutable copy of the version and conversions used on every posted run.

- Require positive quantities and at least one material in the initial pilot. Validate whole-piece restrictions and fractional precision after scaling.
- Reject archived and untracked components, duplicate stock sources, the output used as its own input and indirect recipe cycles. Preserve historical reads when an item is archived.
- Normalize linked packs to their stocking variant before checking availability. Show the conversion and aggregate overlapping requirements. Block ambiguous pack mappings and linked outputs until their stock treatment is defined.
- Show expected requirements and shortages before posting. Keep draft changes separate from stock movements.

**Acceptance** — A recipe for four portions needs 2 kg rice and four containers. Eight portions require 4 kg and eight containers. Six portions require 3 kg and six containers. Changing the recipe tomorrow leaves the earlier posted run unchanged.

## 2. Post one complete production run

Use a dedicated run ID and unique request key. Save business date, operator, recipe version, actual input quantities, actual output, material prices, additional charges and references. Reuse the inventory movement and audit mechanisms. Have one authoritative source for each stock change.

1. Check permission, active items, whole-unit rules and available quantities again inside the write transaction. For the pilot, block insufficient inputs and show which material is short.
2. Write the run and linked consumption and output entries. Include run ID and direction on each movement. Save cost details and the audit event in the same transaction.
3. On retry, return the original result for the same request and contents. Reject reuse of a request key with different contents.
4. Reverse through linked compensating entries with a reason and approval. Check for sold or transferred output before reversal. Preserve the original recipe, conversion and cost evidence.

**Acceptance** — Start with 5 kg rice, four containers and no finished stock. One run leaves 3 kg rice, zero containers and four portions. A second request with the same key changes nothing. An interrupted save after the first material, competing runs for the last container and an audit failure must leave no partial run. Reversing an unused run restores the starting balances exactly.

## 3. Carry costs through to sales

Use integer minor units for money and the existing quantity scale for stock. Capture each material price and its source when posting. Flag unknown prices explicitly. A zero-cost material should require an intentional choice. Store additional costs separately from quantities.

| Cost component | Amount in the pilot |
|---|---:|
| 2 kg rice at ₹48 per kg | ₹96 |
| Four containers at ₹3 each | ₹12 |
| Labour | ₹20 |
| **Total for four portions** | **₹128** |
| **Cost per portion** | **₹32** |

Keep run cost separate from the current catalogue price. For the pilot, evaluate weighted-average finished-stock cost when existing units are present. Two existing portions at ₹26 plus four new portions at ₹32 yield ₹180 across six units, or ₹30 each. Confirm that convention with the business before enabling it. Preserve previous sale cost snapshots and use the approved cost on new sales.

Track any expense or supplier bill backing a labour or outsourcing charge. Reconcile it with the [expense workflow](VYAPAR_EXPENSES_INCOME_GAP_PLAN.md) and [profit reports](VYAPAR_REPORTS_ANALYTICS_GAP_PLAN.md) so the same cost is deducted once. A manufacturing run alone must never create an unsubstantiated cash payment.

**Acceptance** — With no prior stock and only the rice input, the [comparison fixture](../vyapar-manufacturing-gap.md) yields ₹24 per piece. With containers and labour it yields ₹32. With three good units and ₹128 total, allocate 4,267, 4,267 and 4,266 paise or retain an equivalent exact residual. Verify full sale, partial sale, return and reversal without losing a paise.

## 4. Report production, consumption and loss

Provide two reports sharing the same run IDs and date basis. Production shows expected and actual yield, output value and unit cost. Consumption shows component, stocking unit, quantity, rate and value. Both open the run and export the same filtered rows. Keep unlike units separate.

Record short yield with a reason. Distinguish material consumed, material returned to stock, discarded output and recoverable scrap. Never deduct a loss twice through a second unrelated stock adjustment. Defer valued by-products until a cost allocation policy exists.

**Acceptance** — The worked run reconciles ₹108 in materials plus ₹20 labour to ₹128 output. Report 2 kg and four containers separately. A reduced yield with the same inputs changes the unit cost and records the variance. An unused container returned to stock reduces consumption.

## 5. Extend to tracked stock and job work

Introduce batch and serial lineage before enabling those variants. Link each output lot to the exact input lots and validate remaining quantities, expiry decisions and serial uniqueness. Block unsupported tracked items in the pilot.

For outside work, record the contractor, issue document, reserved material, returned goods, unused inputs and linked supplier charge. Distinguish custody from final consumption. A partial receipt releases only the related reservation. Closing a fully converted document must not move stock again.

**Acceptance** — Reserve 10 units, consume six on the first receipt, then return four unused. Final consumption is six and reservation is zero. Retrying the receipt creates no additional movements or supplier bill.

## Rollout

Back up and test restoration before migration. Compare inventory balances, movement history and prior sales before and after upgrade. Add separate permissions for recipe editing, posting, reversal and viewing costs. Pilot one recipe with physical counts and a reconciled sale. If quantities or costs diverge, suspend new postings while retaining read access, original runs and audit history.
