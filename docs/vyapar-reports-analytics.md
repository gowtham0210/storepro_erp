# Vyapar Reports & Analytics — profitability

17 December 2026 · Windows desktop · [StorePro comparison](vyapar-reports-analytics-gap.md) · [Delivery plan](planning/VYAPAR_REPORTS_ANALYTICS_GAP_PLAN.md)

**Party profit is a roll-up of bill profit.** Item profit uses stock values and trading activity. The business P&L includes additional adjustments. Matching the same date range alone does not guarantee that these views agree.

## What each report measures

| View | Evidence from the installed build | How to interpret it |
|---|---|---|
| Business P&L | Gross and net results, income, expenses, opening stock, cost of goods sold and capital transfer | Check which P&L screen is active before reconciling it |
| Item | Sales and returns, purchases and returns, stock, tax, consumption and manufacturing | Inventory changes can affect results even with no sales |
| Category | Category and item hierarchy, profit sorting at either level, inactive item filter and Excel export | Verify how items with more than one category are counted |
| Bill | Invoice amount, tax, item quantities, purchase price, cost calculation and profit | Use the cost detail to investigate a low-profit invoice |
| Party | Party selector, sales total and profit or loss | Compare the party total with the underlying bills before considering shared expenses |

## Calculations traced in code

### Bills and parties

The bill model's `getProfitAmount` subtracts total tax, final cost and redeemed loyalty amount from total sale amount, then adds the TDS amount. The bill screen also has a separate label for profit excluding additional charges. Exactly which charges enter the sale amount needs a live check.

For example, with model inputs of ₹1,180 sale, ₹180 tax, ₹600 cost, ₹20 redeemed and ₹10 TDS, the getter returns **₹390**. This is an arithmetic illustration using model fields. Verify whether the displayed invoice amount is before or after redemption.

The data loader retrieves bill details for the period, checks an optional party ID, then accumulates sale amount and profit in a map keyed by name ID. The name cache supplies the display name and phone. Party selection zero becomes an unrestricted filter in the UI. Two customers sharing a display name can therefore remain separate. Treatment of deleted parties, walk-ins and later returns still needs testing.

The bill loader reads quantities sold, remaining item quantities and historical purchase inputs including free units. These inputs alone do not establish the costing method. Test two receipts at different prices, a free unit and a partial return before assuming FIFO or weighted average.

### Item and category

The item model calculates the following subtotal, passes it through its decimal helper, then adds consumption cost and subtracts manufacturing cost.

| Component | Contribution to subtotal |
|---|---|
| Stock movement | Closing stock value − opening stock value |
| Sales | Sale value − sale returns |
| Buying | Purchase returns − purchase value |
| Tax | Receivable tax − payable tax |

For a simple tax-free example with ₹500 opening stock, ₹300 purchases, ₹600 sales and ₹400 closing stock, the result is ₹200 before manufacturing and consumption. The item report has an “Items Having Sale” option. Compare that selection with the unrestricted list when stock changed without a sale.

The category screen supports sorting categories or individual items by profit. Its export path includes opening and closing stock, purchases, sales, tax, manufacturing, consumption and profit. The aggregation rule for uncategorized, inactive and multiply assigned items is unresolved.

### Business P&L

One business model uses the following sequence in `setProfitAndLossAmount`.

1. Start with sales less sale returns, subtract purchases and add purchase returns. Add closing stock less opening stock.
2. Add receivable tax and subtract payable tax. Apply the same receivable-minus-payable direction separately to TCS and TDS.
3. Subtract payment-in discounts and direct expenses. Add payment-out discounts.
4. Add fixed asset sales, subtract fixed asset purchases and add the change in fixed asset stock value. Apply the decimal helper to obtain gross profit.
5. Add other income. Subtract other expenses, loan processing fees, interest, loan charges and loyalty expense. Apply the decimal helper to obtain net profit.

A separate accounting component labels net profit as incomes less expenses and references retained earnings and transfers to capital. The model calculation above applies to the traced method. Which route, edition or configuration uses it remains unverified. These observations describe the software and do not prescribe accounting or tax treatment.

## Evidence trail

Same [archive as the accounting study](vyapar-accounting.md), SHA-256 `ef7a8ede0c9ac1646301f2df7dde1f8ff1abf87026b27cc38a21dfac410f4266`. REA MCP 6.8.0 ran static JavaScript analysis on eight extracted bundles with a 3,000 semantic node limit and a 300 unknown limit. Evidence ID `ev_c96583da70e3f1a714a0cab334362d1ea1fd0fc24be9370fd103f795b2fba73e`. Temporary source copies were removed.

The eight filenames contain `Controllers_ProfitAndLoss`, `Controllers_ItemWiseProfit`, `Controllers_ItemCategoryProfit`, `PartyWiseProfitAndLossReportContainer`, `BillWisePLReportContainer`, `pnl_ProfitAndLossReportComponent`, `reports_ItemWiseProfitAndLoss` and `reports_item-category-wise-profit-loss`.

For calculations, a separate local static pass resolved escaped literals and rotated string arrays. Search the following archive filename fragments and method names.

| Bundle fragment | Methods |
|---|---|
| `bizLogic-BizLogic_AccountInfo` | `calculateProfitAndLossAmount`, `setProfitAndLossAmount` |
| `models-Models_AccountsInfoModel` | `getProfitAmount`, `getLoyaltyRedeemedAmount` |
| `dbManager-DBManager_BackgroundProcess` | `getBillWiseProfitAndLossDetails`, `getPartyWiseProfitLoss`, `getPartyWiseProfitLossTransaction` |

No application code was run and no customer data was read. The examples are derived from the traced expressions. Live tests should compare grid, print and Excel for the same period, with a later return and a renamed party. This pass covers profitability. Inventory turnover, sales trends and dashboard metrics remain separate research topics.
