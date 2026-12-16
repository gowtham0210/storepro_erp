/**
 * What the report figures mean (M19-02, FR-096).
 *
 * Gross sales, discounts, tax, refunds, net sales and collections are different
 * things, and each is reported on its own line; none is folded into another
 * "total". This file is the one place that says what each means, so the
 * screens, the CSV exports and `docs/reports.md` all use the same words, and
 * the queries are written to match.
 *
 * Rules that apply to every figure:
 *
 *  - **Finalised transactions only.** A sale counts once it is completed; held
 *    bills never do. A **voided** sale is left out of every figure and shown on
 *    its own line (`voided`). Reports show the current state, so a sale voided
 *    later disappears from the day it was billed on.
 *  - **Reversals are applied on their own day.** A refund counts on the day of
 *    the return, whenever the sale was made, so a past day's figures only change
 *    through voids.
 *  - **The store's day.** A day runs midnight to midnight in the store's time
 *    zone (`businesses.time_zone`), including 23 and 25 hour days at a clock
 *    change. Dates in a report are those store dates, both ends included.
 *  - **Exact money.** Every figure is an integer in minor units, summed from
 *    stored amounts; nothing is estimated or rounded except the average bill.
 *  - **The invoice's own price basis.** A sale's amounts are those saved on the
 *    invoice. If the store changed between prices that include tax and prices
 *    that exclude it, sales on either side keep their own basis.
 *
 * Runtime-dependency free: used by both processes.
 */
import { divideRounded } from './money'

export const REPORT_METRICS = {
  bills: {
    label: 'Bills',
    definition: 'Completed sales that were not voided, counted on the day they were billed.'
  },
  grossSales: {
    label: 'Gross sales',
    definition:
      'Quantity × price for every item sold, before any discount. Tax is inside it when the store’s prices include tax.'
  },
  discounts: {
    label: 'Discounts',
    definition: 'Line discounts plus each line’s share of any bill discount.'
  },
  tax: {
    label: 'Tax',
    definition:
      'GST or sales tax charged on those bills. It is already inside the billed total, whichever way the store prices.'
  },
  roundOff: {
    label: 'Round-off',
    definition: 'The adjustment that rounds each bill to the store’s rounding step.'
  },
  billed: {
    label: 'Billed total',
    definition:
      'What customers were charged: gross sales minus discounts, plus tax when prices exclude it, plus round-off.'
  },
  refunds: {
    label: 'Refunds',
    definition:
      'What was paid back on returns taken in the period, goods and their tax, counted on the day of the return.'
  },
  returnsRefunded: {
    label: 'Value refunded',
    definition:
      'What was refunded for goods that came back in the period, tax included, counted on the day of the return. It is the same money as Refunds on the sales report.'
  },
  goodsWrittenOff: {
    label: 'Goods written off',
    definition:
      'The refund value of returned goods marked as written off, because they cannot be sold again. It is what the customer was refunded, not what the goods cost.'
  },
  refundedTax: {
    label: 'Tax refunded',
    definition: 'The part of the refunds that is tax.'
  },
  netSales: {
    label: 'Net sales',
    definition: 'Billed total minus refunds.'
  },
  collections: {
    label: 'Collected',
    definition:
      'Money received on those bills, by payment method. What was put on account is not money received.'
  },
  soldOnCredit: {
    label: 'Sold on credit',
    definition:
      'The part of those bills put on customers’ accounts, to be paid later. It is not collected.'
  },
  refundPayouts: {
    label: 'Paid back',
    definition: 'Refund money paid out on returns in the period, by payment method.'
  },
  netCollections: {
    label: 'Net collected',
    definition: 'Collected minus paid back, by payment method.'
  },
  voided: {
    label: 'Voided',
    definition: 'Bills cancelled after billing. They are left out of every figure above.'
  },
  averageBill: {
    label: 'Average bill',
    definition: 'Billed total divided by the number of bills, rounded to the minor unit.'
  },
  receivable: {
    label: 'Owed to the store',
    definition:
      'What customers owe on their accounts today: opening balances and credit sales, less repayments and refunds put back on the account. Customers who have paid ahead are not taken off it.'
  },
  payable: {
    label: 'Owed by the store',
    definition:
      'What the store owes suppliers today: opening balances and posted purchase bills, less payments and credit notes. Suppliers who have been paid ahead are not taken off it.'
  },
  ageing: {
    label: 'How old it is',
    definition:
      'Payments and repayments settle the oldest money first. What is left is split by how many days ago it was added to the account, so the groups add up to what is owed.'
  },
  payableOverdue: {
    label: 'Overdue',
    definition: 'Still owed on supplier bills whose payment date is before today.'
  },
  payableDueThisWeek: {
    label: 'Due this week',
    definition: 'Still owed on supplier bills due from today to six days later, today included.'
  },
  collectedTotal: {
    label: 'Total collected',
    definition:
      'Money that came in during the period: payments taken on bills (cash, UPI and the other methods) plus repayments from customers. Sales put on account are not in it, and refunds are not taken off.'
  },
  repayments: {
    label: 'Customer repayments',
    definition:
      'Money customers paid towards what they owed, counted on the day it was received. A repayment that was reversed is left out. It is never part of sales.'
  },
  profitRevenue: {
    label: 'Sales before tax',
    definition:
      'What was sold, after discounts and without tax or round-off, less the same measure on goods that came back. Bills that were voided are left out.'
  },
  costOfGoods: {
    label: 'Cost of goods sold',
    definition:
      'The cost price recorded on each bill line when it was sold, times the quantity. Goods that came back and went back on the shelf take their cost off again; goods written off or put aside keep it, because the store lost them.'
  },
  profit: {
    label: 'Profit',
    definition:
      'Sales before tax minus the cost of goods sold, counting only lines that had a cost price when they were sold. It is before rent, wages and other expenses.'
  },
  margin: {
    label: 'Margin',
    definition: 'Profit as a percentage of the sales before tax of the lines that had a cost price.'
  },
  grossBeforeDiscount: {
    label: 'Sales before discount',
    definition:
      'What the lines on completed bills came to at their prices, before any line discount or bill discount. Voided bills are left out.'
  },
  discountGiven: {
    label: 'Discount given',
    definition:
      'Line discounts and each bill discount’s share of every line, added together, on completed bills. Voided bills are left out.'
  },
  discountPercent: {
    label: 'Discount %',
    definition: 'Discount given as a percentage of the sales before discount.'
  },
  moneyIn: {
    label: 'Money in',
    definition:
      'Money received in the period: what was paid on bills (not what was put on a customer’s account) and customers’ repayments, advances included. Voided bills and reversed repayments are left out.'
  },
  moneyOut: {
    label: 'Money out',
    definition:
      'Money paid out in the period: refunds on customer returns, supplier payments and expenses. Reversed supplier payments and voided expenses are left out.'
  },
  moneyNet: {
    label: 'Money in less money out',
    definition:
      'Money in minus money out for the period. A negative figure means more went out than came in.'
  },
  noCostSales: {
    label: 'Sales with no cost price',
    definition:
      'Sales before tax on lines that had no cost price when sold, and on returns without an invoice. They are not in profit or margin, so those two are never overstated.'
  },
  advances: {
    label: 'Paid ahead',
    definition:
      'Money on accounts that are in credit: customers who paid more than they owed, or suppliers who were paid before a bill. Shown apart; it is never taken off what is owed.'
  },
  openingStock: {
    label: 'Opening stock',
    definition:
      'Stock on hand at the start of the period, from all movements before the start date.'
  },
  stockIn: {
    label: 'Stock in',
    definition:
      'Quantities added to stock in the period, such as receipts, restocked returns and positive adjustments. A voided bill counts as stock in on the day it was voided.'
  },
  stockOut: {
    label: 'Stock out',
    definition:
      'Quantities removed from stock in the period, shown positive: sales, supplier returns, negative adjustments and challans. A voided bill stays as stock out on its sale day and counts as stock in on the day it was voided.'
  },
  closingStock: {
    label: 'Closing stock',
    definition: 'Opening stock plus stock in minus stock out, at the end of the period.'
  },
  closingStockValue: {
    label: 'Closing stock value',
    definition:
      'Positive closing stock multiplied by today’s cost price, not the cost on that date. Items with no cost price are left out.'
  },
  partyItemsSold: {
    label: 'Sold, less returned',
    definition:
      'Quantities and line amounts sold to each customer, less returns counted on the day of the return. Voided bills are left out; tax is included in the sales amount when charged; round-off is not included.'
  },
  partyItemsBought: {
    label: 'Bought from suppliers',
    definition:
      'Quantities and line amounts from posted goods receipts, at the cost on the receipt. Drafts are left out, and goods sent back to the supplier are not taken off.'
  }
} as const

export type ReportMetric = keyof typeof REPORT_METRICS

/** Billed total ÷ bills, rounded half up; 0 when there were no bills. */
export function averageBill(billedMinor: number, billCount: number): number {
  if (billCount <= 0) return 0
  return Number(divideRounded(BigInt(billedMinor), BigInt(billCount)))
}

/** Profit ÷ sales, in basis points (1% = 100), rounded half up; null when there are no sales to measure against. */
export function marginBp(profitMinor: number, revenueMinor: number): number | null {
  if (revenueMinor <= 0) return null
  return Number(divideRounded(BigInt(profitMinor) * 10_000n, BigInt(revenueMinor)))
}

/** The most days one report can span, so a report stays quick and a table stays readable. */
export const MAX_REPORT_DAYS = 731
