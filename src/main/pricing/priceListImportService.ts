import { parseCsv, toCsv } from '@shared/csv'
import type {
  PriceListImportCommitResult,
  PriceListImportInput,
  PriceListImportPreview,
  PriceListImportRowPreview,
  ProductImportRowIssue,
  ProductImportTemplate
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { formatMoney, parseMoney, type CurrencyFormat } from '@shared/money'
import { itemName } from '../catalog/productRepository'
import { isBusinessDate } from '@shared/storeTime'
import type { AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import type { Database } from '../db/database'
import type { MarginGuard } from './marginGuard'
import type { PriceListRepository } from './priceListRepository'

const MAX_PRICE_MINOR = 1_000_000_000
const MAX_QUANTITY_MILLI = 1_000_000_000

/** The columns, and other headings people use for them. Headings match ignoring case and spaces. */
const COLUMNS = {
  sku: ['sku', 'item_code', 'code', 'product_code'],
  price: ['price', 'selling_price', 'list_price'],
  minQuantity: ['min_quantity', 'minimum_quantity', 'min_qty', 'quantity_from', 'from_quantity'],
  validFrom: ['from', 'valid_from', 'start', 'start_date', 'from_date'],
  validTo: ['to', 'valid_to', 'end', 'end_date', 'to_date']
} as const

type Column = keyof typeof COLUMNS

const TEMPLATE_COLUMNS: {
  header: string
  required: boolean
  description: string
  example: string
}[] = [
  {
    header: 'sku',
    required: true,
    description: 'The product’s SKU, exactly as in the catalogue',
    example: 'RICE-5KG'
  },
  { header: 'price', required: true, description: 'The price in this list', example: '305.00' },
  {
    header: 'min_quantity',
    required: false,
    description: 'The price applies from this quantity up. Empty means any quantity',
    example: '10'
  },
  {
    header: 'from',
    required: false,
    description: 'First day the price applies (YYYY-MM-DD). Empty means no start',
    example: ''
  },
  {
    header: 'to',
    required: false,
    description: 'Last day the price applies (YYYY-MM-DD). Empty means no end',
    example: ''
  }
]

interface ValidRow {
  variantId: number
  priceMinor: number
  minQuantityMilli: number
  validFrom: string | null
  validTo: string | null
}

const normalise = (header: string): string =>
  header
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')

/**
 * M10-10: import prices into a price list from CSV, like the product and
 * customer importers: every row is checked and shown before anything is
 * saved, a batch with any bad row is refused, and a good batch is saved in
 * one transaction with one audit entry. A row for a price that is already in
 * the list (same product, quantity and days) changes that price.
 */
export class PriceListImportService {
  constructor(
    private readonly deps: {
      db: Database
      lists: PriceListRepository
      margins: MarginGuard
      audit: AuditLog
      currency: () => CurrencyFormat
    }
  ) {}

  getTemplate(actor: Actor): ProductImportTemplate {
    assertCan(actor, 'price.manage')
    return {
      filename: 'storepro-prices-template.csv',
      csvText: toCsv([
        TEMPLATE_COLUMNS.map((c) => c.header),
        TEMPLATE_COLUMNS.map((c) => c.example),
        ['RICE-5KG', '290.00', '50', '', '']
      ]),
      columns: TEMPLATE_COLUMNS
    }
  }

  preview(actor: Actor, input: PriceListImportInput): PriceListImportPreview {
    assertCan(actor, 'price.manage')
    return this.evaluate(input).preview
  }

  commit(actor: Actor, input: PriceListImportInput): PriceListImportCommitResult {
    assertCan(actor, 'price.manage')
    const { db, lists, audit } = this.deps
    return db.transaction(() => {
      const { preview, valid } = this.evaluate(input)
      if (preview.totalRows === 0) {
        throw new AppError('VALIDATION_FAILED', 'The CSV file has no price rows to import.')
      }
      if (preview.errorRowCount > 0) {
        throw new AppError(
          'VALIDATION_FAILED',
          `Cannot import: ${preview.errorRowCount} of ${preview.totalRows} row(s) have errors. Fix them and check the file again.`
        )
      }
      const { warned } = this.deps.margins.assert(
        valid.flatMap((row) => {
          const variant = lists.variantById(row.variantId)
          return variant ? [{ variant, priceMinor: row.priceMinor }] : []
        }),
        input.acknowledgeLowPrice
      )
      let added = 0
      let updated = 0
      for (const row of valid) {
        const rule = { priceListId: input.priceListId, ...row }
        const same = lists.findSameRule(rule)
        if (same) {
          if (same.priceMinor !== row.priceMinor) {
            lists.updateItem(same.priceListItemId, row)
            updated++
          }
        } else {
          lists.insertItem(rule)
          added++
        }
      }
      const list = lists.find(input.priceListId)
      audit.change({
        action: 'price_list.imported',
        actor,
        entity: { type: 'price_list', id: input.priceListId },
        details: {
          list: list?.name ?? null,
          added,
          updated,
          ...(warned > 0 ? { lowPriceAccepted: warned } : {})
        }
      })
      return { added, updated }
    })
  }

  private evaluate(input: PriceListImportInput): {
    preview: PriceListImportPreview
    valid: ValidRow[]
  } {
    const { lists, currency } = this.deps
    const list = lists.find(input.priceListId)
    if (!list) throw new AppError('NOT_FOUND', 'That price list was not found.')
    if (list.archived) throw new AppError('CONFLICT', 'That price list is archived.')

    let parsed
    try {
      parsed = parseCsv(input.csvText)
    } catch (error) {
      throw new AppError('VALIDATION_FAILED', error instanceof Error ? error.message : 'Bad CSV')
    }
    const headerFor = new Map<Column, string>()
    for (const header of parsed.headers) {
      const key = normalise(header)
      for (const [column, names] of Object.entries(COLUMNS) as [Column, readonly string[]][]) {
        if (!headerFor.has(column) && names.includes(key)) headerFor.set(column, header)
      }
    }
    if (parsed.rows.length > 0 && (!headerFor.has('sku') || !headerFor.has('price'))) {
      throw new AppError(
        'VALIDATION_FAILED',
        'The CSV needs "sku" and "price" columns. Download the template to see the columns.'
      )
    }

    const minorUnits = currency().minorUnits
    const seen = new Map<string, number>()
    const rows: PriceListImportRowPreview[] = []
    const valid: ValidRow[] = []

    for (const raw of parsed.rows) {
      const cell = (column: Column): string => {
        const header = headerFor.get(column)
        return header === undefined ? '' : (raw.values[header] ?? '').trim()
      }
      const issues: ProductImportRowIssue[] = []
      const problem = (field: string, message: string): void => {
        issues.push({ field, message })
      }

      const sku = cell('sku')
      const variant = sku === '' ? null : lists.variantBySku(sku)
      if (sku === '') problem('sku', 'Enter the SKU')
      else if (!variant) problem('sku', 'No active product has this SKU')

      let priceMinor: number | null = null
      const priceText = cell('price').replace(/[₹,\s]/g, '')
      if (priceText === '') problem('price', 'Enter the price')
      else {
        try {
          priceMinor = parseMoney(priceText, minorUnits)
          if (priceMinor < 0 || priceMinor > MAX_PRICE_MINOR) {
            problem('price', 'The price is out of range')
            priceMinor = null
          }
        } catch {
          problem('price', 'Enter a price, like 305.00')
        }
      }

      if (
        variant &&
        priceMinor !== null &&
        variant.mrpMinor !== null &&
        priceMinor > variant.mrpMinor
      ) {
        problem(
          'price',
          `The price cannot be over the MRP of ${formatMoney(variant.mrpMinor, currency())}`
        )
        priceMinor = null
      }

      let minQuantityMilli = 0
      const quantityText = cell('minQuantity')
      if (quantityText !== '') {
        const match = /^(\d+)(?:\.(\d{0,3}))?$/.exec(quantityText)
        const milli = match
          ? Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'))
          : NaN
        if (!Number.isSafeInteger(milli) || milli <= 0 || milli > MAX_QUANTITY_MILLI) {
          problem('min_quantity', 'Enter a quantity above zero, like 10')
        } else minQuantityMilli = milli
      }

      const day = (column: Column, field: string): string | null => {
        const text = cell(column)
        if (text === '') return null
        if (!isBusinessDate(text)) {
          problem(field, 'Enter a real date as YYYY-MM-DD')
          return null
        }
        return text
      }
      const validFrom = day('validFrom', 'from')
      const validTo = day('validTo', 'to')
      if (validFrom !== null && validTo !== null && validFrom > validTo) {
        problem('to', 'The last day cannot be before the first day')
      }

      if (variant && issues.length === 0) {
        const key = [variant.variantId, minQuantityMilli, validFrom ?? '', validTo ?? ''].join('|')
        const earlier = seen.get(key)
        if (earlier !== undefined) problem('sku', `Row ${earlier} sets the same price rule`)
        else seen.set(key, raw.rowNumber)
      }

      const ok = issues.length === 0
      if (ok && variant !== null && priceMinor !== null) {
        valid.push({
          variantId: variant.variantId,
          priceMinor,
          minQuantityMilli,
          validFrom,
          validTo
        })
      }
      rows.push({
        rowNumber: raw.rowNumber,
        sku,
        productName: variant ? itemName(variant.productName, variant.variantName) : null,
        priceMinor,
        minQuantityMilli,
        validFrom,
        validTo,
        valid: ok,
        issues
      })
    }
    return {
      preview: {
        totalRows: rows.length,
        validRowCount: valid.length,
        errorRowCount: rows.length - valid.length,
        rows
      },
      valid
    }
  }
}
