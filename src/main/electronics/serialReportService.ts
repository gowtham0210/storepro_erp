import type {
  DeviceSoldRow,
  DeviceStockRow,
  DevicesInStockReport,
  DevicesSoldReport,
  ReportExportRequest,
  WarrantyReport,
  WarrantyReportRow
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import {
  devicesInStockCsvRows,
  devicesSoldCsvRows,
  warrantyCsvRows,
  type CsvContext
} from '@shared/reportCsv'
import { warrantyEndDate } from '@shared/serials'
import { businessDateOf, businessDayRange } from '@shared/storeTime'
import { assertCan, type Actor } from '../auth/access'
import type { Clock } from '../lib/clock'
import type { ModuleService } from '../modules/moduleService'
import { MAX_EXPORT_ROWS, type DeviceReportHooks } from '../reports/reportService'
import type { StoreRepository } from '../store/storeRepository'
import type { SerialStatus } from './serialRepository'
import type { SerialReportRepository } from './serialReportRepository'

export interface DeviceReportServiceDeps {
  reports: SerialReportRepository
  modules: ModuleService
  store: StoreRepository
  clock: Clock
}

const DEFAULT_PAGE_SIZE = 100
const DAY_MS = 86_400_000

/** Whole days from one business date to another. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)
}

/**
 * The device reports (M19-16 to M19-18) of the Electronics module: devices in stock, warranties
 * ending soon, and devices sold. Read-only. All three need `report.view` and are refused while
 * the module is off. The core reports never read the serial tables; the report service reaches
 * these through the narrow `DeviceReportHooks`.
 */
export class DeviceReportService implements DeviceReportHooks {
  constructor(private readonly deps: DeviceReportServiceDeps) {}

  /** M19-16: each device with when and from whom it came in, filtered by status. */
  inStock(
    actor: Actor,
    filter: {
      search?: string | undefined
      status?: SerialStatus | 'all' | undefined
      placeholdersOnly?: boolean | undefined
      offset?: number | undefined
      limit?: number | undefined
    }
  ): DevicesInStockReport {
    this.assertAllowed(actor)
    const { reports } = this.deps
    const page = reports.devices(
      {
        search: filter.search,
        status: filter.status ?? 'IN_STOCK',
        placeholdersOnly: filter.placeholdersOnly ?? false
      },
      filter.offset ?? 0,
      filter.limit ?? DEFAULT_PAGE_SIZE
    )
    const counts = reports.statusCounts()
    return {
      items: page.rows.map((r): DeviceStockRow => ({
        ...r,
        isPlaceholder: isPending(r.serialPrimary)
      })),
      total: page.total,
      totals: {
        inStock: counts.byStatus.IN_STOCK,
        faulty: counts.byStatus.FAULTY,
        writtenOff: counts.byStatus.WRITTEN_OFF,
        sold: counts.byStatus.SOLD,
        placeholdersOpen: counts.placeholdersOpen
      }
    }
  }

  /** M19-17: warranties that end from today up to 30, 60 or 90 days ahead, soonest first. */
  warranty(actor: Actor, filter: { withinDays: number }): WarrantyReport {
    this.assertAllowed(actor)
    const timeZone = this.timeZone()
    const asOf = businessDateOf(this.deps.clock.now(), timeZone)
    const rows: WarrantyReportRow[] = []
    for (const r of this.deps.reports.activeWarranties()) {
      const endsOn = warrantyEndDate(r.soldAt, r.warrantyMonths, timeZone)
      if (endsOn === null) continue
      const daysLeft = daysBetween(asOf, endsOn)
      if (daysLeft < 0 || daysLeft > 90) continue
      rows.push({
        serialUnitId: r.serialUnitId,
        productName: r.productName,
        variantName: r.variantName,
        serialPrimary: r.serialPrimary,
        serialSecondary: r.serialSecondary,
        isPlaceholder: isPending(r.serialPrimary),
        saleId: r.saleId,
        invoiceNumber: r.invoiceNumber,
        soldAt: r.soldAt,
        customerName: r.customerName,
        customerPhone: r.customerPhone,
        warrantyMonths: r.warrantyMonths,
        endsOn,
        daysLeft
      })
    }
    rows.sort(
      (a, b) =>
        a.endsOn.localeCompare(b.endsOn) ||
        a.productName.localeCompare(b.productName) ||
        a.serialPrimary.localeCompare(b.serialPrimary)
    )
    return {
      asOf,
      withinDays: filter.withinDays,
      items: rows.filter((r) => r.daysLeft <= filter.withinDays),
      counts: {
        within30: rows.filter((r) => r.daysLeft <= 30).length,
        within60: rows.filter((r) => r.daysLeft <= 60).length,
        within90: rows.length
      }
    }
  }

  /** M19-18: the devices sold in a period, with the totals by day and by product. */
  sold(
    actor: Actor,
    filter: {
      from: string
      to: string
      search?: string | undefined
      offset?: number | undefined
      limit?: number | undefined
    }
  ): DevicesSoldReport {
    this.assertAllowed(actor)
    const timeZone = this.timeZone()
    const range = businessDayRange(filter.from, filter.to, timeZone)
    const all = this.deps.reports.soldBetween(range.from, range.to, filter.search)
    const rows = all.map((r): DeviceSoldRow => ({
      serialUnitId: r.serialUnitId,
      productName: r.productName,
      variantName: r.variantName,
      serialPrimary: r.serialPrimary,
      serialSecondary: r.serialSecondary,
      isPlaceholder: isPending(r.serialPrimary),
      saleId: r.saleId,
      invoiceNumber: r.invoiceNumber,
      soldAt: r.soldAt,
      customerName: r.customerName,
      customerPhone: r.customerPhone,
      warrantyEndsOn: warrantyEndDate(r.soldAt, r.warrantyMonths, timeZone),
      returned: r.returned
    }))
    const byDay = new Map<string, number>()
    const byProduct = new Map<
      string,
      { productName: string; variantName: string | null; count: number }
    >()
    for (const r of rows) {
      const day = businessDateOf(r.soldAt, timeZone)
      byDay.set(day, (byDay.get(day) ?? 0) + 1)
      const key = `${r.productName}\u0000${r.variantName ?? ''}`
      const entry = byProduct.get(key) ?? {
        productName: r.productName,
        variantName: r.variantName,
        count: 0
      }
      entry.count += 1
      byProduct.set(key, entry)
    }
    const offset = filter.offset ?? 0
    const limit = filter.limit ?? DEFAULT_PAGE_SIZE
    return {
      from: filter.from,
      to: filter.to,
      items: rows.slice(offset, offset + limit),
      total: rows.length,
      totals: {
        sold: rows.length,
        returned: rows.filter((r) => r.returned).length,
        placeholders: rows.filter((r) => r.isPlaceholder).length
      },
      byDay: [...byDay]
        .map(([date, count]) => ({ date, count }))
        .sort((a, b) => a.date.localeCompare(b.date)),
      byProduct: [...byProduct.values()].sort(
        (a, b) => b.count - a.count || a.productName.localeCompare(b.productName)
      )
    }
  }

  /** The table, file name and row count for a device report export. */
  exportDevices(
    actor: Actor,
    request: Extract<
      ReportExportRequest,
      { report: 'devices-in-stock' | 'warranty' | 'devices-sold' }
    >,
    ctx: CsvContext
  ) {
    const today = businessDateOf(this.deps.clock.now(), ctx.timeZone)
    const tooMany = (): never => {
      throw new AppError(
        'VALIDATION_FAILED',
        'There are too many devices to export at once. Narrow the filter or the period.'
      )
    }
    switch (request.report) {
      case 'devices-in-stock': {
        const report = this.inStock(actor, { ...request, offset: 0, limit: MAX_EXPORT_ROWS })
        if (report.total > MAX_EXPORT_ROWS) tooMany()
        const label = request.status === undefined ? 'IN_STOCK' : request.status
        return {
          fileName: `devices-${label.toLowerCase().replace('_', '-')}_${today}.csv`,
          rows: devicesInStockCsvRows(report.items, ctx),
          dataRows: report.items.length,
          period: undefined
        }
      }
      case 'warranty': {
        const report = this.warranty(actor, request)
        return {
          fileName: `warranty-next-${request.withinDays}-days_${today}.csv`,
          rows: warrantyCsvRows(report, ctx),
          dataRows: report.items.length,
          period: `next ${request.withinDays} days`
        }
      }
      case 'devices-sold': {
        const report = this.sold(actor, { ...request, offset: 0, limit: MAX_EXPORT_ROWS })
        if (report.total > MAX_EXPORT_ROWS) tooMany()
        const span = request.from === request.to ? request.from : `${request.from}_to_${request.to}`
        return {
          fileName: `devices-sold_${span}.csv`,
          rows: devicesSoldCsvRows(report.items, ctx),
          dataRows: report.items.length,
          period: `${request.from} to ${request.to}`
        }
      }
    }
  }

  private assertAllowed(actor: Actor): void {
    assertCan(actor, 'report.view')
    this.deps.modules.assertEnabled('electronics')
  }

  private timeZone(): string {
    const store = this.deps.store.get()
    if (!store) throw new AppError('SETUP_REQUIRED', 'Set up the store before running reports')
    return store.timeZone
  }
}

function isPending(serial: string): boolean {
  return serial.startsWith('PENDING-SERIAL-')
}
