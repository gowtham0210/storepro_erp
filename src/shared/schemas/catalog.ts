/**
 * Validation for the product catalogue (M09), shared by the product screens
 * and the main-process handlers. Rules that need the database (barcodes
 * already in use, a category that exists, the unit's fraction rule) are
 * checked again by CatalogService.
 */
import { z } from 'zod'
import { money, optionalMoney, optionalQuantity, optionalText, requiredText } from '../validation'

const id = z.number().int().positive()

export const BARCODE_MAX_LENGTH = 64

export const MAX_PRODUCT_FIELDS = 6

export const categoryName = requiredText('a category name', 60)

export const fieldName = requiredText('the field name', 30)

export const fieldValue = optionalText('the field value', 80)

export const customValues = z
  .array(
    z.object({
      productFieldId: id,
      value: fieldValue
    })
  )
  .max(MAX_PRODUCT_FIELDS, `At most ${MAX_PRODUCT_FIELDS} fields per product`)
  .refine(
    (items) => new Set(items.map((item) => item.productFieldId)).size === items.length,
    'A field is listed twice'
  )

export const unitCode = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Enter a short code, e.g. "tray"')
  .max(12, 'Unit codes have at most 12 characters')
  .regex(/^[a-z][a-z0-9]*$/, 'Use lowercase letters and numbers, starting with a letter')

export const unitName = requiredText('the unit name', 40)

export const productName = requiredText('the product name', 120)

export const hsnCode = z
  .string()
  .trim()
  .transform((value) => (value === '' ? null : value))
  .pipe(
    z
      .string()
      .regex(/^\d{4}(\d{2}){0,2}$/, 'HSN codes have 4, 6 or 8 digits')
      .nullable()
  )
  .nullable()

export const variantName = optionalText('the pack size', 40)

export const variantLocation = optionalText('the location', 60)

export const sku = z
  .string()
  .trim()
  .max(40, 'SKUs have at most 40 characters')
  .regex(/^[^\s]*$/, "SKUs can't contain spaces")
  .transform((value) => (value === '' ? null : value))
  .nullable()

/** One barcode: printable characters without spaces, as a scanner types it. */
export const barcode = z
  .string()
  .trim()
  .min(1, 'Enter the barcode')
  .max(BARCODE_MAX_LENGTH, `Barcodes have at most ${BARCODE_MAX_LENGTH} characters`)
  .regex(/^[\x21-\x7e]+$/, 'Barcodes are letters, digits and symbols without spaces')

/** Barcodes as typed in one field: separated by commas, spaces or new lines. */
export function splitBarcodes(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,]+/)
        .map((code) => code.trim())
        .filter(Boolean)
    )
  ]
}

export const barcodeList = z
  .array(barcode)
  .max(20, 'At most 20 barcodes per item')
  .refine((codes) => new Set(codes).size === codes.length, 'A barcode is listed twice')

/** Prices are entered in the store's currency; `minorUnits` comes from it. */
export function variantFields(minorUnits = 2) {
  return {
    variantName,
    sku,
    unitCode: z.string().min(1, 'Choose a unit'),
    sellingPriceMinor: money('the selling price', { minorUnits }),
    mrpMinor: optionalMoney('the MRP', { minorUnits }),
    costPriceMinor: optionalMoney('the cost price', { minorUnits }),
    reorderLevelMilli: optionalQuantity('the low-stock level', { allowsFraction: true }),
    location: variantLocation.optional(),
    barcodes: barcodeList
  }
}

function checkPrices(
  value: { sellingPriceMinor: number; mrpMinor: number | null },
  ctx: z.RefinementCtx
): void {
  if (value.mrpMinor !== null && value.sellingPriceMinor > value.mrpMinor) {
    ctx.addIssue({
      code: 'custom',
      path: ['sellingPriceMinor'],
      message: "The selling price can't be more than the MRP"
    })
  }
}

export const variantInputSchema = z.object(variantFields()).superRefine(checkPrices)

export const productFields = {
  name: productName,
  categoryId: id.nullable(),
  taxClassId: id,
  hsnCode,
  tracksInventory: z.boolean(),
  returnable: z.boolean().optional(),
  customValues: customValues.optional()
}

export const newProductSchema = z.object({
  ...productFields,
  variants: z
    .array(variantInputSchema)
    .min(1, 'Add at least one pack size')
    .max(50, 'At most 50 pack sizes per product')
})

export const productUpdateSchema = z.object({ productId: id, ...productFields })

export const newVariantSchema = z
  .object({ productId: id, ...variantFields() })
  .superRefine(checkPrices)

export const variantUpdateSchema = z
  .object({ variantId: id, ...variantFields() })
  .superRefine(checkPrices)

export const productListFilterSchema = z.object({
  search: z.string().max(200).optional(),
  categoryId: id.optional(),
  status: z.enum(['active', 'archived', 'all']).optional(),
  notSoldDays: z.number().int().min(1).max(3650).optional(),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(200).optional()
})

export const bulkItemListFilterSchema = z.object({
  search: z.string().max(200).optional(),
  categoryId: id.optional(),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(200).optional()
})

export const BULK_UPDATE_MAX_ITEMS = 500

export function bulkItemFields(minorUnits = 2) {
  const fields = variantFields(minorUnits)
  return {
    variantId: id,
    sellingPriceMinor: fields.sellingPriceMinor.optional(),
    mrpMinor: fields.mrpMinor.optional(),
    costPriceMinor: fields.costPriceMinor.optional(),
    reorderLevelMilli: fields.reorderLevelMilli.optional(),
    location: variantLocation.optional(),
    categoryId: id.nullable().optional()
  }
}

export const bulkItemChangeSchema = z
  .object(bulkItemFields())
  .refine(
    (item) =>
      item.sellingPriceMinor !== undefined ||
      item.mrpMinor !== undefined ||
      item.costPriceMinor !== undefined ||
      item.reorderLevelMilli !== undefined ||
      item.location !== undefined ||
      item.categoryId !== undefined,
    'Change at least one field'
  )

export const bulkUpdateSchema = z.object({
  items: z
    .array(bulkItemChangeSchema)
    .min(1, 'Choose at least one item')
    .max(BULK_UPDATE_MAX_ITEMS, `At most ${BULK_UPDATE_MAX_ITEMS} items can be updated at once`)
    .refine(
      (items) => new Set(items.map((item) => item.variantId)).size === items.length,
      'An item is listed twice'
    )
})

export const bulkSetActiveSchema = z.object({
  variantIds: z
    .array(id)
    .min(1, 'Choose at least one item')
    .max(BULK_UPDATE_MAX_ITEMS, `At most ${BULK_UPDATE_MAX_ITEMS} items can be updated at once`)
    .refine((ids) => new Set(ids).size === ids.length, 'An item is listed twice'),
  active: z.boolean()
})

export const linkPackSchema = z.object({
  variantId: id,
  stockVariantId: id,
  factorMilli: z.number().int().min(1).max(100_000_000)
})

export const productSearchSchema = z.object({
  query: z.string().max(200),
  limit: z.number().int().min(1).max(50).optional()
})

export const idSchemas = {
  product: z.object({ productId: id }),
  productActive: z.object({ productId: id, active: z.boolean() }),
  variant: z.object({ variantId: id }),
  variantActive: z.object({ variantId: id, active: z.boolean() }),
  category: z.object({ categoryId: id, name: categoryName }),
  categoryActive: z.object({ categoryId: id, active: z.boolean() }),
  field: z.object({ productFieldId: id, name: fieldName }),
  fieldActive: z.object({ productFieldId: id, active: z.boolean() })
}

/** Field names as people read them: audit log changes. */
export const PRODUCT_FIELD_LABELS: Record<string, string> = {
  name: 'name',
  category: 'category',
  taxClass: 'tax rate',
  hsnCode: 'HSN code',
  tracksInventory: 'tracks stock',
  returnable: 'can be returned',
  tracksSerials: 'tracks serial numbers',
  warrantyMonths: 'warranty (months)',
  variantName: 'pack size',
  sku: 'SKU',
  unit: 'unit',
  sellingPrice: 'selling price',
  mrp: 'MRP',
  costPrice: 'cost price',
  reorderLevel: 'low-stock level',
  location: 'location',
  barcodes: 'barcodes',
  rate: 'rate'
}
