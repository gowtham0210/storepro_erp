import { z } from 'zod'
import type { ProductDetail, ProductFieldInfo, UnitInfo, VariantDetail } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { toDecimalString } from '@shared/money'
import { formatQuantity, QUANTITY_SCALE } from '@shared/quantity'
import {
  barcodeList,
  hsnCode,
  productName,
  sku,
  splitBarcodes,
  variantLocation,
  variantName
} from '@shared/schemas/catalog'
import { money, optionalMoney, optionalQuantity } from '@shared/validation'

/**
 * Product and pack-size forms: every field a string, as form controls hold
 * them. Field names match the IPC input, so the main process's field errors
 * land on the right control. The rules are the shared ones the handlers apply
 * again.
 */
export interface ProductFormValues {
  name: string
  categoryId: string
  taxClassId: string
  hsnCode: string
  tracksInventory: 'yes' | 'no'
  returnable: 'yes' | 'no'
  customValues: Record<string, string>
}

export interface VariantFormValues {
  variantName: string
  sku: string
  unitCode: string
  sellingPriceMinor: string
  mrpMinor: string
  costPriceMinor: string
  reorderLevelMilli: string
  location: string
  barcodes: string
}

export const productFormSchema = z.object({
  name: productName,
  categoryId: z.string().transform((value) => (value === '' ? null : Number(value))),
  taxClassId: z.string().min(1, 'Choose a tax rate').transform(Number),
  hsnCode,
  tracksInventory: z.enum(['yes', 'no']).transform((value) => value === 'yes'),
  returnable: z.enum(['yes', 'no']).transform((value) => value === 'yes'),
  customValues: z.record(
    z.string(),
    z.string().trim().max(80, 'The field value must be 80 characters or fewer')
  )
})

export function variantFormSchema(minorUnits: number, units: readonly UnitInfo[]) {
  return z
    .object({
      variantName,
      sku: sku.transform((value) => value ?? null),
      unitCode: z.string().min(1, 'Choose a unit'),
      sellingPriceMinor: money('the selling price', { minorUnits }),
      mrpMinor: optionalMoney('the MRP', { minorUnits }),
      costPriceMinor: optionalMoney('the cost price', { minorUnits }),
      reorderLevelMilli: optionalQuantity('the low-stock level', { allowsFraction: true }),
      location: variantLocation,
      barcodes: z.string().transform(splitBarcodes).pipe(barcodeList)
    })
    .superRefine((value, ctx) => {
      if (value.mrpMinor !== null && value.sellingPriceMinor > value.mrpMinor) {
        ctx.addIssue({
          code: 'custom',
          path: ['sellingPriceMinor'],
          message: "The selling price can't be more than the MRP"
        })
      }
      const unit = units.find((u) => u.unitCode === value.unitCode)
      if (
        unit &&
        !unit.allowsFraction &&
        value.reorderLevelMilli !== null &&
        value.reorderLevelMilli % QUANTITY_SCALE !== 0
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['reorderLevelMilli'],
          message: `${unit.name} are counted in whole numbers`
        })
      }
    })
}

export function emptyProductForm(
  defaultTaxClassId: number | undefined,
  fields: readonly ProductFieldInfo[] = []
): ProductFormValues {
  const customValues: Record<string, string> = {}
  for (const field of fields) {
    if (field.active) customValues[String(field.productFieldId)] = ''
  }
  return {
    name: '',
    categoryId: '',
    taxClassId: defaultTaxClassId === undefined ? '' : String(defaultTaxClassId),
    hsnCode: '',
    tracksInventory: 'yes',
    returnable: 'yes',
    customValues
  }
}

export function emptyVariantForm(): VariantFormValues {
  return {
    variantName: '',
    sku: '',
    unitCode: 'pcs',
    sellingPriceMinor: '',
    mrpMinor: '',
    costPriceMinor: '',
    reorderLevelMilli: '',
    location: '',
    barcodes: ''
  }
}

export function productFormFrom(
  product: ProductDetail,
  fields: readonly ProductFieldInfo[] = []
): ProductFormValues {
  const saved = new Map(
    (product.customValues ?? []).map((entry) => [entry.productFieldId, entry.value])
  )
  const customValues: Record<string, string> = {}
  for (const field of fields) {
    if (field.active) {
      customValues[String(field.productFieldId)] = saved.get(field.productFieldId) ?? ''
    }
  }
  return {
    name: product.name,
    categoryId: product.categoryId === null ? '' : String(product.categoryId),
    taxClassId: String(product.taxClassId),
    hsnCode: product.hsnCode ?? '',
    tracksInventory: product.tracksInventory ? 'yes' : 'no',
    returnable: product.returnable ? 'yes' : 'no',
    customValues
  }
}

export function variantFormFrom(variant: VariantDetail, minorUnits: number): VariantFormValues {
  const amount = (minor: number | null): string =>
    minor === null ? '' : toDecimalString(minor, minorUnits)
  return {
    variantName: variant.variantName ?? '',
    sku: variant.sku,
    unitCode: variant.unitCode,
    sellingPriceMinor: amount(variant.sellingPriceMinor),
    mrpMinor: amount(variant.mrpMinor),
    costPriceMinor: amount(variant.costPriceMinor),
    reorderLevelMilli:
      variant.reorderLevelMilli === null ? '' : formatQuantity(variant.reorderLevelMilli),
    location: variant.location ?? '',
    barcodes: variant.barcodes.join(', ')
  }
}

/**
 * The main process names a new product's pack-size fields `variants.0.â€¦`;
 * the form shows that pack size's fields without the prefix.
 */
export function withoutVariantPrefix(error: unknown): unknown {
  if (!(error instanceof AppError) || !Array.isArray(error.details)) return error
  return new AppError(
    error.code,
    error.message,
    (error.details as { path?: unknown; message?: unknown }[]).map((issue) => ({
      ...issue,
      path: typeof issue.path === 'string' ? issue.path.replace(/^variants\.\d+\./, '') : issue.path
    }))
  )
}

/**
 * Map `customValues.0.value` issues from the main process onto `customValues` so
 * they render near the custom fields section rather than being lost.
 */
export function normalizeCustomValuesError(error: unknown): unknown {
  if (!(error instanceof AppError) || !Array.isArray(error.details)) return error
  return new AppError(
    error.code,
    error.message,
    (error.details as { path?: unknown; message?: unknown }[]).map((issue) => ({
      ...issue,
      path:
        typeof issue.path === 'string' && /^customValues\.\d+(\.|$)/.test(issue.path)
          ? 'customValues'
          : issue.path
    }))
  )
}

/**
 * Build the IPC `customValues` list for create/update. Returns `undefined` when
 * there are no active fields (or nothing filled on create) so the key is omitted.
 */
export function customValuesPayload(
  fields: readonly ProductFieldInfo[],
  values: Record<string, string>,
  mode: 'create' | 'update'
): { productFieldId: number; value: string | null }[] | undefined {
  const active = fields.filter((f) => f.active)
  if (active.length === 0) return undefined
  const entries = active.map((f) => {
    const trimmed = (values[String(f.productFieldId)] ?? '').trim()
    return {
      productFieldId: f.productFieldId,
      value: trimmed === '' ? null : trimmed
    }
  })
  if (mode === 'create') {
    const filled = entries.filter(
      (entry): entry is { productFieldId: number; value: string } => entry.value !== null
    )
    return filled.length > 0 ? filled : undefined
  }
  return entries
}
