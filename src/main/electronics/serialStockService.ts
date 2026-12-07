import { parseCsv } from '@shared/csv'
import type {
  EnableSerialTrackingInput,
  SerialImportInput,
  SerialImportPreview,
  SerialImportResult,
  SerialSettings
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { checkIdentifiers } from '@shared/serials'
import { assertCan, type Actor } from '../auth/access'
import { invalid } from '../catalog/catalogService'
import type { Database } from '../db/database'
import type { InventoryService } from '../inventory/inventoryService'
import type { ModuleService } from '../modules/moduleService'
import type { SerialRepository } from './serialRepository'
import { statusWords, type SerialService } from './serialService'

export interface SerialStockServiceDeps {
  db: Database
  serials: SerialRepository
  serialService: SerialService
  inventory: InventoryService
  modules: ModuleService
}

/** The most rows one serial CSV may hold. */
export const SERIAL_IMPORT_MAX_ROWS = 5000

/** Header names accepted for each column, compared without case, spaces or underscores. */
const COLUMN_NAMES = {
  product: ['product', 'sku', 'barcode', 'productcode', 'item'],
  primary: ['serialprimary', 'serial', 'serialnumber', 'imei', 'imei1'],
  secondary: ['serialsecondary', 'imei2', 'secondimei']
} as const

function findColumn(headers: readonly string[], names: readonly string[]): string | undefined {
  return headers.find((h) => names.includes(h.toLowerCase().replace(/[\s_-]/g, '')))
}

interface ImportRow {
  rowNumber: number
  variantId: number
  productName: string
  serialPrimary: string
  serialSecondary: string | null
}

/**
 * M25-05: the two ways a shop with devices already on the shelf goes live. The Enable serial
 * tracking flow for a product that has stock, and CSV import of serial numbers for opening
 * stock. Both are all or nothing. Both reuse the stock adjustment, so stock and devices move
 * together and the history shows what happened.
 */
export class SerialStockService {
  constructor(private readonly deps: SerialStockServiceDeps) {}

  /**
   * Count the product's units out, switch tracking on, and count the devices back in with
   * their serial numbers, in one step (docs/electronics.md §8). The number of serials entered
   * for an item becomes its new stock; the stock history shows the count out and the count in.
   * If anything fails, nothing is saved: stock is unchanged and tracking stays off.
   */
  enableTracking(actor: Actor, input: EnableSerialTrackingInput): SerialSettings {
    assertCan(actor, 'product.manage')
    assertCan(actor, 'stock.adjust')
    const { db, serials, serialService, inventory, modules } = this.deps
    modules.assertEnabled('electronics')
    db.transaction(() => {
      const blocker = serialService.enableFlowBlocker(input.productId)
      if (blocker) throw new AppError('CONFLICT', blocker, { field: 'tracksSerials' })
      const product = serials.productForTracking(input.productId)
      if (!product) throw new AppError('NOT_FOUND', 'That product no longer exists.')

      const given = new Map<number, EnableSerialTrackingInput['lines'][number]['entries']>()
      for (const line of input.lines) {
        if (!product.variants.some((v) => v.variantId === line.variantId)) {
          throw invalid('serials.lines', 'Serial numbers were given for an item of another product')
        }
        if (given.has(line.variantId)) {
          throw invalid('serials.lines', 'An item has serial numbers listed twice')
        }
        given.set(line.variantId, line.entries)
      }
      for (const variant of product.variants) {
        const entries = given.get(variant.variantId) ?? []
        if (variant.onHandMilli > 0 && entries.length === 0) {
          const units = variant.onHandMilli / 1000
          throw invalid(
            `serials.lines.${variant.variantId}`,
            `${variant.name}: enter the serial number of each of the ${units} ${units === 1 ? 'device' : 'devices'} in stock`
          )
        }
      }

      // 1. Count out. Tracking is still off, so no serial numbers are asked for.
      const withStock = product.variants.filter((v) => v.onHandMilli > 0)
      if (withStock.length > 0) {
        inventory.adjust(actor, {
          reasonCode: 'other',
          notes: 'Moved to serial tracking',
          items: withStock.map((v) => ({
            variantId: v.variantId,
            quantityDeltaMilli: -v.onHandMilli
          }))
        })
      }

      // 2. Switch on. The stock is zero now, so the rule allows it.
      serialService.setTracking(actor, {
        productId: input.productId,
        tracksSerials: true,
        warrantyMonths: input.warrantyMonths
      })

      // 3. Count in, with a device for every unit.
      const incoming = product.variants.filter((v) => (given.get(v.variantId)?.length ?? 0) > 0)
      if (incoming.length > 0) {
        inventory.adjust(actor, {
          reasonCode: 'opening_stock',
          notes: 'Serial numbers entered',
          items: incoming.map((v) => ({
            variantId: v.variantId,
            quantityDeltaMilli: (given.get(v.variantId)?.length ?? 0) * 1000
          })),
          serials: {
            lines: incoming.map((v) => ({
              variantId: v.variantId,
              add: [...(given.get(v.variantId) ?? [])]
            })),
            ...(input.placeholderReason === undefined
              ? {}
              : { placeholderReason: input.placeholderReason }),
            ...(input.confirmImeiWarnings === undefined
              ? {}
              : { confirmImeiWarnings: input.confirmImeiWarnings })
          }
        })
      }
    })
    return serialService.getSettings(actor, input.productId)
  }

  /** What a serial CSV would do, worked out without saving anything. */
  previewImport(actor: Actor, input: SerialImportInput): SerialImportPreview {
    assertCan(actor, 'data.import')
    this.deps.modules.assertEnabled('electronics')
    return this.evaluate(input.csv).preview
  }

  /**
   * Bring in every device of a good CSV as one opening-stock adjustment, in one transaction.
   * Any error in the file stops all of it. IMEI check-digit warnings need a confirmation.
   */
  commitImport(actor: Actor, input: SerialImportInput): SerialImportResult {
    assertCan(actor, 'data.import')
    assertCan(actor, 'stock.adjust')
    const { db, inventory, modules } = this.deps
    modules.assertEnabled('electronics')
    return db.transaction(() => {
      const { preview, rows } = this.evaluate(input.csv)
      if (preview.errors.length > 0) {
        throw new AppError(
          'VALIDATION_FAILED',
          `The file has ${preview.errors.length} ${preview.errors.length === 1 ? 'problem' : 'problems'}. Nothing was imported.`,
          preview.errors
            .slice(0, 50)
            .map((e) => ({ path: `rows.${e.rowNumber}`, message: e.message }))
        )
      }
      if (rows.length === 0) throw invalid('csv', 'The file has no devices')
      if (preview.warnings.length > 0 && !input.confirmImeiWarnings) {
        throw new AppError(
          'CONFLICT',
          `${preview.warnings.length} IMEI ${preview.warnings.length === 1 ? 'number does' : 'numbers do'} not pass the check digit test. Check them, or confirm to keep them.`,
          { requiresConfirmation: true, warnings: preview.warnings.map((w) => w.message) }
        )
      }
      const byVariant = new Map<number, ImportRow[]>()
      for (const row of rows) {
        byVariant.set(row.variantId, [...(byVariant.get(row.variantId) ?? []), row])
      }
      const created = inventory.adjust(actor, {
        reasonCode: 'opening_stock',
        notes: 'Serial numbers imported from a file',
        items: [...byVariant].map(([variantId, list]) => ({
          variantId,
          quantityDeltaMilli: list.length * 1000
        })),
        serials: {
          lines: [...byVariant].map(([variantId, list]) => ({
            variantId,
            add: list.map((r) => ({
              serialPrimary: r.serialPrimary,
              serialSecondary: r.serialSecondary
            }))
          })),
          confirmImeiWarnings: true
        }
      })
      return { adjustmentNumber: created.adjustmentNumber, deviceCount: rows.length }
    })
  }

  /** Read and check the whole file. Every problem is listed with its row. */
  private evaluate(csv: string): { preview: SerialImportPreview; rows: ImportRow[] } {
    const { serials } = this.deps
    const doc = parseCsv(csv)
    const productCol = findColumn(doc.headers, COLUMN_NAMES.product)
    const primaryCol = findColumn(doc.headers, COLUMN_NAMES.primary)
    const secondaryCol = findColumn(doc.headers, COLUMN_NAMES.secondary)
    const errors: { rowNumber: number; message: string }[] = []
    const warnings: { rowNumber: number; message: string }[] = []
    if (!productCol || !primaryCol) {
      errors.push({
        rowNumber: 1,
        message:
          'The first line must name the columns: product (SKU or barcode), serial_primary, and optionally serial_secondary'
      })
    }
    if (doc.rows.length > SERIAL_IMPORT_MAX_ROWS) {
      errors.push({
        rowNumber: 1,
        message: `The file has ${doc.rows.length} rows; at most ${SERIAL_IMPORT_MAX_ROWS} can be imported at once`
      })
    }
    const rows: ImportRow[] = []
    if (productCol && primaryCol && doc.rows.length <= SERIAL_IMPORT_MAX_ROWS) {
      const seen = new Map<string, number>()
      for (const { rowNumber, values } of doc.rows) {
        const problem = (message: string): void => {
          errors.push({ rowNumber, message })
        }
        const code = (values[productCol] ?? '').trim()
        if (code === '') {
          problem('The product (SKU or barcode) is empty')
          continue
        }
        const variantId = serials.variantIdByCode(code)
        const variant = variantId === undefined ? undefined : serials.variantInfo(variantId)
        if (!variant) {
          problem(`No product has the SKU or barcode ${code}`)
          continue
        }
        if (!variant.tracksSerials) {
          problem(`${variant.name} does not track serial numbers`)
          continue
        }
        const primaryText = (values[primaryCol] ?? '').trim()
        if (primaryText === '') {
          problem(
            'The serial number is empty. A device with no serial number is brought in on screen, with a manager’s permission and a reason'
          )
          continue
        }
        const checked = checkIdentifiers(
          primaryText,
          secondaryCol ? (values[secondaryCol] ?? '') : null
        )
        if (!checked.ok) {
          problem(checked.message)
          continue
        }
        for (const message of checked.warnings) warnings.push({ rowNumber, message })
        let clash = false
        for (const value of [checked.serialPrimary, checked.serialSecondary]) {
          if (value === null) continue
          const earlier = seen.get(value)
          if (earlier !== undefined) {
            problem(`${value} is also on row ${earlier}`)
            clash = true
            continue
          }
          seen.set(value, rowNumber)
          const holder = serials.findHolder(
            value,
            /^\d{15}$/.test(value) ? { imei: true } : { imei: false, productId: variant.productId }
          )
          if (holder) {
            problem(
              `${value} is already in StorePro: ${holder.productName}, ${statusWords(holder.status)}`
            )
            clash = true
          }
        }
        if (clash) continue
        rows.push({
          rowNumber,
          variantId: variant.variantId,
          productName: variant.name,
          serialPrimary: checked.serialPrimary,
          serialSecondary: checked.serialSecondary
        })
      }
    }
    const counts = new Map<string, number>()
    for (const row of rows) counts.set(row.productName, (counts.get(row.productName) ?? 0) + 1)
    return {
      rows,
      preview: {
        rowCount: doc.rows.length,
        deviceCount: errors.length === 0 ? rows.length : 0,
        products: [...counts].map(([name, count]) => ({ name, count })),
        errors: errors.slice(0, 200),
        warnings: warnings.slice(0, 200),
        canImport: errors.length === 0 && rows.length > 0
      }
    }
  }
}
