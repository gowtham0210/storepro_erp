import type { BulkItemChange, BulkItemRow } from '@shared/ipc/contract'
import { toDecimalString } from '@shared/money'
import { formatQuantity } from '@shared/quantity'
import { variantLocation } from '@shared/schemas/catalog'
import { money, optionalMoney, optionalQuantity } from '@shared/validation'

export type BulkField =
  'sellingPriceMinor' | 'mrpMinor' | 'costPriceMinor' | 'reorderLevelMilli' | 'location'

export type BulkErrorField = BulkField | 'categoryId' | 'row'

export type BulkErrors = Record<number, Partial<Record<BulkErrorField, string>>>
export type BulkFieldEdits = Record<number, Partial<Record<BulkField, string>>>
export type BulkCategoryEdits = Record<number, number | null>
export type BulkFieldCounts = Record<BulkField | 'categoryId', number>

export interface BulkChangesResult {
  items: BulkItemChange[]
  rowIds: number[]
  errors: BulkErrors
  counts: BulkFieldCounts
}

export const BULK_FIELDS: readonly BulkField[] = [
  'sellingPriceMinor',
  'mrpMinor',
  'costPriceMinor',
  'reorderLevelMilli',
  'location'
]

const VALID_ERROR_FIELDS = new Set<BulkErrorField>([...BULK_FIELDS, 'categoryId', 'row'])

/** The stored value of one cell formatted as editable text. */
export function textOf(row: BulkItemRow, field: BulkField, minorUnits: number): string {
  switch (field) {
    case 'sellingPriceMinor':
      return toDecimalString(row.sellingPriceMinor, minorUnits)
    case 'mrpMinor':
      return row.mrpMinor === null ? '' : toDecimalString(row.mrpMinor, minorUnits)
    case 'costPriceMinor':
      return row.costPriceMinor === null ? '' : toDecimalString(row.costPriceMinor, minorUnits)
    case 'reorderLevelMilli':
      return row.reorderLevelMilli === null ? '' : formatQuantity(row.reorderLevelMilli)
    case 'location':
      return row.location ?? ''
  }
}

type ParsedField =
  { ok: true; value: number | string | null; changed: boolean } | { ok: false; error: string }

function parseField(
  row: BulkItemRow,
  field: BulkField,
  text: string,
  minorUnits: number
): ParsedField {
  switch (field) {
    case 'sellingPriceMinor': {
      const result = money('the selling price', { minorUnits }).safeParse(text)
      if (!result.success) {
        return { ok: false, error: result.error.issues[0]?.message ?? 'Check the selling price' }
      }
      return { ok: true, value: result.data, changed: result.data !== row.sellingPriceMinor }
    }
    case 'mrpMinor': {
      const result = optionalMoney('the MRP', { minorUnits }).safeParse(text)
      if (!result.success) {
        return { ok: false, error: result.error.issues[0]?.message ?? 'Check the MRP' }
      }
      return { ok: true, value: result.data, changed: result.data !== row.mrpMinor }
    }
    case 'costPriceMinor': {
      const result = optionalMoney('the cost price', { minorUnits }).safeParse(text)
      if (!result.success) {
        return { ok: false, error: result.error.issues[0]?.message ?? 'Check the cost price' }
      }
      return { ok: true, value: result.data, changed: result.data !== row.costPriceMinor }
    }
    case 'reorderLevelMilli': {
      const result = optionalQuantity('the low-stock level', {
        allowsFraction: row.allowsFraction
      }).safeParse(text)
      if (!result.success) {
        return { ok: false, error: result.error.issues[0]?.message ?? 'Check the low-stock level' }
      }
      return { ok: true, value: result.data, changed: result.data !== row.reorderLevelMilli }
    }
    case 'location': {
      const result = variantLocation.safeParse(text)
      if (!result.success) {
        return { ok: false, error: result.error.issues[0]?.message ?? 'Check the location' }
      }
      return { ok: true, value: result.data, changed: result.data !== (row.location ?? null) }
    }
  }
}

/** True when the typed text differs from the stored value after parsing, or is invalid. */
export function isFieldChanged(
  row: BulkItemRow,
  field: BulkField,
  text: string | undefined,
  minorUnits: number
): boolean {
  if (text === undefined) return false
  const parsed = parseField(row, field, text, minorUnits)
  return !parsed.ok || parsed.changed
}

/** True when any editable cell on this row or its product category has changed. */
export function isRowChanged(
  row: BulkItemRow,
  rowEdits: Partial<Record<BulkField, string>> | undefined,
  categoryEdit: number | null | undefined,
  minorUnits: number
): boolean {
  if (categoryEdit !== undefined && categoryEdit !== row.categoryId) return true
  if (!rowEdits) return false
  return BULK_FIELDS.some((field) => isFieldChanged(row, field, rowEdits[field], minorUnits))
}

function emptyCounts(): BulkFieldCounts {
  return {
    sellingPriceMinor: 0,
    mrpMinor: 0,
    costPriceMinor: 0,
    reorderLevelMilli: 0,
    location: 0,
    categoryId: 0
  }
}

/**
 * Pick one known pack size per product to carry any product-level category edit,
 * preferring a pack size that already has variant-level edits.
 */
function pickCategoryCarriers(
  rows: readonly BulkItemRow[],
  edits: BulkFieldEdits,
  categoryEdits: BulkCategoryEdits,
  minorUnits: number
): Map<number, number> {
  const firstByProduct = new Map<number, number>()
  const preferredByProduct = new Map<number, number>()
  for (const row of rows) {
    const nextCategory = categoryEdits[row.productId]
    if (nextCategory === undefined || nextCategory === row.categoryId) continue
    if (!firstByProduct.has(row.productId)) {
      firstByProduct.set(row.productId, row.variantId)
    }
    if (
      !preferredByProduct.has(row.productId) &&
      isRowChanged(row, edits[row.variantId], undefined, minorUnits)
    ) {
      preferredByProduct.set(row.productId, row.variantId)
    }
  }
  const carriers = new Map<number, number>()
  for (const [productId, variantId] of firstByProduct) {
    carriers.set(productId, preferredByProduct.get(productId) ?? variantId)
  }
  return carriers
}

/**
 * Validate typed bulk edits against the shared schemas and build the IPC payload,
 * parallel `rowIds` index map, per-row field errors and per-field change counts.
 */
export function buildChanges(
  rows: readonly BulkItemRow[],
  edits: BulkFieldEdits,
  categoryEdits: BulkCategoryEdits,
  minorUnits: number
): BulkChangesResult {
  const items: BulkItemChange[] = []
  const rowIds: number[] = []
  const errors: BulkErrors = {}
  const counts = emptyCounts()
  const categoryCarriers = pickCategoryCarriers(rows, edits, categoryEdits, minorUnits)

  for (const row of rows) {
    const rowEdits = edits[row.variantId]
    const rowErrors: Partial<Record<BulkErrorField, string>> = {}
    const change: BulkItemChange = { variantId: row.variantId }
    let hasChange = false

    let effectiveSelling: number | null = row.sellingPriceMinor
    let effectiveMrp: number | null = row.mrpMinor
    let mrpValid = true

    const sellingText = rowEdits?.sellingPriceMinor
    if (sellingText !== undefined) {
      const parsed = parseField(row, 'sellingPriceMinor', sellingText, minorUnits)
      if (!parsed.ok) {
        rowErrors.sellingPriceMinor = parsed.error
        effectiveSelling = null
      } else {
        effectiveSelling = parsed.value as number
        if (parsed.changed) {
          change.sellingPriceMinor = effectiveSelling
          hasChange = true
          counts.sellingPriceMinor++
        }
      }
    }

    const mrpText = rowEdits?.mrpMinor
    if (mrpText !== undefined) {
      const parsed = parseField(row, 'mrpMinor', mrpText, minorUnits)
      if (!parsed.ok) {
        rowErrors.mrpMinor = parsed.error
        mrpValid = false
      } else {
        effectiveMrp = parsed.value as number | null
        if (parsed.changed) {
          change.mrpMinor = effectiveMrp
          hasChange = true
          counts.mrpMinor++
        }
      }
    }

    const costText = rowEdits?.costPriceMinor
    if (costText !== undefined) {
      const parsed = parseField(row, 'costPriceMinor', costText, minorUnits)
      if (!parsed.ok) {
        rowErrors.costPriceMinor = parsed.error
      } else if (parsed.changed) {
        change.costPriceMinor = parsed.value as number | null
        hasChange = true
        counts.costPriceMinor++
      }
    }

    const reorderText = rowEdits?.reorderLevelMilli
    if (reorderText !== undefined) {
      const parsed = parseField(row, 'reorderLevelMilli', reorderText, minorUnits)
      if (!parsed.ok) {
        rowErrors.reorderLevelMilli = parsed.error
      } else if (parsed.changed) {
        change.reorderLevelMilli = parsed.value as number | null
        hasChange = true
        counts.reorderLevelMilli++
      }
    }

    const locationText = rowEdits?.location
    if (locationText !== undefined) {
      const parsed = parseField(row, 'location', locationText, minorUnits)
      if (!parsed.ok) {
        rowErrors.location = parsed.error
      } else if (parsed.changed) {
        change.location = parsed.value as string | null
        hasChange = true
        counts.location++
      }
    }

    const nextCategory = categoryEdits[row.productId]
    if (
      nextCategory !== undefined &&
      nextCategory !== row.categoryId &&
      categoryCarriers.get(row.productId) === row.variantId
    ) {
      change.categoryId = nextCategory
      hasChange = true
      counts.categoryId++
    }

    const touchedPriceOrMrp =
      change.sellingPriceMinor !== undefined || change.mrpMinor !== undefined
    if (
      (touchedPriceOrMrp || hasChange) &&
      effectiveSelling !== null &&
      mrpValid &&
      effectiveMrp !== null &&
      effectiveSelling > effectiveMrp
    ) {
      rowErrors.sellingPriceMinor = "The selling price can't be more than the MRP"
    }

    if (Object.keys(rowErrors).length > 0) {
      errors[row.variantId] = rowErrors
    }
    if (hasChange) {
      items.push(change)
      rowIds.push(row.variantId)
    }
  }

  return { items, rowIds, errors, counts }
}

/** Map server `VALIDATION_FAILED` issue paths (`items.N.field` or `items.N`) back to `variantId`. */
export function errorsFromServer(details: unknown, rowIds: readonly number[]): BulkErrors {
  if (!Array.isArray(details)) return {}
  const errors: BulkErrors = {}
  for (const raw of details) {
    if (typeof raw !== 'object' || raw === null) continue
    const path = (raw as { path?: unknown }).path
    const message = (raw as { message?: unknown }).message
    if (typeof path !== 'string' || typeof message !== 'string') continue
    const match = /^items\.(\d+)(?:\.(.+))?$/.exec(path)
    if (!match) continue
    const variantId = rowIds[Number(match[1])]
    if (variantId === undefined) continue
    const rawField = match[2]
    const field: BulkErrorField =
      rawField !== undefined && VALID_ERROR_FIELDS.has(rawField as BulkErrorField)
        ? (rawField as BulkErrorField)
        : 'row'
    const rowErrors = errors[variantId] ?? {}
    if (rowErrors[field] === undefined) {
      rowErrors[field] = message
    }
    errors[variantId] = rowErrors
  }
  return errors
}

const COUNT_LABELS: Record<keyof BulkFieldCounts, [singular: string, plural: string]> = {
  sellingPriceMinor: ['selling price', 'selling prices'],
  mrpMinor: ['MRP', 'MRPs'],
  costPriceMinor: ['cost price', 'cost prices'],
  reorderLevelMilli: ['low-stock level', 'low-stock levels'],
  location: ['location', 'locations'],
  categoryId: ['category', 'categories']
}

/** Plain-English summary of changed field counts, e.g. "5 selling prices, 2 MRPs, 1 category". */
export function formatChangeSummary(counts: BulkFieldCounts): string {
  const parts: string[] = []
  for (const key of [...BULK_FIELDS, 'categoryId'] as const) {
    const count = counts[key]
    if (count > 0) {
      const [singular, plural] = COUNT_LABELS[key]
      parts.push(`${count} ${count === 1 ? singular : plural}`)
    }
  }
  return parts.join(', ')
}
