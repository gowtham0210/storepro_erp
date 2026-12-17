import { z } from 'zod'
import { isUpiId } from '../a4Extras'
import { isStoreLogoDataUrl } from '../a4Page'
import { MAX_LABELS } from '../labelSheet'

export const printerConfigSchema = z.object({
  printerName: z
    .string()
    .trim()
    .max(200, 'Printer name must be 200 characters or fewer')
    .nullable()
    .transform((v) => (v === '' ? null : v)),
  paperWidthMm: z.union([z.literal(58), z.literal(80)]),
  printMode: z.enum(['driver', 'escpos']),
  autoPrintReceipt: z.boolean(),
  openCashDrawer: z.boolean()
})

/**
 * A4-02: the invoice printer setting. A shop cannot switch it on without choosing a printer,
 * and "only printer" needs it on. While it is the only printer, checkout always prints the invoice.
 */
export const invoicePrinterConfigSchema = z
  .object({
    enabled: z.boolean(),
    printerName: z
      .string()
      .trim()
      .max(200, 'Printer name must be 200 characters or fewer')
      .nullable()
      .transform((v) => (v === '' ? null : v)),
    paperSize: z.enum(['A4', 'A5']),
    copies: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
    onlyPrinter: z.boolean(),
    autoPrintAfterCheckout: z.enum(['none', 'invoice'])
  })
  .superRefine((value, ctx) => {
    if (value.enabled && value.printerName === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['printerName'],
        message: 'Choose the invoice printer before you switch A4 invoices on'
      })
    }
    if (value.onlyPrinter && !value.enabled) {
      ctx.addIssue({
        code: 'custom',
        path: ['onlyPrinter'],
        message: 'Switch A4 invoices on before you make this the only printer'
      })
    }
  })
  .transform((value) => ({
    ...value,
    autoPrintAfterCheckout: value.onlyPrinter ? ('invoice' as const) : value.autoPrintAfterCheckout
  }))

/** A4-16: the shop's logo as a PNG or JPEG data URL under 150 KB, or null to remove it. */
export const storeLogoSchema = z.object({
  dataUrl: z
    .string()
    .refine(isStoreLogoDataUrl, 'Choose a PNG or JPEG picture smaller than 150 KB')
    .nullable()
})

/** A4-20: the terms for each kind of A4 document, the signatory's title and a picture of the signature. */
export const a4ExtrasSchema = z.object({
  terms: z.object({
    invoice: z.string().trim().max(1000),
    estimate: z.string().trim().max(1000),
    sale_order: z.string().trim().max(1000),
    delivery_challan: z.string().trim().max(1000)
  }),
  titles: z
    .object({
      invoice: z.string().trim().max(40),
      estimate: z.string().trim().max(40),
      sale_order: z.string().trim().max(40),
      delivery_challan: z.string().trim().max(40)
    })
    .default({ invoice: '', estimate: '', sale_order: '', delivery_challan: '' }),
  signatoryTitle: z.string().trim().max(60),
  signatureImage: z
    .string()
    .refine(isStoreLogoDataUrl, 'Choose a PNG or JPEG picture smaller than 150 KB')
    .nullable(),
  upiId: z
    .string()
    .trim()
    .max(100)
    .refine((v) => v === '' || isUpiId(v), 'Write the UPI id like shop@bank')
})

export const previewReceiptSchema = z.object({
  saleId: z.number().int().positive(),
  isReprint: z.boolean().optional()
})

export const printReceiptSchema = z.object({
  saleId: z.number().int().positive(),
  isReprint: z.boolean().optional(),
  overrideId: z.string().trim().min(1).optional()
})

/** A4-14: the A4 invoice can also be saved as a PDF file. */
export const printInvoiceSchema = printReceiptSchema.extend({ pdf: z.boolean().optional() })

export const labelSizeIdSchema = z.enum([
  'roll-50x30',
  'roll-50x25',
  'roll-38x25',
  'roll-100x50',
  'a4-24',
  'a4-65'
])

export const labelFieldsSchema = z.object({
  shopName: z.boolean(),
  price: z.boolean(),
  mrp: z.boolean(),
  sku: z.boolean(),
  packedDate: z.boolean(),
  location: z.boolean()
})

export const labelPrinterConfigSchema = z.object({
  printerName: z
    .string()
    .trim()
    .max(200, 'Printer name must be 200 characters or fewer')
    .nullable()
    .transform((v) => (v === '' ? null : v)),
  sizeId: labelSizeIdSchema,
  fields: labelFieldsSchema
})

export const printLabelsSchema = z.object({
  items: z
    .array(
      z.object({
        variantId: z.number().int().positive(),
        copies: z.number().int().min(1).max(MAX_LABELS)
      })
    )
    .min(1, 'Choose at least one item')
    .max(MAX_LABELS, `Print at most ${MAX_LABELS} items at a time`)
    .superRefine((items, ctx) => {
      const seen = new Set<number>()
      items.forEach((item, index) => {
        if (seen.has(item.variantId)) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'variantId'],
            message: 'Each item can only be listed once'
          })
        }
        seen.add(item.variantId)
      })
    }),
  packedDate: z
    .string()
    .trim()
    .max(30, 'Packed date must be 30 characters or fewer')
    .nullable()
    .optional(),
  sizeId: labelSizeIdSchema.optional(),
  fields: labelFieldsSchema.optional(),
  startAt: z.number().int().min(1).max(65).optional()
})

export const PRINTER_FIELD_LABELS: Record<string, string> = {
  printer: 'printer',
  paperWidth: 'paper width',
  mode: 'print mode',
  autoPrint: 'auto-print receipt',
  cashDrawer: 'cash drawer kick',
  a4Enabled: 'A4 invoices',
  a4Printer: 'invoice printer',
  a4Paper: 'invoice paper size',
  a4Copies: 'invoice copies',
  a4Logo: 'invoice logo',
  a4Only: 'A4 is the only printer',
  a4AutoPrint: 'auto-print invoice after checkout',
  labelPrinter: 'label printer',
  labelSize: 'label size',
  labelFields: 'label fields',
  enabled: 'scale barcodes enabled',
  weightPrefix: 'weight prefix',
  pricePrefix: 'price prefix'
}

export const weighBarcodeSettingsSchema = z
  .object({
    enabled: z.boolean(),
    weightPrefix: z
      .string()
      .trim()
      .regex(/^\d{2}$/, 'Weight barcode prefix must be 2 digits (e.g. 20)'),
    pricePrefix: z
      .string()
      .trim()
      .regex(/^\d{2}$/, 'Price barcode prefix must be 2 digits (e.g. 21)')
  })
  .refine((val) => val.weightPrefix !== val.pricePrefix, {
    path: ['pricePrefix'],
    message: 'Weight and price prefixes must be different'
  })
