import { z } from 'zod'
import {
  creditRemindersSchema,
  partyItemsReportSchema,
  purchasesReportSchema,
  reportExportSchema,
  reportRangeSchema,
  salesBreakdownSchema,
  returnsReportSchema,
  stockDetailReportSchema,
  stockMovementsReportSchema,
  stockReportSchema,
  topProductsSchema
} from '@shared/schemas/reports'
import type { ReportService } from '../../reports/reportService'
import type { HandlerDefinition } from '../serviceHost'

type Channel =
  | 'reports:sales'
  | 'reports:top-products'
  | 'reports:stock'
  | 'reports:stock-movements'
  | 'reports:purchases'
  | 'reports:expenses'
  | 'reports:returns'
  | 'reports:credit-reminders'
  | 'reports:sales-by'
  | 'reports:collections'
  | 'reports:discounts'
  | 'reports:stock-detail'
  | 'reports:party-items'
  | 'reports:profit'
  | 'reports:day-book'
  | 'reports:profit-and-loss'
  | 'reports:sale-profit'
  | 'reports:receivables'
  | 'reports:payables'
  | 'reports:export'
  | 'reports:export-as'
  | 'reports:sales-by-hour'
  | 'reports:gst-summary'
  | 'reports:gst-export'

export function createReportHandlers(reports: ReportService): {
  [C in Channel]: HandlerDefinition<C>
} {
  return {
    'reports:sales': {
      access: 'report.view',
      input: reportRangeSchema,
      handle: (input, { actor }) => reports.sales(actor, input)
    },
    'reports:top-products': {
      access: 'report.view',
      input: topProductsSchema,
      handle: (input, { actor }) => reports.topProducts(actor, input)
    },
    'reports:stock': {
      access: 'report.view',
      input: stockReportSchema,
      handle: (input, { actor }) => reports.stock(actor, input)
    },
    'reports:stock-movements': {
      access: 'report.view',
      input: stockMovementsReportSchema,
      handle: (input, { actor }) => reports.stockMovements(actor, input)
    },
    'reports:purchases': {
      access: 'report.view',
      input: purchasesReportSchema,
      handle: (input, { actor }) => reports.purchases(actor, input)
    },
    'reports:expenses': {
      access: 'report.view',
      input: reportRangeSchema,
      handle: (input, { actor }) => reports.expenses(actor, input)
    },
    'reports:returns': {
      access: 'report.view',
      input: returnsReportSchema,
      handle: (input, { actor }) => reports.returns(actor, input)
    },
    'reports:credit-reminders': {
      access: 'report.view',
      input: creditRemindersSchema,
      handle: (input, { actor }) => reports.creditReminders(actor, input)
    },
    'reports:sales-by': {
      access: 'report.view',
      input: salesBreakdownSchema,
      handle: (input, { actor }) => reports.salesBy(actor, input)
    },
    'reports:discounts': {
      access: 'report.view',
      input: reportRangeSchema,
      handle: (input, { actor }) => reports.discounts(actor, input)
    },
    'reports:stock-detail': {
      access: 'report.view',
      input: stockDetailReportSchema,
      handle: (input, { actor }) => reports.stockDetail(actor, input)
    },
    'reports:party-items': {
      access: 'report.view',
      input: partyItemsReportSchema,
      handle: (input, { actor }) => reports.partyItems(actor, input)
    },
    'reports:collections': {
      access: 'report.view',
      input: reportRangeSchema,
      handle: (input, { actor }) => reports.collections(actor, input)
    },
    'reports:profit-and-loss': {
      access: 'report.profit',
      input: reportRangeSchema,
      handle: (input, { actor }) => reports.profitAndLoss(actor, input)
    },
    'reports:day-book': {
      access: 'report.view',
      input: reportRangeSchema,
      handle: (input, { actor }) => reports.dayBook(actor, input)
    },
    'reports:profit': {
      access: 'report.profit',
      input: reportRangeSchema,
      handle: (input, { actor }) => reports.profit(actor, input)
    },
    'reports:sale-profit': {
      access: 'report.profit',
      input: z.object({ saleId: z.number().int().positive() }),
      handle: (input, { actor }) => reports.saleProfit(actor, input.saleId)
    },
    'reports:receivables': {
      access: 'report.view',
      input: z.void(),
      handle: (_, { actor }) => reports.receivables(actor)
    },
    'reports:payables': {
      access: 'report.view',
      input: z.void(),
      handle: (_, { actor }) => reports.payables(actor)
    },
    'reports:export-as': {
      access: 'data.export',
      input: z.object({ request: reportExportSchema, format: z.enum(['xlsx', 'pdf']) }),
      handle: (input, { actor }) => reports.exportReportAs(actor, input.request, input.format)
    },
    'reports:export': {
      access: 'data.export',
      input: reportExportSchema,
      handle: (input, { actor }) => reports.exportReport(actor, input)
    },
    'reports:sales-by-hour': {
      access: 'report.view',
      input: reportRangeSchema,
      handle: (input, { actor }) => reports.salesByHour(actor, input)
    },
    'reports:gst-summary': {
      access: 'report.view',
      input: reportRangeSchema,
      handle: (input, { actor }) => reports.gstSummary(actor, input)
    },
    'reports:gst-export': {
      access: 'data.export',
      input: reportRangeSchema,
      handle: (input, { actor }) => reports.exportGst(actor, input)
    }
  }
}
