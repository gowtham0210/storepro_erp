/**
 * Report exports as CSV tables (M22-03, FR-095).
 *
 * Each export is built from the same report object the screen shows, never
 * from a second query, so the figures reconcile: the Total row of the sales
 * export is the summary line on screen. Money is written as plain decimals
 * (`1249.00`, no symbol or grouping) and quantities without trailing zeros, so
 * a spreadsheet reads them as numbers. Times are the store's own.
 */
import { AGEING_BUCKETS, type Ageing } from './ageing'
import type {
  CreditRemindersReport,
  DeviceSoldRow,
  DeviceStockRow,
  OpenClaimsReport,
  DayBookReport,
  DiscountReport,
  ProfitAndLossReport,
  OpenDocumentsReport,
  SerialStatusCode,
  WarrantyClaimStatus,
  WarrantyReport,
  ExpensesReport,
  PartyItemsReport,
  PayablesReport,
  ProfitReport,
  PurchasesReport,
  ReceivablesReport,
  ReturnsReport,
  SalesBreakdownReport,
  SalesReport,
  StockDetailReport,
  StockMovementsReport,
  StockReport,
  TopProductsReport
} from './ipc/contract'
import type { CsvCell } from './csv'
import { toDecimalString } from './money'
import { formatQuantity } from './quantity'
import { RETURN_DISPOSITION_LABELS } from './returns'
import { REPORT_METRICS } from './reports'
import { businessDateOf, formatStoreTime } from './storeTime'

export interface CsvContext {
  currency: { minorUnits: number }
  timeZone: string
}

type Table = CsvCell[][]

const MOVEMENT_LABELS: Record<string, string> = {
  sale: 'Sale',
  sale_void: 'Sale voided',
  sale_return: 'Customer return',
  goods_receipt: 'Goods received',
  purchase_return: 'Returned to supplier',
  purchase_return_void: 'Supplier return reversed',
  challan: 'Delivery challan',
  challan_cancel: 'Delivery challan cancelled',
  adjustment: 'Adjustment'
}

function money(minor: number, ctx: CsvContext): string {
  return toDecimalString(minor, ctx.currency.minorUnits)
}

/** Tables, one after another, with a blank row between them. */
function sections(...tables: Table[]): Table {
  return tables.flatMap((table, index) => (index === 0 ? table : [[], ...table]))
}

export function salesCsvRows(report: SalesReport, ctx: CsvContext): Table {
  const m = (minor: number) => money(minor, ctx)
  const s = report.summary
  return sections(
    [
      [
        'Date',
        REPORT_METRICS.bills.label,
        REPORT_METRICS.grossSales.label,
        REPORT_METRICS.discounts.label,
        REPORT_METRICS.tax.label,
        REPORT_METRICS.billed.label,
        REPORT_METRICS.refunds.label,
        REPORT_METRICS.netSales.label
      ],
      ...report.days.map((d) => [
        d.date,
        d.billCount,
        m(d.grossMinor),
        m(d.discountMinor),
        m(d.taxMinor),
        m(d.billedMinor),
        m(d.refundsMinor),
        m(d.netSalesMinor)
      ]),
      [
        'Total',
        s.billCount,
        m(s.grossMinor),
        m(s.discountMinor),
        m(s.taxMinor),
        m(s.billedMinor),
        m(s.refundsMinor),
        m(s.netSalesMinor)
      ]
    ],
    [
      [
        'Payment method',
        REPORT_METRICS.collections.label,
        REPORT_METRICS.refundPayouts.label,
        REPORT_METRICS.netCollections.label
      ],
      ...s.payments.map((p) => [
        p.methodName,
        m(p.collectedMinor),
        m(p.refundedMinor),
        m(p.netMinor)
      ]),
      ['Total', m(s.collectedMinor), m(s.paidBackMinor), m(s.netCollectedMinor)]
    ],
    [
      ['Other figures', 'Count', 'Amount'],
      [REPORT_METRICS.soldOnCredit.label, '', m(s.soldOnCreditMinor)],
      [REPORT_METRICS.voided.label, s.voidedCount, m(s.voidedMinor)],
      [REPORT_METRICS.refundedTax.label, s.refundCount, m(s.refundedTaxMinor)],
      [REPORT_METRICS.averageBill.label, '', m(s.averageBillMinor)],
      [REPORT_METRICS.roundOff.label, '', m(s.roundOffMinor)]
    ]
  )
}

export function topProductsCsvRows(report: TopProductsReport, ctx: CsvContext): Table {
  return [
    [
      'Item',
      'SKU',
      'Unit',
      'Sold',
      'Returned',
      'Net quantity',
      'Sold value',
      'Returned value',
      'Net value'
    ],
    ...report.items.map((r) => [
      r.name,
      r.sku,
      r.unitCode,
      formatQuantity(r.soldMilli),
      formatQuantity(r.returnedMilli),
      formatQuantity(r.netMilli),
      money(r.soldValueMinor, ctx),
      money(r.returnedValueMinor, ctx),
      money(r.netValueMinor, ctx)
    ])
  ]
}

export function stockCsvRows(report: StockReport, ctx: CsvContext): Table {
  return sections(
    [
      [
        'Item',
        'SKU',
        'Category',
        'Unit',
        'In stock',
        'Low-stock level',
        'Cost each',
        'Value at cost',
        'Status'
      ],
      ...report.items.map((r) => [
        r.name,
        r.sku,
        r.categoryName,
        r.unitCode,
        formatQuantity(r.onHandMilli),
        r.reorderLevelMilli === null ? '' : formatQuantity(r.reorderLevelMilli),
        r.costPriceMinor === null ? '' : money(r.costPriceMinor, ctx),
        r.valueMinor === null ? '' : money(r.valueMinor, ctx),
        r.onHandMilli <= 0 ? 'Out of stock' : r.isLow ? 'Low stock' : 'OK'
      ]),
      ['Total', '', '', '', '', '', '', money(report.totals.valueMinor, ctx), '']
    ],
    [
      [
        'Category',
        'Items',
        'Low or out of stock',
        'Out of stock',
        'Value at cost',
        'No cost price'
      ],
      ...report.byCategory.map((c) => [
        c.label,
        c.itemCount,
        c.lowCount,
        c.outCount,
        money(c.valueMinor, ctx),
        c.itemsWithoutCost
      ])
    ]
  )
}

export function stockDetailCsvRows(report: StockDetailReport, ctx: CsvContext): Table {
  return [
    [
      'Item',
      'SKU',
      'Category',
      'Unit',
      'Opening',
      'In',
      'Out',
      'Closing',
      'Cost each',
      'Closing value'
    ],
    ...report.items.map((r) => [
      r.name,
      r.sku,
      r.categoryName,
      r.unitCode,
      formatQuantity(r.openingMilli),
      formatQuantity(r.inMilli),
      formatQuantity(r.outMilli),
      formatQuantity(r.closingMilli),
      r.costPriceMinor === null ? '' : money(r.costPriceMinor, ctx),
      r.closingValueMinor === null ? '' : money(r.closingValueMinor, ctx)
    ]),
    ['Total', '', '', '', '', '', '', '', '', money(report.totals.closingValueMinor, ctx)]
  ]
}

export function partyItemsCsvRows(report: PartyItemsReport, ctx: CsvContext): Table {
  return [
    [
      report.side === 'sales' ? 'Customer' : 'Supplier',
      'Item',
      'SKU',
      'Unit',
      'Quantity',
      'Amount'
    ],
    ...report.items.map((r) => [
      r.partyName,
      r.itemName,
      r.sku,
      r.unitCode,
      formatQuantity(r.quantityMilli),
      money(r.amountMinor, ctx)
    ]),
    ['Total', '', '', '', '', money(report.totalAmountMinor, ctx)]
  ]
}

export function movementsCsvRows(report: StockMovementsReport, ctx: CsvContext): Table {
  return [
    ['Date', 'Time', 'What happened', 'Item', 'SKU', 'Unit', 'Change', 'Document'],
    ...report.items.map((r) => [
      businessDateOf(r.occurredAt, ctx.timeZone),
      formatStoreTime(r.occurredAt, ctx.timeZone, 'time'),
      MOVEMENT_LABELS[r.movementType] ?? r.movementType,
      r.name,
      r.sku,
      r.unitCode,
      formatQuantity(r.quantityDeltaMilli),
      r.documentNumber
    ])
  ]
}

export function purchasesCsvRows(report: PurchasesReport, ctx: CsvContext): Table {
  return sections(
    [
      ['Supplier', 'Receipts', 'Before GST', 'GST', 'Round-off', 'Total'],
      ...report.bySupplier.map((r) => [
        r.supplierName,
        r.receiptCount,
        money(r.goodsMinor, ctx),
        money(r.gstMinor, ctx),
        money(r.roundOffMinor, ctx),
        money(r.totalMinor, ctx)
      ]),
      [
        'Total',
        report.receiptCount,
        money(report.goodsMinor, ctx),
        money(report.gstMinor, ctx),
        money(report.roundOffMinor, ctx),
        money(report.totalMinor, ctx)
      ]
    ],
    [
      [
        'Receipt',
        'Date',
        'Time',
        'Supplier',
        'Order',
        'Supplier bill',
        'Before GST',
        'GST',
        'Round-off',
        'Total'
      ],
      ...report.receipts.map((r) => [
        r.receiptNumber,
        businessDateOf(r.postedAt, ctx.timeZone),
        formatStoreTime(r.postedAt, ctx.timeZone, 'time'),
        r.supplierName,
        r.orderNumber ?? '',
        r.supplierInvoiceNumber ?? '',
        money(r.goodsMinor, ctx),
        money(r.gstMinor, ctx),
        money(r.roundOffMinor, ctx),
        money(r.totalMinor, ctx)
      ])
    ]
  )
}

export function expensesCsvRows(report: ExpensesReport, ctx: CsvContext): Table {
  return sections(
    [
      ['Category', 'Expenses', 'Total'],
      ...report.byCategory.map((r) => [r.name, r.count, money(r.totalMinor, ctx)]),
      ['Total', report.count, money(report.totalMinor, ctx)]
    ],
    [
      ['Paid by', 'Expenses', 'Total'],
      ...report.byMethod.map((r) => [r.methodName, r.count, money(r.totalMinor, ctx)]),
      ['Total', report.count, money(report.totalMinor, ctx)]
    ],
    [
      ['Not counted', 'Expenses', 'Amount'],
      ['Voided', report.voidedCount, money(report.voidedMinor, ctx)]
    ]
  )
}

/**
 * M16-15: returns by day, reason, goods, cashier and what became of the goods, then every
 * returned line. The summary row is the one on screen.
 */
export function returnsCsvRows(report: ReturnsReport, ctx: CsvContext): Table {
  const m = (minor: number) => money(minor, ctx)
  const s = report.summary
  const head = (first: string) => [
    first,
    'Returns',
    'Lines',
    REPORT_METRICS.returnsRefunded.label,
    REPORT_METRICS.goodsWrittenOff.label
  ]
  const groupRows = (rows: ReturnsReport['byReason']) =>
    rows.map((g) => [g.label, g.returnCount, g.lineCount, m(g.refundedMinor), m(g.writtenOffMinor)])
  return sections(
    [
      head('Date'),
      ...groupRows(report.days),
      ['Total', s.returnCount, s.lineCount, m(s.refundedMinor), m(s.writtenOffMinor)]
    ],
    [head('Reason'), ...groupRows(report.byReason)],
    [head('What became of the goods'), ...groupRows(report.byDisposition)],
    [head('Cashier'), ...groupRows(report.byCashier)],
    [
      [
        'Item',
        'SKU',
        'Unit',
        'Quantity',
        'Lines',
        REPORT_METRICS.returnsRefunded.label,
        REPORT_METRICS.goodsWrittenOff.label
      ],
      ...report.byProduct.map((p) => [
        p.description,
        p.sku,
        p.unitCode,
        formatQuantity(p.quantityMilli),
        p.lineCount,
        m(p.refundedMinor),
        m(p.writtenOffMinor)
      ])
    ],
    [
      [
        'Return',
        'Date and time',
        'Invoice',
        'Cashier',
        'Item',
        'SKU',
        'Unit',
        'Quantity',
        'Goods',
        'Reason',
        REPORT_METRICS.returnsRefunded.label
      ],
      ...report.lines.map((l) => [
        l.returnNumber,
        formatStoreTime(l.returnedAt, ctx.timeZone),
        l.invoiceNumber ?? 'No invoice',
        l.cashierName,
        l.description,
        l.sku,
        l.unitCode,
        formatQuantity(l.quantityMilli),
        RETURN_DISPOSITION_LABELS[l.disposition],
        l.reasonName ?? 'Not recorded',
        m(l.valueMinor)
      ])
    ]
  )
}

/** M17-16: customers to remind, for a phone list or a spreadsheet. */
export function creditRemindersCsvRows(report: CreditRemindersReport, ctx: CsvContext): Table {
  return [
    [
      'Customer',
      'Phone',
      'Email',
      'Owes',
      `Owed for more than ${report.olderThanDays} days`,
      'Last repayment',
      'Last sale on account'
    ],
    ...report.items.map((r) => [
      r.name,
      r.phone ?? '',
      r.email ?? '',
      money(r.balanceMinor, ctx),
      money(r.olderMinor, ctx),
      r.lastRepaymentOn ?? '',
      r.lastSaleOnAccountOn ?? ''
    ]),
    ['Total', '', '', money(report.totalOwedMinor, ctx), money(report.totalOlderMinor, ctx), '', '']
  ]
}

const AGEING_HEADERS = AGEING_BUCKETS.map((b) => b.label)

function ageingCells(ageing: Ageing, ctx: CsvContext): string[] {
  return AGEING_BUCKETS.map((b) => money(ageing[b.key], ctx))
}

/** M19-10: who owes the store money, and how old it is. */
export function receivablesCsvRows(report: ReceivablesReport, ctx: CsvContext): Table {
  return [
    ['Customer', 'Phone', 'Owes', ...AGEING_HEADERS, 'Last repayment'],
    ...report.items.map((r) => [
      r.name,
      r.phone ?? '',
      money(r.balanceMinor, ctx),
      ...ageingCells(r.ageing, ctx),
      r.lastRepaymentOn ?? ''
    ]),
    ['Total', '', money(report.totalOwedMinor, ctx), ...ageingCells(report.ageing, ctx), '']
  ]
}

/** M19-11: whom the store owes, how old it is, what is overdue and what is due this week. */
export function payablesCsvRows(report: PayablesReport, ctx: CsvContext): Table {
  return [
    ['Supplier', 'We owe', ...AGEING_HEADERS, 'Overdue', 'Due this week'],
    ...report.items.map((r) => [
      r.name,
      money(r.balanceMinor, ctx),
      ...ageingCells(r.ageing, ctx),
      money(r.overdueMinor, ctx),
      money(r.dueThisWeekMinor, ctx)
    ]),
    [
      'Total',
      money(report.totalOwedMinor, ctx),
      ...ageingCells(report.ageing, ctx),
      money(report.overdueMinor, ctx),
      money(report.dueThisWeekMinor, ctx)
    ]
  ]
}

/** M19-12: sales before tax, cost of goods sold, profit and margin, by day, item and category. */
export function profitCsvRows(report: ProfitReport, ctx: CsvContext): Table {
  const m = (minor: number) => money(minor, ctx)
  const margin = (bp: number | null) => (bp === null ? '' : (bp / 100).toFixed(2))
  const head = (first: string) => [
    first,
    REPORT_METRICS.profitRevenue.label,
    REPORT_METRICS.costOfGoods.label,
    REPORT_METRICS.profit.label,
    'Margin %',
    REPORT_METRICS.noCostSales.label
  ]
  const row = (label: string, f: ProfitReport['summary']) => [
    label,
    m(f.revenueMinor),
    m(f.costMinor),
    m(f.profitMinor),
    margin(f.marginBp),
    m(f.uncostedRevenueMinor)
  ]
  return sections(
    [head('Date'), ...report.days.map((g) => row(g.label, g)), row('Total', report.summary)],
    [head('Category'), ...report.byCategory.map((g) => row(g.label, g))],
    [head('Item'), ...report.byProduct.map((g) => row(g.label, g))],
    [head('Bill'), ...report.byBill.map((g) => row(g.label, g))]
  )
}

const BREAKDOWN_FIRST = { cashier: 'Cashier', category: 'Category', customer: 'Customer' } as const

/** M19-14: the period's sales by cashier, category or customer, with a Total row equal to the sales report. */
export function salesBreakdownCsvRows(report: SalesBreakdownReport, ctx: CsvContext): Table {
  const m = (minor: number) => money(minor, ctx)
  const byCategory = report.by === 'category'
  const row = (label: string, r: SalesBreakdownReport['totals']) => [
    label,
    r.billCount,
    m(r.grossMinor),
    m(r.discountMinor),
    m(r.taxMinor),
    m(r.billedMinor),
    m(r.refundsMinor),
    m(r.netSalesMinor),
    r.soldOnCreditMinor === null ? '' : m(r.soldOnCreditMinor)
  ]
  return [
    [
      BREAKDOWN_FIRST[report.by],
      REPORT_METRICS.bills.label,
      REPORT_METRICS.grossSales.label,
      REPORT_METRICS.discounts.label,
      REPORT_METRICS.tax.label,
      REPORT_METRICS.billed.label,
      REPORT_METRICS.refunds.label,
      REPORT_METRICS.netSales.label,
      REPORT_METRICS.soldOnCredit.label
    ],
    ...report.rows.map((r) => row(r.label, r)),
    ...(byCategory
      ? [
          [
            'Round-off (belongs to whole bills)',
            '',
            '',
            '',
            '',
            m(report.unallocatedRoundOffMinor),
            '',
            m(report.unallocatedRoundOffMinor),
            ''
          ]
        ]
      : []),
    row('Total', report.totals)
  ]
}

const DEVICE_STATUS_LABELS: Record<SerialStatusCode, string> = {
  IN_STOCK: 'In stock',
  SOLD: 'Sold',
  FAULTY: 'Faulty (set aside)',
  WRITTEN_OFF: 'Written off',
  WITH_SUPPLIER: 'Sent back to the supplier',
  REPLACED: 'Replaced under warranty'
}

/** M19-16: one row for each device, with when and from whom it came in. */
export function devicesInStockCsvRows(items: readonly DeviceStockRow[], ctx: CsvContext): Table {
  return [
    [
      'Product',
      'Variant',
      'SKU',
      'Serial number',
      'Second IMEI',
      'Status',
      'No real serial number yet',
      'Received on',
      'Supplier',
      'Goods receipt',
      'In this status since'
    ],
    ...items.map((r) => [
      r.productName,
      r.variantName ?? '',
      r.sku,
      r.serialPrimary,
      r.serialSecondary ?? '',
      DEVICE_STATUS_LABELS[r.status],
      r.isPlaceholder ? 'Yes' : '',
      r.receivedAt === null ? '' : businessDateOf(r.receivedAt, ctx.timeZone),
      r.supplierName ?? '',
      r.receiptNumber ?? '',
      businessDateOf(r.statusAt, ctx.timeZone)
    ])
  ]
}

/** M19-17: warranties ending within the chosen days, soonest first. */
export function warrantyCsvRows(report: WarrantyReport, ctx: CsvContext): Table {
  return [
    [
      'Warranty ends',
      'Days left',
      'Product',
      'Variant',
      'Serial number',
      'Second IMEI',
      'Invoice',
      'Sold on',
      'Customer',
      'Phone',
      'Warranty (months)'
    ],
    ...report.items.map((r) => [
      r.endsOn,
      r.daysLeft,
      r.productName,
      r.variantName ?? '',
      r.serialPrimary,
      r.serialSecondary ?? '',
      r.invoiceNumber,
      businessDateOf(r.soldAt, ctx.timeZone),
      r.customerName ?? '',
      r.customerPhone ?? '',
      r.warrantyMonths
    ])
  ]
}

const CLAIM_STATUS_LABELS: Record<WarrantyClaimStatus, string> = {
  OPEN: 'Open',
  SENT: 'With the service centre',
  REPAIRED: 'Repaired, to hand back',
  REPLACED: 'Replaced, to hand back',
  REJECTED: 'Rejected, to hand back',
  HANDED_BACK: 'Handed back',
  CANCELLED: 'Cancelled'
}

/** M19-20: the warranty claims not yet finished, oldest first. */
export function openClaimsCsvRows(report: OpenClaimsReport): Table {
  return [
    [
      'Claim',
      'Opened on',
      'Days open',
      'Status',
      'Out of warranty',
      'Product',
      'Variant',
      'Serial number',
      'Second IMEI',
      'Invoice',
      'Customer',
      'Phone',
      'Problem',
      'Service centre'
    ],
    ...report.items.map((r) => [
      r.claimNumber,
      r.openedOn,
      r.daysOpen,
      CLAIM_STATUS_LABELS[r.status],
      r.outOfWarranty ? 'Yes' : 'No',
      r.productName,
      r.variantName ?? '',
      r.serialPrimary,
      r.serialSecondary ?? '',
      r.invoiceNumber,
      r.customerName ?? '',
      r.customerPhone ?? '',
      r.problem,
      r.serviceCentre ?? ''
    ])
  ]
}

/** M19-18: one row for each device sold in the period. */
export function devicesSoldCsvRows(items: readonly DeviceSoldRow[], ctx: CsvContext): Table {
  return [
    [
      'Date',
      'Time',
      'Invoice',
      'Product',
      'Variant',
      'Serial number',
      'Second IMEI',
      'No real serial number yet',
      'Customer',
      'Phone',
      'Warranty ends',
      'Came back'
    ],
    ...items.map((r) => [
      businessDateOf(r.soldAt, ctx.timeZone),
      formatStoreTime(r.soldAt, ctx.timeZone, 'time'),
      r.invoiceNumber,
      r.productName,
      r.variantName ?? '',
      r.serialPrimary,
      r.serialSecondary ?? '',
      r.isPlaceholder ? 'Yes' : '',
      r.customerName ?? '',
      r.customerPhone ?? '',
      r.warrantyEndsOn ?? '',
      r.returned ? 'Yes' : ''
    ])
  ]
}

/** M19-22: the open sale orders and delivery challans, then what is pending item by item. */
const DAY_BOOK_KINDS: Record<string, string> = {
  sale: 'Bill',
  return: 'Customer return',
  repayment: 'Repayment received',
  supplier_payment: 'Supplier payment',
  expense: 'Expense'
}

/** M19-21: the day book, one row per document, with money in and money out. */
export function dayBookCsvRows(report: DayBookReport, ctx: CsvContext): Table {
  const m = (minor: number) => money(minor, ctx)
  return [
    ['Date', 'Time', 'Type', 'Number', 'Name', 'Bill amount', 'Money in', 'Money out', 'Note'],
    ...report.rows.map((r) => [
      businessDateOf(r.at, ctx.timeZone),
      formatStoreTime(r.at, ctx.timeZone, 'time'),
      DAY_BOOK_KINDS[r.kind] ?? r.kind,
      r.number,
      r.party,
      r.billMinor === null ? '' : m(r.billMinor),
      m(r.inMinor),
      m(r.outMinor),
      r.note ?? ''
    ]),
    ['Total', '', '', '', '', '', m(report.inMinor), m(report.outMinor), '']
  ]
}

/** M19-24: profit and loss: sales, cost, profit, each expense category and what is left. */
export function profitAndLossCsvRows(report: ProfitAndLossReport, ctx: CsvContext): Table {
  const m = (minor: number) => money(minor, ctx)
  return [
    ['Profit and loss', 'Amount'],
    ['Sales before tax', m(report.salesMinor)],
    ['Of which, sales with no cost price (not in profit)', m(report.uncostedSalesMinor)],
    ['Cost of goods sold', m(report.costMinor)],
    ['Gross profit', m(report.grossProfitMinor)],
    ...report.expenses.map((e) => [`Expenses: ${e.name}`, m(-e.totalMinor)]),
    ['Total expenses', m(-report.expensesMinor)],
    ['Net profit', m(report.netProfitMinor)]
  ]
}

/** M19-25: discount by customer and by item. */
export function discountsCsvRows(report: DiscountReport, ctx: CsvContext): Table {
  const head = (first: string) => [first, 'Bills', 'Before discount', 'Discount', 'Discount %']
  const row = (r: DiscountReport['totals']) => [
    r.label,
    r.billCount,
    money(r.grossMinor, ctx),
    money(r.discountMinor, ctx),
    r.discountBp === null ? '' : (r.discountBp / 100).toFixed(1)
  ]
  return sections(
    [head('Total'), row(report.totals)],
    [head('Customer'), ...report.byCustomer.map(row)],
    [head('Item'), ...report.byItem.map(row)]
  )
}

export function openDocumentsCsvRows(report: OpenDocumentsReport, ctx: CsvContext): Table {
  return sections(
    [
      [
        'Document',
        'Type',
        'Customer',
        'Date',
        'Due on',
        'Days overdue',
        'Status',
        'Lines still to invoice',
        'Total',
        'Advance held'
      ],
      ...report.items.map((r) => [
        r.documentNumber,
        r.kind === 'sale_order' ? 'Sale order' : 'Delivery challan',
        r.customerName,
        r.issuedOn,
        r.dueOn ?? '',
        r.daysOverdue,
        r.status === 'partial' ? 'Part invoiced' : 'Open',
        r.pendingLines,
        money(r.totalMinor, ctx),
        money(r.advanceMinor, ctx)
      ])
    ],
    [
      ['Item', 'SKU', 'Unit', 'On open orders', 'Out on challans', 'In stock', 'Short by'],
      ...report.pending.map((r) => [
        r.name,
        r.sku,
        r.unitCode,
        formatQuantity(r.orderedPendingMilli),
        formatQuantity(r.challanPendingMilli),
        r.onHandMilli === null ? '' : formatQuantity(r.onHandMilli),
        r.shortMilli > 0 ? formatQuantity(r.shortMilli) : ''
      ])
    ]
  )
}
