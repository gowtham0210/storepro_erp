import type {
  GstSummary,
  SalesByHourReport,
  CreditRemindersReport,
  DailySalesRow,
  CollectionRow,
  CollectionsReport,
  ExpensesReport,
  DayBookReport,
  DiscountReport,
  ProfitAndLossReport,
  DiscountRow,
  OpenDocumentsReport,
  PartyItemsFilter,
  PartyItemsReport,
  PayablesReport,
  ProfitFigures,
  SaleProfit,
  ProfitGroup,
  ProfitReport,
  ReceivablesReport,
  SalesBreakdownDimension,
  SalesBreakdownReport,
  SalesBreakdownRow,
  ReportExportRequest,
  ReportExportResult,
  ReturnsReport,
  ReturnsReportFilter,
  ReturnsReportGroup,
  ReturnsReportProduct,
  PurchasesReport,
  PurchasesReportFilter,
  PurchaseSupplierRow,
  StockDetailFilter,
  StockDetailReport,
  StockMovementsFilter,
  StockMovementsReport,
  StockReport,
  StockReportFilter,
  PaymentTotal,
  SalesReport,
  SalesSummary,
  TopProductRank,
  TopProductsReport
} from '@shared/ipc/contract'
import { renderReportPageHtml } from '@shared/reportPages'
import { AppError } from '@shared/ipc/errors'
import { buildReportWorkbook } from './reportWorkbook'
import { toCsv, type CsvCell } from '@shared/csv'
import {
  creditRemindersCsvRows,
  expensesCsvRows,
  movementsCsvRows,
  dayBookCsvRows,
  discountsCsvRows,
  profitAndLossCsvRows,
  openDocumentsCsvRows,
  partyItemsCsvRows,
  payablesCsvRows,
  profitCsvRows,
  purchasesCsvRows,
  salesBreakdownCsvRows,
  receivablesCsvRows,
  returnsCsvRows,
  salesCsvRows,
  stockCsvRows,
  stockDetailCsvRows,
  topProductsCsvRows,
  type CsvContext
} from '@shared/reportCsv'
import { addAgeing, ageEntries, ageingTotal, dueThisWeekEnd, emptyAgeing } from '@shared/ageing'
import { averageBill, marginBp } from '@shared/reports'
import { buildGstWorkbook, gstNotes, type GstWorkbookInput } from './gst/gstWorkbook'
import { isRegistered, purchaseTax, purchaseTotals, sumTax, type TaxAmounts } from './gst/gstReport'
import { placeOfSupply } from '@shared/gst'
import {
  addDays,
  businessDateOf,
  businessDayRange,
  hourOf,
  startOfBusinessDay
} from '@shared/storeTime'
import type { AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import type { Clock } from '../lib/clock'
import type { FileSaver } from './fileSaver'
import type { StoreRepository } from '../store/storeRepository'
import type {
  MethodMoney,
  ProfitLine,
  ReportRepository,
  ReturnLineFigures
} from './reportRepository'
import { RETURN_DISPOSITION_LABELS } from '@shared/returns'

function purchasesSummary(bySupplier: PurchaseSupplierRow[]): {
  receiptCount: number
  goodsMinor: number
  gstMinor: number
  roundOffMinor: number
  totalMinor: number
} {
  return bySupplier.reduce(
    (acc, row) => ({
      receiptCount: acc.receiptCount + row.receiptCount,
      goodsMinor: acc.goodsMinor + row.goodsMinor,
      gstMinor: acc.gstMinor + row.gstMinor,
      roundOffMinor: acc.roundOffMinor + row.roundOffMinor,
      totalMinor: acc.totalMinor + row.totalMinor
    }),
    { receiptCount: 0, goodsMinor: 0, gstMinor: 0, roundOffMinor: 0, totalMinor: 0 }
  )
}

export interface ReportServiceDeps {
  reports: ReportRepository
  store: StoreRepository
  audit: AuditLog
  clock: Clock
  files: FileSaver
  /** M19-16 to M19-18: the Electronics module's device reports; absent without it. */
  devices?: DeviceReportHooks | undefined
  /** M19-22: the open sale orders and delivery challans. */
  documents?: { openReport(actor: Actor): OpenDocumentsReport } | undefined
  /** M19-26: saves a finished A4 page as a PDF, asking where. Absent: the PDF is not offered. */
  pages?:
    | {
        savePdf(html: string, name: string): Promise<string | null>
      }
    | undefined
}

/**
 * The device reports can be saved as CSV like any other, but their data belongs to the
 * Electronics module, so the core report service asks it for the table. It refuses while
 * the module is off.
 */
export interface DeviceReportHooks {
  exportDevices(
    actor: Actor,
    request: Extract<
      ReportExportRequest,
      { report: 'devices-in-stock' | 'warranty' | 'devices-sold' | 'open-claims' }
    >,
    ctx: CsvContext
  ): {
    fileName: string
    rows: CsvCell[][]
    dataRows: number
    period: string | undefined
  }
}

/** The most rows one export will gather; a longer period must be split. */
export const MAX_EXPORT_ROWS = 500_000

const EXPORT_LABELS: Record<ReportExportRequest['report'], string> = {
  sales: 'Sales',
  'top-products': 'Top items',
  stock: 'Stock',
  'stock-detail': 'Stock detail',
  'party-items': 'Items by party',
  'stock-movements': 'Stock movements',
  purchases: 'Purchases',
  expenses: 'Expenses',
  'credit-reminders': 'Credit reminders',
  returns: 'Returns',
  receivables: 'Receivables',
  profit: 'Profit and margin',
  discounts: 'Discounts',
  'day-book': 'Day book',
  'profit-and-loss': 'Profit and loss',
  'sales-by': 'Sales breakdown',
  payables: 'Payables',
  'devices-in-stock': 'Devices in stock',
  warranty: 'Warranty',
  'open-claims': 'Open warranty claims',
  'open-documents': 'Open orders and challans',
  'devices-sold': 'Devices sold'
}

const DEFAULT_TOP_PRODUCTS = 20
const DEFAULT_PAGE_SIZE = 100

/**
 * Reports and the dashboard (M19). Read-only: each report reads finalised
 * transactions through the ledger views and the store's day boundaries, and
 * never writes. What each figure means is defined in `src/shared/reports.ts`.
 */
export class ReportService {
  constructor(private readonly deps: ReportServiceDeps) {}

  /** M19-03, M19-04: the sales figures for a period, in total and for each day. */
  sales(actor: Actor, range: { from: string; to: string }): SalesReport {
    assertCan(actor, 'report.view')
    const timeZone = this.timeZone()
    const { from, to } = businessDayRange(range.from, range.to, timeZone)
    const { reports } = this.deps

    const totals = reports.salesTotals(from, to)
    const returns = reports.returnFigures(from, to)
    const refundsMinor = returns.reduce((sum, r) => sum + r.refundDueMinor, 0)
    const refundedTaxMinor = returns.reduce((sum, r) => sum + r.taxMinor, 0)
    // M17-07: "On account" is money still to come, not money collected.
    const collections = reports.collections(from, to)
    const payments = this.paymentTotals(
      collections.filter((money) => money.kind !== 'credit'),
      reports.refundPayouts(from, to).filter((money) => money.kind !== 'credit')
    )

    const summary: SalesSummary = {
      billCount: totals.billCount,
      grossMinor: totals.grossMinor,
      discountMinor: totals.discountMinor,
      taxMinor: totals.taxMinor,
      roundOffMinor: totals.roundOffMinor,
      billedMinor: totals.billedMinor,
      averageBillMinor: averageBill(totals.billedMinor, totals.billCount),
      refundCount: returns.length,
      refundsMinor,
      refundedTaxMinor,
      netSalesMinor: totals.billedMinor - refundsMinor,
      voidedCount: totals.voidedCount,
      voidedMinor: totals.voidedMinor,
      payments,
      collectedMinor: payments.reduce((sum, p) => sum + p.collectedMinor, 0),
      paidBackMinor: payments.reduce((sum, p) => sum + p.refundedMinor, 0),
      netCollectedMinor: payments.reduce((sum, p) => sum + p.netMinor, 0),
      soldOnCreditMinor: collections
        .filter((money) => money.kind === 'credit')
        .reduce((sum, money) => sum + money.amountMinor, 0)
    }

    // One row for every date, so a quiet day shows as zeros instead of vanishing.
    const days = new Map<string, DailySalesRow>()
    for (let date = range.from; date <= range.to; date = addDays(date, 1)) {
      days.set(date, {
        date,
        billCount: 0,
        grossMinor: 0,
        discountMinor: 0,
        taxMinor: 0,
        billedMinor: 0,
        refundsMinor: 0,
        netSalesMinor: 0
      })
    }
    for (const sale of reports.saleFigures(from, to)) {
      const row = days.get(businessDateOf(sale.completedAt, timeZone))
      if (!row) continue
      row.billCount += 1
      row.grossMinor += sale.grossMinor
      row.discountMinor += sale.discountMinor
      row.taxMinor += sale.taxMinor
      row.billedMinor += sale.billedMinor
    }
    for (const ret of returns) {
      const row = days.get(businessDateOf(ret.returnedAt, timeZone))
      if (row) row.refundsMinor += ret.refundDueMinor
    }
    for (const row of days.values()) row.netSalesMinor = row.billedMinor - row.refundsMinor

    return { from: range.from, to: range.to, summary, days: [...days.values()] }
  }

  /** M19-05: top-selling items by quantity or by value. */
  topProducts(
    actor: Actor,
    input: { from: string; to: string; rankBy: TopProductRank; limit?: number | undefined }
  ): TopProductsReport {
    assertCan(actor, 'report.view')
    const { from, to } = businessDayRange(input.from, input.to, this.timeZone())
    return {
      from: input.from,
      to: input.to,
      rankBy: input.rankBy,
      items: this.deps.reports.topProducts(
        from,
        to,
        input.rankBy,
        input.limit ?? DEFAULT_TOP_PRODUCTS
      )
    }
  }

  /** M19-06: stock on hand and what it is worth at cost, with the low and out-of-stock counts. */
  stock(actor: Actor, filter: StockReportFilter = {}): StockReport {
    assertCan(actor, 'report.view')
    return this.deps.reports.stock({
      ...filter,
      offset: filter.offset ?? 0,
      limit: filter.limit ?? DEFAULT_PAGE_SIZE
    })
  }

  /** Opening, in, out and closing stock for tracked items over a period, valued at current cost. */
  stockDetail(actor: Actor, filter: StockDetailFilter): StockDetailReport {
    assertCan(actor, 'report.view')
    const { from, to } = businessDayRange(filter.from, filter.to, this.timeZone())
    const result = this.deps.reports.stockDetail(from, to, {
      search: filter.search,
      categoryId: filter.categoryId,
      movedOnly: filter.movedOnly,
      offset: filter.offset ?? 0,
      limit: filter.limit ?? DEFAULT_PAGE_SIZE
    })
    return { from: filter.from, to: filter.to, ...result }
  }

  /** Items sold to each customer (net of returns) or bought from each supplier in the period. */
  partyItems(actor: Actor, filter: PartyItemsFilter): PartyItemsReport {
    assertCan(actor, 'report.view')
    const { from, to } = businessDayRange(filter.from, filter.to, this.timeZone())
    const result = this.deps.reports.partyItems(filter.side, from, to, {
      partySearch: filter.partySearch,
      itemSearch: filter.itemSearch,
      offset: filter.offset ?? 0,
      limit: filter.limit ?? DEFAULT_PAGE_SIZE
    })
    return { side: filter.side, from: filter.from, to: filter.to, ...result }
  }

  /** M19-06: every stock movement in the period, across all items. */
  stockMovements(actor: Actor, filter: StockMovementsFilter): StockMovementsReport {
    assertCan(actor, 'report.view')
    const { from, to } = businessDayRange(filter.from, filter.to, this.timeZone())
    const page = this.deps.reports.stockMovements(from, to, {
      movementType: filter.movementType,
      offset: filter.offset ?? 0,
      limit: filter.limit ?? DEFAULT_PAGE_SIZE
    })
    return { from: filter.from, to: filter.to, ...page }
  }

  /**
   * M16-15: what came back in the period, by day, reason, goods, cashier and what became of the
   * goods, with the value refunded and the value of goods written off. Counts returns on invoices
   * and returns without one; a refund counts on the day of the return.
   */
  returns(actor: Actor, filter: ReturnsReportFilter): ReturnsReport {
    assertCan(actor, 'report.view')
    const timeZone = this.timeZone()
    const { from, to } = businessDayRange(filter.from, filter.to, timeZone)
    const lines = this.deps.reports.returnLines(from, to)
    return this.returnsReport(filter, lines, timeZone, {
      offset: filter.offset ?? 0,
      limit: filter.limit ?? DEFAULT_PAGE_SIZE
    })
  }

  private returnsReport(
    range: { from: string; to: string },
    lines: ReturnLineFigures[],
    timeZone: string,
    page: { offset: number; limit: number }
  ): ReturnsReport {
    const group = (keyOf: (l: ReturnLineFigures) => [string, string]): ReturnsReportGroup[] => {
      const rows = new Map<string, ReturnsReportGroup & { numbers: Set<string> }>()
      for (const line of lines) {
        const [key, label] = keyOf(line)
        let row = rows.get(key)
        if (!row) {
          row = {
            key,
            label,
            returnCount: 0,
            lineCount: 0,
            refundedMinor: 0,
            writtenOffMinor: 0,
            numbers: new Set()
          }
          rows.set(key, row)
        }
        row.numbers.add(line.returnNumber)
        row.lineCount += 1
        row.refundedMinor += line.valueMinor
        if (line.disposition === 'write_off') row.writtenOffMinor += line.valueMinor
      }
      return [...rows.values()].map(({ numbers, ...row }) => ({
        ...row,
        returnCount: numbers.size
      }))
    }
    const byValue = (a: { refundedMinor: number; label?: string }, b: typeof a) =>
      b.refundedMinor - a.refundedMinor || (a.label ?? '').localeCompare(b.label ?? '')

    // One row for every date, so a quiet day shows as zeros instead of vanishing.
    const found = new Map(
      group((l) => [
        businessDateOf(l.returnedAt, timeZone),
        businessDateOf(l.returnedAt, timeZone)
      ]).map((g) => [g.key, g])
    )
    const days: ReturnsReportGroup[] = []
    for (let date = range.from; date <= range.to; date = addDays(date, 1)) {
      days.push(
        found.get(date) ?? {
          key: date,
          label: date,
          returnCount: 0,
          lineCount: 0,
          refundedMinor: 0,
          writtenOffMinor: 0
        }
      )
    }

    const products = new Map<number, ReturnsReportProduct>()
    for (const line of lines) {
      let row = products.get(line.variantId)
      if (!row) {
        row = {
          variantId: line.variantId,
          description: line.description,
          sku: line.sku,
          unitCode: line.unitCode,
          quantityMilli: 0,
          lineCount: 0,
          refundedMinor: 0,
          writtenOffMinor: 0
        }
        products.set(line.variantId, row)
      }
      row.quantityMilli += line.quantityMilli
      row.lineCount += 1
      row.refundedMinor += line.valueMinor
      if (line.disposition === 'write_off') row.writtenOffMinor += line.valueMinor
    }

    const valueOf = (disposition: ReturnLineFigures['disposition']): number =>
      lines.filter((l) => l.disposition === disposition).reduce((sum, l) => sum + l.valueMinor, 0)
    const newestFirst = [...lines].reverse()
    return {
      from: range.from,
      to: range.to,
      summary: {
        returnCount: new Set(lines.map((l) => l.returnNumber)).size,
        withoutInvoiceCount: new Set(
          lines.filter((l) => l.withoutInvoice).map((l) => l.returnNumber)
        ).size,
        lineCount: lines.length,
        refundedMinor: lines.reduce((sum, l) => sum + l.valueMinor, 0),
        restockedMinor: valueOf('restock'),
        quarantinedMinor: valueOf('quarantine'),
        writtenOffMinor: valueOf('write_off')
      },
      days,
      byReason: group((l) => [l.reasonCode ?? '', l.reasonName ?? 'Not recorded']).sort(byValue),
      byDisposition: group((l) => [l.disposition, RETURN_DISPOSITION_LABELS[l.disposition]]).sort(
        byValue
      ),
      byCashier: group((l) => [String(l.userId), l.cashierName]).sort(byValue),
      byProduct: [...products.values()].sort(
        (a, b) => b.refundedMinor - a.refundedMinor || a.description.localeCompare(b.description)
      ),
      lines: newestFirst.slice(page.offset, page.offset + page.limit).map((l) => ({
        returnNumber: l.returnNumber,
        returnedAt: l.returnedAt,
        invoiceNumber: l.invoiceNumber,
        cashierName: l.cashierName,
        description: l.description,
        sku: l.sku,
        unitCode: l.unitCode,
        quantityMilli: l.quantityMilli,
        disposition: l.disposition,
        reasonName: l.reasonName,
        valueMinor: l.valueMinor
      })),
      total: lines.length
    }
  }

  /** M19-07: posted goods receipts in the period, by supplier and one by one. */
  purchases(actor: Actor, filter: PurchasesReportFilter): PurchasesReport {
    assertCan(actor, 'report.view')
    const { from, to } = businessDayRange(filter.from, filter.to, this.timeZone())
    const { reports } = this.deps
    const bySupplier = reports.purchasesBySupplier(from, to, filter.supplierId)
    return {
      from: filter.from,
      to: filter.to,
      ...purchasesSummary(bySupplier),
      bySupplier,
      receipts: reports.purchaseReceipts(from, to, {
        supplierId: filter.supplierId,
        offset: filter.offset ?? 0,
        limit: filter.limit ?? DEFAULT_PAGE_SIZE
      })
    }
  }

  /** M19-08: expenses dated in the period, by category and by how they were paid. */
  expenses(actor: Actor, range: { from: string; to: string }): ExpensesReport {
    assertCan(actor, 'report.view')
    // Expenses carry a business date, not an instant, so no time zone conversion is needed.
    return {
      from: range.from,
      to: range.to,
      ...this.deps.reports.expenseTotals(range.from, range.to)
    }
  }

  /**
   * M22-03: save a report as a CSV file. The file is built from the same report
   * the screen shows (all of it, not just the page on screen), so its figures
   * reconcile with what was seen. The person chooses where it goes; cancelling
   * the dialog writes nothing and is not an error.
   */
  /**
   * M17-16: customers who have owed money for longer than `olderThanDays`,
   * most overdue first, with phone numbers, for reminding them. Nothing is
   * sent; the list can be saved as CSV.
   */
  creditReminders(
    actor: Actor,
    { olderThanDays }: { olderThanDays: number }
  ): CreditRemindersReport {
    assertCan(actor, 'report.view')
    assertCan(actor, 'customer.view')
    const timeZone = this.timeZone()
    const asOf = businessDateOf(this.deps.clock.now(), timeZone)
    const since = startOfBusinessDay(addDays(asOf, -olderThanDays), timeZone)
    const items = this.deps.reports
      .creditReminders(since)
      .map((row) => ({
        customerId: row.customerId,
        name: row.name,
        phone: row.phone,
        email: row.email,
        balanceMinor: row.balanceMinor,
        olderMinor: Math.max(0, row.balanceMinor - row.recentMinor),
        lastRepaymentOn:
          row.lastRepaymentAt === null ? null : businessDateOf(row.lastRepaymentAt, timeZone),
        lastSaleOnAccountOn:
          row.lastSaleAt === null ? null : businessDateOf(row.lastSaleAt, timeZone)
      }))
      .filter((row) => row.olderMinor > 0)
      .sort((a, b) => b.olderMinor - a.olderMinor || a.name.localeCompare(b.name))
    return {
      olderThanDays,
      asOf,
      items,
      totalOwedMinor: items.reduce((sum, r) => sum + r.balanceMinor, 0),
      totalOlderMinor: items.reduce((sum, r) => sum + r.olderMinor, 0)
    }
  }

  /**
   * M19-14: the period's sales split by cashier, category or customer, so each split adds up to
   * the sales report. Refunds are counted for the cashier who processed the return, the customer
   * of the bill it came off, and the category of the goods that came back.
   */
  salesBy(
    actor: Actor,
    filter: { by: SalesBreakdownDimension; from: string; to: string }
  ): SalesBreakdownReport {
    assertCan(actor, 'report.view')
    // Customer names are customer records.
    if (filter.by === 'customer') assertCan(actor, 'customer.view')
    const timeZone = this.timeZone()
    const { from, to } = businessDayRange(filter.from, filter.to, timeZone)
    const { reports } = this.deps
    const rows = new Map<number, SalesBreakdownRow>()
    const row = (key: number, label: string): SalesBreakdownRow => {
      let entry = rows.get(key)
      if (!entry) {
        entry = {
          key,
          label,
          billCount: 0,
          grossMinor: 0,
          discountMinor: 0,
          taxMinor: 0,
          billedMinor: 0,
          refundsMinor: 0,
          netSalesMinor: 0,
          soldOnCreditMinor: filter.by === 'category' ? null : 0
        }
        rows.set(key, entry)
      }
      return entry
    }
    for (const sale of reports.salesBreakdown(filter.by, from, to)) {
      const entry = row(sale.key, sale.label)
      entry.billCount = sale.billCount
      entry.grossMinor = sale.grossMinor
      entry.discountMinor = sale.discountMinor
      entry.taxMinor = sale.taxMinor
      entry.billedMinor = sale.billedMinor
      if (entry.soldOnCreditMinor !== null) entry.soldOnCreditMinor = sale.soldOnCreditMinor
    }
    for (const refund of reports.refundsBreakdown(filter.by, from, to)) {
      row(refund.key, refund.label).refundsMinor = refund.amountMinor
    }
    const sorted = [...rows.values()]
      .map((entry) => ({ ...entry, netSalesMinor: entry.billedMinor - entry.refundsMinor }))
      .sort(
        (a, b) =>
          b.netSalesMinor - a.netSalesMinor ||
          b.billedMinor - a.billedMinor ||
          a.label.localeCompare(b.label)
      )
    const sum = (pick: (r: SalesBreakdownRow) => number) =>
      sorted.reduce((total, r) => total + pick(r), 0)
    // Round-off belongs to a whole bill, so a category report shows it on its own.
    const unallocatedRoundOffMinor =
      filter.by === 'category' ? reports.salesTotals(from, to).roundOffMinor : 0
    const billedMinor = sum((r) => r.billedMinor) + unallocatedRoundOffMinor
    const refundsMinor = sum((r) => r.refundsMinor)
    return {
      from: filter.from,
      to: filter.to,
      by: filter.by,
      rows: sorted,
      totals: {
        // A bill with two categories is one bill, so the true count comes from the sales report.
        billCount:
          filter.by === 'category'
            ? reports.salesTotals(from, to).billCount
            : sum((r) => r.billCount),
        grossMinor: sum((r) => r.grossMinor),
        discountMinor: sum((r) => r.discountMinor),
        taxMinor: sum((r) => r.taxMinor),
        billedMinor,
        refundsMinor,
        netSalesMinor: billedMinor - refundsMinor,
        soldOnCreditMinor: filter.by === 'category' ? null : sum((r) => r.soldOnCreditMinor ?? 0)
      },
      unallocatedRoundOffMinor
    }
  }

  /**
   * M19-13: the money that came in during the period, with customers' repayments
   * kept apart from payments on bills (and never counted as sales), plus what is
   * owed to the store and by the store today. "On account" is not collected.
   */
  collections(actor: Actor, range: { from: string; to: string }): CollectionsReport {
    assertCan(actor, 'report.view')
    const timeZone = this.timeZone()
    const { from, to } = businessDayRange(range.from, range.to, timeZone)
    const { reports } = this.deps
    const rows = new Map<number, CollectionRow>()
    const row = (money: MethodMoney): CollectionRow => {
      let entry = rows.get(money.paymentMethodId)
      if (!entry) {
        entry = {
          paymentMethodId: money.paymentMethodId,
          methodName: money.methodName,
          kind: money.kind,
          onSalesMinor: 0,
          repaymentsMinor: 0,
          totalMinor: 0
        }
        rows.set(money.paymentMethodId, entry)
      }
      return entry
    }
    for (const money of reports.collections(from, to)) {
      if (money.kind !== 'credit') row(money).onSalesMinor = money.amountMinor
    }
    for (const money of reports.repaymentsByMethod(from, to))
      row(money).repaymentsMinor = money.amountMinor
    const byMethod = [...rows.values()]
      .map((entry) => ({ ...entry, totalMinor: entry.onSalesMinor + entry.repaymentsMinor }))
      .sort((a, b) => b.totalMinor - a.totalMinor || a.methodName.localeCompare(b.methodName))
    const onSalesMinor = byMethod.reduce((sum, r) => sum + r.onSalesMinor, 0)
    const repaymentsMinor = byMethod.reduce((sum, r) => sum + r.repaymentsMinor, 0)
    return {
      from: range.from,
      to: range.to,
      owedToStoreMinor: reports.totalOwedByCustomers(),
      owedByStoreMinor: reports.totalOwedToSuppliers(),
      byMethod,
      onSalesMinor,
      repaymentsMinor,
      collectedMinor: onSalesMinor + repaymentsMinor
    }
  }

  /**
   * M19-12: sales before tax minus the cost of goods sold, by day, item and
   * category. The cost is the one recorded on each sale line when it was sold,
   * so a later change to a cost price does not rewrite past profit. Lines with
   * no cost price are kept apart (`uncostedRevenueMinor`) and left out of
   * profit and margin. Needs `report.profit`.
   */
  profit(actor: Actor, filter: { from: string; to: string }): ProfitReport {
    assertCan(actor, 'report.view')
    assertCan(actor, 'report.profit')
    const timeZone = this.timeZone()
    const { from, to } = businessDayRange(filter.from, filter.to, timeZone)
    return this.profitReport(filter, this.deps.reports.profitLines(from, to), timeZone)
  }

  /** M11-22: what one bill earned, from the cost recorded when it was sold. Needs `report.profit`. */
  saleProfit(actor: Actor, saleId: number): SaleProfit {
    assertCan(actor, 'report.view')
    assertCan(actor, 'report.profit')
    const found = this.deps.reports.saleProfit(saleId)
    if (!found) throw new AppError('NOT_FOUND', 'That sale invoice could not be found')
    return found
  }

  /**
   * M19-24: profit on the goods sold, less the expenses of the period. The profit is the one in the
   * profit report (costed lines only); the expenses are the ones in the expenses report, voided ones
   * left out. Needs `report.profit`.
   */
  profitAndLoss(actor: Actor, range: { from: string; to: string }): ProfitAndLossReport {
    assertCan(actor, 'report.view')
    assertCan(actor, 'report.profit')
    const profit = this.profit(actor, range).summary
    const expenses = this.expenses(actor, range)
    const byCategory = [...expenses.byCategory].sort(
      (a, b) => b.totalMinor - a.totalMinor || a.name.localeCompare(b.name)
    )
    return {
      from: range.from,
      to: range.to,
      salesMinor: profit.revenueMinor,
      uncostedSalesMinor: profit.uncostedRevenueMinor,
      costMinor: profit.costMinor,
      grossProfitMinor: profit.profitMinor,
      expenses: byCategory,
      expensesMinor: expenses.totalMinor,
      netProfitMinor: profit.profitMinor - expenses.totalMinor
    }
  }

  /**
   * M19-21: the day book: every bill, refund, repayment, supplier payment and expense of the period in
   * time order, with the money that came in and went out. Needs `report.view`.
   */
  dayBook(actor: Actor, range: { from: string; to: string }): DayBookReport {
    assertCan(actor, 'report.view')
    const timeZone = this.timeZone()
    const { from, to } = businessDayRange(range.from, range.to, timeZone)
    const rows = this.deps.reports.dayBookRows(from, to, range.from, range.to)
    return {
      from: range.from,
      to: range.to,
      rows,
      inMinor: rows.reduce((n, r) => n + r.inMinor, 0),
      outMinor: rows.reduce((n, r) => n + r.outMinor, 0)
    }
  }

  /** M19-25: how much was given off, by customer and by item. Needs `report.view`. */
  discounts(actor: Actor, range: { from: string; to: string }): DiscountReport {
    assertCan(actor, 'report.view')
    const timeZone = this.timeZone()
    const { from, to } = businessDayRange(range.from, range.to, timeZone)
    const lines = this.deps.reports.discountLines(from, to)
    const row = (key: string, label: string) => ({
      key,
      label,
      bills: new Set<number>(),
      grossMinor: 0,
      discountMinor: 0
    })
    const finish = (r: ReturnType<typeof row>): DiscountRow => ({
      key: r.key,
      label: r.label,
      billCount: r.bills.size,
      grossMinor: r.grossMinor,
      discountMinor: r.discountMinor,
      discountBp: r.grossMinor > 0 ? Math.round((r.discountMinor * 10_000) / r.grossMinor) : null
    })
    const total = row('total', 'Total')
    const customers = new Map<string, ReturnType<typeof row>>()
    const items = new Map<string, ReturnType<typeof row>>()
    for (const line of lines) {
      const customerKey = String(line.customerId ?? 0)
      const itemKey = String(line.variantId)
      let customer = customers.get(customerKey)
      if (!customer) {
        customer = row(customerKey, line.customerName)
        customers.set(customerKey, customer)
      }
      let item = items.get(itemKey)
      if (!item) {
        item = row(itemKey, `${line.itemName} (${line.sku})`)
        items.set(itemKey, item)
      }
      const targets = [total, customer, item]
      for (const t of targets) {
        t.bills.add(line.saleId)
        t.grossMinor += line.grossMinor
        t.discountMinor += line.discountMinor
      }
    }
    const mostDiscount = (a: DiscountRow, b: DiscountRow) =>
      b.discountMinor - a.discountMinor || a.label.localeCompare(b.label)
    return {
      from: range.from,
      to: range.to,
      totals: finish(total),
      byCustomer: [...customers.values()].map(finish).sort(mostDiscount),
      byItem: [...items.values()].map(finish).sort(mostDiscount)
    }
  }

  private profitReport(
    range: { from: string; to: string },
    lines: ProfitLine[],
    timeZone: string
  ): ProfitReport {
    type Sum = { costed: number; uncosted: number; cost: number }
    const figures = (sum: Sum): ProfitFigures => ({
      revenueMinor: sum.costed + sum.uncosted,
      costedRevenueMinor: sum.costed,
      uncostedRevenueMinor: sum.uncosted,
      costMinor: sum.cost,
      profitMinor: sum.costed - sum.cost,
      marginBp: marginBp(sum.costed - sum.cost, sum.costed)
    })
    const add = (sum: Sum, line: ProfitLine): void => {
      if (line.costMinor === null) {
        sum.uncosted += line.revenueMinor
      } else {
        sum.costed += line.revenueMinor
        sum.cost += line.costMinor
      }
    }
    const group = (keyOf: (l: ProfitLine) => [string, string]): Map<string, ProfitGroup> => {
      const sums = new Map<string, { label: string; sum: Sum }>()
      for (const line of lines) {
        const [key, label] = keyOf(line)
        let entry = sums.get(key)
        if (!entry) {
          entry = { label, sum: { costed: 0, uncosted: 0, cost: 0 } }
          sums.set(key, entry)
        }
        add(entry.sum, line)
      }
      return new Map(
        [...sums.entries()].map(([key, { label, sum }]) => [key, { key, label, ...figures(sum) }])
      )
    }
    const mostProfit = (a: ProfitGroup, b: ProfitGroup) =>
      b.profitMinor - a.profitMinor ||
      b.revenueMinor - a.revenueMinor ||
      a.label.localeCompare(b.label)

    const found = group((l) => {
      const date = businessDateOf(l.at, timeZone)
      return [date, date]
    })
    const days: ProfitGroup[] = []
    for (let date = range.from; date <= range.to; date = addDays(date, 1)) {
      days.push(
        found.get(date) ?? {
          key: date,
          label: date,
          ...figures({ costed: 0, uncosted: 0, cost: 0 })
        }
      )
    }
    const total: Sum = { costed: 0, uncosted: 0, cost: 0 }
    for (const line of lines) add(total, line)
    return {
      from: range.from,
      to: range.to,
      summary: figures(total),
      days,
      byProduct: [...group((l) => [String(l.variantId), `${l.name} (${l.sku})`]).values()].sort(
        mostProfit
      ),
      byCategory: [...group((l) => [String(l.categoryId ?? 0), l.categoryName]).values()].sort(
        mostProfit
      ),
      byBill: [
        ...group((l) =>
          l.saleId === null
            ? ['0', 'Returns without an invoice']
            : [String(l.saleId), l.invoiceNumber ?? String(l.saleId)]
        ).values()
      ].sort((a, b) => a.profitMinor - b.profitMinor || a.label.localeCompare(b.label))
    }
  }

  /**
   * M19-10: who owes the store money, how much, and how old it is. Repayments
   * settle the oldest money first (`shared/ageing.ts`), so the age groups add
   * up to the balance on each customer's account exactly.
   */
  receivables(actor: Actor): ReceivablesReport {
    assertCan(actor, 'report.view')
    assertCan(actor, 'customer.view')
    const timeZone = this.timeZone()
    const asOf = businessDateOf(this.deps.clock.now(), timeZone)
    const byCustomer = new Map<
      number,
      {
        name: string
        phone: string | null
        lastRepaymentAt: number | null
        entries: { date: string; amountMinor: number }[]
      }
    >()
    for (const row of this.deps.reports.receivableEntries()) {
      let customer = byCustomer.get(row.customerId)
      if (!customer) {
        customer = {
          name: row.name,
          phone: row.phone,
          lastRepaymentAt: row.lastRepaymentAt,
          entries: []
        }
        byCustomer.set(row.customerId, customer)
      }
      customer.entries.push({
        date: businessDateOf(row.occurredAt, timeZone),
        amountMinor: row.amountMinor
      })
    }
    let ageing = emptyAgeing()
    const items = [...byCustomer.entries()]
      .map(([customerId, customer]) => {
        const own = ageEntries(customer.entries, asOf)
        ageing = addAgeing(ageing, own)
        return {
          customerId,
          name: customer.name,
          phone: customer.phone,
          balanceMinor: ageingTotal(own),
          ageing: own,
          lastRepaymentOn:
            customer.lastRepaymentAt === null
              ? null
              : businessDateOf(customer.lastRepaymentAt, timeZone)
        }
      })
      .sort((a, b) => b.balanceMinor - a.balanceMinor || a.name.localeCompare(b.name))
    return {
      asOf,
      items,
      totalOwedMinor: items.reduce((sum, r) => sum + r.balanceMinor, 0),
      ageing,
      advancesMinor: this.deps.reports.customerAdvances()
    }
  }

  /**
   * M19-11: whom the store owes, how much, how old it is, what is overdue and
   * what falls due in the next seven days (today included).
   */
  payables(actor: Actor): PayablesReport {
    assertCan(actor, 'report.view')
    assertCan(actor, 'supplier.view')
    const timeZone = this.timeZone()
    const asOf = businessDateOf(this.deps.clock.now(), timeZone)
    const weekEnd = dueThisWeekEnd(asOf)
    const bySupplier = new Map<
      number,
      { name: string; entries: { date: string; amountMinor: number }[] }
    >()
    for (const row of this.deps.reports.payableEntries()) {
      let supplier = bySupplier.get(row.supplierId)
      if (!supplier) {
        supplier = { name: row.name, entries: [] }
        bySupplier.set(row.supplierId, supplier)
      }
      supplier.entries.push({
        date: businessDateOf(row.occurredAt, timeZone),
        amountMinor: row.amountMinor
      })
    }
    const overdue = new Map<number, number>()
    const dueSoon = new Map<number, number>()
    for (const bill of this.deps.reports.payableBillsDue()) {
      const target = bill.dueDate < asOf ? overdue : bill.dueDate <= weekEnd ? dueSoon : null
      if (target)
        target.set(bill.supplierId, (target.get(bill.supplierId) ?? 0) + bill.outstandingMinor)
    }
    let ageing = emptyAgeing()
    const items = [...bySupplier.entries()]
      .map(([supplierId, supplier]) => {
        const own = ageEntries(supplier.entries, asOf)
        ageing = addAgeing(ageing, own)
        const balanceMinor = ageingTotal(own)
        // A bill can never be owed for more than the account owes, so the account
        // is the cap when credit notes or payments ahead cover part of it.
        const overdueMinor = Math.min(overdue.get(supplierId) ?? 0, balanceMinor)
        const dueThisWeekMinor = Math.min(dueSoon.get(supplierId) ?? 0, balanceMinor - overdueMinor)
        return {
          supplierId,
          name: supplier.name,
          balanceMinor,
          ageing: own,
          overdueMinor,
          dueThisWeekMinor
        }
      })
      .sort((a, b) => b.balanceMinor - a.balanceMinor || a.name.localeCompare(b.name))
    return {
      asOf,
      weekEnd,
      items,
      totalOwedMinor: items.reduce((sum, r) => sum + r.balanceMinor, 0),
      ageing,
      overdueMinor: items.reduce((sum, r) => sum + r.overdueMinor, 0),
      dueThisWeekMinor: items.reduce((sum, r) => sum + r.dueThisWeekMinor, 0),
      advancesMinor: this.deps.reports.supplierAdvances()
    }
  }

  async exportReport(actor: Actor, request: ReportExportRequest): Promise<ReportExportResult> {
    assertCan(actor, 'report.view')
    assertCan(actor, 'data.export')
    const store = this.deps.store.get()
    if (!store) throw new AppError('SETUP_REQUIRED', 'Set up the store before exporting reports')
    const ctx: CsvContext = { currency: store.currency, timeZone: store.timeZone }
    const { fileName, rows, dataRows, period } = this.buildExport(actor, request, ctx)

    const saved = await this.deps.files.saveText(fileName, toCsv(rows))
    if (!saved) return { status: 'cancelled' }
    this.deps.audit.event({
      action: 'report.exported',
      actor,
      details: {
        report: EXPORT_LABELS[request.report],
        ...(period ? { period } : {}),
        rows: dataRows,
        file: saved.fileName
      }
    })
    return { status: 'saved', fileName: saved.fileName, rows: dataRows }
  }

  /**
   * M19-26: any report as an Excel workbook or a PDF. The table is the one the CSV file has, so all
   * three show the same figures; the audit entry is the same too.
   */
  async exportReportAs(
    actor: Actor,
    request: ReportExportRequest,
    format: 'xlsx' | 'pdf'
  ): Promise<ReportExportResult> {
    assertCan(actor, 'report.view')
    assertCan(actor, 'data.export')
    const store = this.deps.store.get()
    if (!store) throw new AppError('SETUP_REQUIRED', 'Set up the store before exporting reports')
    const ctx: CsvContext = { currency: store.currency, timeZone: store.timeZone }
    const { fileName, rows, dataRows, period } = this.buildExport(actor, request, ctx)
    const title = EXPORT_LABELS[request.report]
    const baseName = fileName.replace(/\.csv$/, '')
    let savedName: string | null
    if (format === 'xlsx') {
      const bytes = await buildReportWorkbook({
        title,
        rows,
        generatedAt: this.deps.clock.now()
      })
      savedName =
        (
          await this.deps.files.saveBinary(`${baseName}.xlsx`, bytes, {
            label: 'Excel workbook',
            extension: 'xlsx'
          })
        )?.fileName ?? null
    } else {
      const { pages } = this.deps
      if (!pages) throw new AppError('INTERNAL', 'Saving as PDF is not available on this computer')
      const html = renderReportPageHtml({
        title,
        storeName: store.name,
        period: period ?? '',
        rows
      })
      const path = await pages.savePdf(html, baseName)
      savedName = path === null ? null : (path.split(/[\\/]/).pop() ?? path)
    }
    if (savedName === null) return { status: 'cancelled' }
    this.deps.audit.event({
      action: 'report.exported',
      actor,
      details: {
        report: title,
        ...(period ? { period } : {}),
        rows: dataRows,
        file: savedName
      }
    })
    return { status: 'saved', fileName: savedName, rows: dataRows }
  }

  private buildExport(actor: Actor, request: ReportExportRequest, ctx: CsvContext) {
    const { reports } = this.deps
    const span = (from: string, to: string) => (from === to ? from : `${from}_to_${to}`)
    const tooMany = (what: string): never => {
      throw new AppError(
        'VALIDATION_FAILED',
        `There are too many ${what} to export at once. Choose a shorter period.`
      )
    }
    switch (request.report) {
      case 'sales': {
        const report = this.sales(actor, request)
        return {
          fileName: `sales_${span(request.from, request.to)}.csv`,
          rows: salesCsvRows(report, ctx),
          dataRows: report.days.length,
          period: `${request.from} to ${request.to}`
        }
      }
      case 'top-products': {
        const range = businessDayRange(request.from, request.to, ctx.timeZone)
        // Every item sold in the period, as the other exports do; one more than the cap tells
        // a period that is too long from one that just fits.
        const items = reports.topProducts(range.from, range.to, request.rankBy, MAX_EXPORT_ROWS + 1)
        if (items.length > MAX_EXPORT_ROWS) tooMany('items')
        const report = { from: request.from, to: request.to, rankBy: request.rankBy, items }
        return {
          fileName: `top-items_${span(request.from, request.to)}.csv`,
          rows: topProductsCsvRows(report, ctx),
          dataRows: report.items.length,
          period: `${request.from} to ${request.to}`
        }
      }
      case 'stock': {
        const result = reports.stock({
          search: request.search,
          categoryId: request.categoryId,
          level: request.level,
          offset: 0,
          limit: MAX_EXPORT_ROWS
        })
        const today = businessDateOf(this.deps.clock.now(), ctx.timeZone)
        return {
          fileName: `stock_${today}.csv`,
          rows: stockCsvRows(result, ctx),
          dataRows: result.items.length,
          period: undefined
        }
      }
      case 'stock-detail': {
        const range = businessDayRange(request.from, request.to, ctx.timeZone)
        const result = reports.stockDetail(range.from, range.to, {
          search: request.search,
          categoryId: request.categoryId,
          movedOnly: request.movedOnly,
          offset: 0,
          limit: MAX_EXPORT_ROWS
        })
        if (result.totals.itemCount > MAX_EXPORT_ROWS) tooMany('items')
        const report: StockDetailReport = { from: request.from, to: request.to, ...result }
        return {
          fileName: `stock-detail_${span(request.from, request.to)}.csv`,
          rows: stockDetailCsvRows(report, ctx),
          dataRows: result.items.length,
          period: `${request.from} to ${request.to}`
        }
      }
      case 'party-items': {
        const range = businessDayRange(request.from, request.to, ctx.timeZone)
        const result = reports.partyItems(request.side, range.from, range.to, {
          partySearch: request.partySearch,
          itemSearch: request.itemSearch,
          offset: 0,
          limit: MAX_EXPORT_ROWS
        })
        if (result.total > MAX_EXPORT_ROWS) tooMany('rows')
        const report: PartyItemsReport = {
          side: request.side,
          from: request.from,
          to: request.to,
          ...result
        }
        const prefix = request.side === 'sales' ? 'items-by-customer' : 'items-by-supplier'
        return {
          fileName: `${prefix}_${span(request.from, request.to)}.csv`,
          rows: partyItemsCsvRows(report, ctx),
          dataRows: result.items.length,
          period: `${request.from} to ${request.to}`
        }
      }
      case 'stock-movements': {
        const range = businessDayRange(request.from, request.to, ctx.timeZone)
        const filter = { movementType: request.movementType, offset: 0, limit: MAX_EXPORT_ROWS }
        const page = reports.stockMovements(range.from, range.to, filter)
        if (page.total > MAX_EXPORT_ROWS) tooMany('stock movements')
        return {
          fileName: `stock-movements_${span(request.from, request.to)}.csv`,
          rows: movementsCsvRows({ from: request.from, to: request.to, ...page }, ctx),
          dataRows: page.items.length,
          period: `${request.from} to ${request.to}`
        }
      }
      case 'purchases': {
        const range = businessDayRange(request.from, request.to, ctx.timeZone)
        const bySupplier = reports.purchasesBySupplier(range.from, range.to, request.supplierId)
        const summary = purchasesSummary(bySupplier)
        if (summary.receiptCount > MAX_EXPORT_ROWS) tooMany('receipts')
        const receipts = reports.purchaseReceipts(range.from, range.to, {
          supplierId: request.supplierId,
          offset: 0,
          limit: MAX_EXPORT_ROWS
        })
        const report: PurchasesReport = {
          from: request.from,
          to: request.to,
          ...summary,
          bySupplier,
          receipts
        }
        return {
          fileName: `purchases_${span(request.from, request.to)}.csv`,
          rows: purchasesCsvRows(report, ctx),
          dataRows: receipts.length,
          period: `${request.from} to ${request.to}`
        }
      }
      case 'expenses': {
        const report = this.expenses(actor, request)
        return {
          fileName: `expenses_${span(request.from, request.to)}.csv`,
          rows: expensesCsvRows(report, ctx),
          dataRows: report.byCategory.length,
          period: `${request.from} to ${request.to}`
        }
      }
      case 'returns': {
        const range = businessDayRange(request.from, request.to, ctx.timeZone)
        const lines = reports.returnLines(range.from, range.to)
        if (lines.length > MAX_EXPORT_ROWS) tooMany('returned lines')
        const report = this.returnsReport(request, lines, ctx.timeZone, {
          offset: 0,
          limit: MAX_EXPORT_ROWS
        })
        return {
          fileName: `returns_${span(request.from, request.to)}.csv`,
          rows: returnsCsvRows(report, ctx),
          dataRows: report.lines.length,
          period: `${request.from} to ${request.to}`
        }
      }
      case 'credit-reminders': {
        const report = this.creditReminders(actor, request)
        return {
          fileName: `credit-reminders_${report.asOf}.csv`,
          rows: creditRemindersCsvRows(report, ctx),
          dataRows: report.items.length,
          period: undefined
        }
      }
      case 'profit-and-loss': {
        const report = this.profitAndLoss(actor, request)
        return {
          fileName: `profit-and-loss_${span(request.from, request.to)}.csv`,
          rows: profitAndLossCsvRows(report, ctx),
          dataRows: report.expenses.length,
          period: `${request.from} to ${request.to}`
        }
      }
      case 'day-book': {
        const report = this.dayBook(actor, request)
        return {
          fileName: `day-book_${span(request.from, request.to)}.csv`,
          rows: dayBookCsvRows(report, ctx),
          dataRows: report.rows.length,
          period: `${request.from} to ${request.to}`
        }
      }
      case 'discounts': {
        const report = this.discounts(actor, request)
        return {
          fileName: `discounts_${span(request.from, request.to)}.csv`,
          rows: discountsCsvRows(report, ctx),
          dataRows: report.byItem.length,
          period: `${request.from} to ${request.to}`
        }
      }
      case 'profit': {
        const report = this.profit(actor, request)
        return {
          fileName: `profit_${span(request.from, request.to)}.csv`,
          rows: profitCsvRows(report, ctx),
          dataRows: report.byProduct.length,
          period: `${request.from} to ${request.to}`
        }
      }
      case 'sales-by': {
        const report = this.salesBy(actor, request)
        return {
          fileName: `sales-by-${request.by}_${span(request.from, request.to)}.csv`,
          rows: salesBreakdownCsvRows(report, ctx),
          dataRows: report.rows.length,
          period: `${request.from} to ${request.to}`
        }
      }
      case 'receivables': {
        const report = this.receivables(actor)
        return {
          fileName: `receivables_${report.asOf}.csv`,
          rows: receivablesCsvRows(report, ctx),
          dataRows: report.items.length,
          period: undefined
        }
      }
      case 'devices-in-stock':
      case 'warranty':
      case 'open-claims':
      case 'devices-sold': {
        if (!this.deps.devices) {
          throw new AppError('CONFLICT', 'The Electronics module is not available.')
        }
        return this.deps.devices.exportDevices(actor, request, ctx)
      }
      case 'open-documents': {
        if (!this.deps.documents) {
          throw new AppError('CONFLICT', 'Sale orders and challans are not available.')
        }
        const report = this.deps.documents.openReport(actor)
        return {
          fileName: `open-orders-and-challans_${report.asOf}.csv`,
          rows: openDocumentsCsvRows(report, ctx),
          dataRows: report.items.length,
          period: undefined
        }
      }
      case 'payables': {
        const report = this.payables(actor)
        return {
          fileName: `payables_${report.asOf}.csv`,
          rows: payablesCsvRows(report, ctx),
          dataRows: report.items.length,
          period: undefined
        }
      }
    }
  }

  private paymentTotals(collected: MethodMoney[], refunded: MethodMoney[]): PaymentTotal[] {
    const byMethod = new Map<number, PaymentTotal>()
    const entry = (money: MethodMoney): PaymentTotal => {
      let total = byMethod.get(money.paymentMethodId)
      if (!total) {
        total = {
          paymentMethodId: money.paymentMethodId,
          methodName: money.methodName,
          kind: money.kind,
          collectedMinor: 0,
          refundedMinor: 0,
          netMinor: 0
        }
        byMethod.set(money.paymentMethodId, total)
      }
      return total
    }
    for (const money of collected) entry(money).collectedMinor = money.amountMinor
    for (const money of refunded) entry(money).refundedMinor = money.amountMinor
    for (const total of byMethod.values())
      total.netMinor = total.collectedMinor - total.refundedMinor
    return [...byMethod.values()].sort(
      (a, b) => b.collectedMinor - a.collectedMinor || a.methodName.localeCompare(b.methodName)
    )
  }

  /** The inputs of the GST workbook and its on-screen summary: one query, so they always agree. */
  private gstInput(range: { from: string; to: string }): GstWorkbookInput {
    const store = this.deps.store.get()
    if (!store) throw new AppError('SETUP_REQUIRED', 'Set up the store before running reports')
    const { from, to } = businessDayRange(range.from, range.to, store.timeZone)
    const data = this.deps.reports.gstData(from, to)
    const gstin = store.taxRegistrationNumber?.trim() || null
    const state = placeOfSupply(gstin)
    return {
      data,
      storeName: store.name,
      storeGstin: gstin,
      storeState: state,
      from: range.from,
      to: range.to,
      timeZone: store.timeZone,
      minorUnits: store.currency.minorUnits,
      generatedAt: this.deps.clock.now()
    }
  }

  /** When the store sells: bills and billed value for each hour of the day over a period. */
  salesByHour(actor: Actor, range: { from: string; to: string }): SalesByHourReport {
    assertCan(actor, 'report.view')
    const timeZone = this.timeZone()
    const { from, to } = businessDayRange(range.from, range.to, timeZone)
    const hours = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      billCount: 0,
      billedMinor: 0
    }))
    for (const sale of this.deps.reports.saleFigures(from, to)) {
      const row = hours[hourOf(sale.completedAt, timeZone)]
      if (!row) continue
      row.billCount += 1
      row.billedMinor += sale.billedMinor
    }
    return { from: range.from, to: range.to, hours }
  }

  /** GST figures for a period, shown on the GST tab before anything is saved. */
  gstSummary(actor: Actor, range: { from: string; to: string }): GstSummary {
    assertCan(actor, 'report.view')
    const input = this.gstInput(range)
    const { data } = input
    const sales = sumTax(data.invoiceLines)
    const credits = sumTax(data.creditNoteLines)
    const net: TaxAmounts = {
      taxableMinor: sales.taxableMinor - credits.taxableMinor,
      cgstMinor: sales.cgstMinor - credits.cgstMinor,
      sgstMinor: sales.sgstMinor - credits.sgstMinor,
      igstMinor: sales.igstMinor - credits.igstMinor,
      cessMinor: sales.cessMinor - credits.cessMinor
    }
    const rates = new Map<number, { taxableMinor: number; taxMinor: number }>()
    const fold = (lines: typeof data.invoiceLines, sign: 1 | -1): void => {
      for (const l of lines) {
        const row = rates.get(l.rateBp) ?? { taxableMinor: 0, taxMinor: 0 }
        row.taxableMinor += sign * l.taxableMinor
        row.taxMinor += sign * (l.cgstMinor + l.sgstMinor + l.igstMinor + l.cessMinor)
        rates.set(l.rateBp, row)
      }
    }
    fold(data.invoiceLines, 1)
    fold(data.creditNoteLines, -1)
    return {
      from: range.from,
      to: range.to,
      storeName: input.storeName,
      storeGstin: input.storeGstin,
      storeState: input.storeState,
      invoiceCount: new Set(data.invoiceLines.map((l) => l.number)).size,
      b2bInvoiceCount: new Set(data.invoiceLines.filter(isRegistered).map((l) => l.number)).size,
      creditNoteCount: new Set(data.creditNoteLines.map((l) => l.number)).size,
      purchases: (() => {
        const totals = purchaseTotals(
          data.purchaseLines.map((l) => purchaseTax(l, input.storeGstin))
        )
        return {
          receiptCount: totals.billCount,
          itc: totals.itc,
          unregisteredTaxableMinor: totals.unregisteredTaxableMinor,
          rateMissingLines: totals.rateMissingLines
        }
      })(),
      voidedCount: data.voidedInvoiceNumbers.length,
      sales,
      creditNotes: credits,
      net,
      byRate: [...rates.entries()]
        .map(([rateBp, v]) => ({ rateBp, ...v }))
        .sort((a, b) => a.rateBp - b.rateBp),
      notes: gstNotes(input)
    }
  }

  /** Saves the GST workbook for a period as an Excel file. */
  async exportGst(actor: Actor, range: { from: string; to: string }): Promise<ReportExportResult> {
    assertCan(actor, 'report.view')
    assertCan(actor, 'data.export')
    const input = this.gstInput(range)
    const lineCount = input.data.invoiceLines.length + input.data.creditNoteLines.length
    if (lineCount > MAX_EXPORT_ROWS) {
      throw new AppError(
        'VALIDATION_FAILED',
        'There are too many sales to export at once. Choose a shorter period.'
      )
    }
    const bytes = await buildGstWorkbook(input)
    const span = range.from === range.to ? range.from : `${range.from}_to_${range.to}`
    const saved = await this.deps.files.saveBinary(`gst_${span}.xlsx`, bytes, {
      label: 'Excel workbook',
      extension: 'xlsx'
    })
    if (!saved) return { status: 'cancelled' }
    this.deps.audit.event({
      action: 'report.exported',
      actor,
      details: {
        report: 'GST data',
        period: `${range.from} to ${range.to}`,
        rows: lineCount,
        file: saved.fileName
      }
    })
    return { status: 'saved', fileName: saved.fileName, rows: lineCount }
  }

  private timeZone(): string {
    const store = this.deps.store.get()
    if (!store) throw new AppError('SETUP_REQUIRED', 'Set up the store before running reports')
    return store.timeZone
  }
}
