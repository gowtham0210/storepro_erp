import { z } from 'zod'
import {
  invoicePrinterConfigSchema,
  labelPrinterConfigSchema,
  previewReceiptSchema,
  printerConfigSchema,
  printLabelsSchema,
  printInvoiceSchema,
  printReceiptSchema,
  a4ExtrasSchema,
  storeLogoSchema,
  weighBarcodeSettingsSchema
} from '@shared/schemas/printing'
import type { PrintingService } from '../../printing/printingService'
import type { HandlerDefinition } from '../serviceHost'

type Channel =
  | 'printers:list'
  | 'printers:get-config'
  | 'printers:set-config'
  | 'printers:test-print'
  | 'printers:get-invoice-config'
  | 'printers:set-invoice-config'
  | 'printers:test-invoice-print'
  | 'printers:get-label-config'
  | 'printers:set-label-config'
  | 'printers:get-a4-extras'
  | 'printers:set-a4-extras'
  | 'invoices:get-logo'
  | 'invoices:set-logo'
  | 'invoices:preview'
  | 'invoices:print'
  | 'receipts:preview'
  | 'receipts:print'
  | 'labels:preview'
  | 'labels:print'
  | 'grocery:get-weigh-barcode'
  | 'grocery:set-weigh-barcode'

export function createPrintingHandlers(printing: PrintingService): {
  [C in Channel]: HandlerDefinition<C>
} {
  return {
    'printers:list': {
      access: 'settings.view',
      input: z.void(),
      handle: (_, { actor }) => printing.listPrinters(actor)
    },
    'printers:get-config': {
      access: 'signed-in',
      input: z.void(),
      handle: (_, { actor }) => printing.getPrinterConfig(actor)
    },
    'printers:set-config': {
      access: 'settings.edit',
      input: printerConfigSchema,
      handle: (input, { actor }) => printing.setPrinterConfig(actor, input)
    },
    'printers:test-print': {
      access: 'settings.edit',
      input: z.void(),
      handle: (_, { actor }) => printing.testPrint(actor)
    },
    'printers:get-invoice-config': {
      access: 'signed-in',
      input: z.void(),
      handle: (_, { actor }) => printing.getInvoicePrinterConfig(actor)
    },
    'printers:set-invoice-config': {
      access: 'settings.edit',
      input: invoicePrinterConfigSchema,
      handle: (input, { actor }) => printing.setInvoicePrinterConfig(actor, input)
    },
    'printers:test-invoice-print': {
      access: 'settings.edit',
      input: z.void(),
      handle: (_, { actor }) => printing.testInvoicePrint(actor)
    },
    'printers:get-label-config': {
      access: 'product.view',
      input: z.void(),
      handle: (_, { actor }) => printing.getLabelPrinterConfig(actor)
    },
    'printers:set-label-config': {
      access: 'settings.edit',
      input: labelPrinterConfigSchema,
      handle: (input, { actor }) => printing.setLabelPrinterConfig(actor, input)
    },
    'printers:get-a4-extras': {
      access: 'signed-in',
      input: z.void(),
      handle: (_, { actor }) => printing.getA4Extras(actor)
    },
    'printers:set-a4-extras': {
      access: 'settings.edit',
      input: a4ExtrasSchema,
      handle: (input, { actor }) => printing.setA4Extras(actor, input)
    },
    'invoices:get-logo': {
      access: 'signed-in',
      input: z.void(),
      handle: (_, { actor }) => printing.getStoreLogo(actor)
    },
    'invoices:set-logo': {
      access: 'settings.edit',
      input: storeLogoSchema,
      handle: (input, { actor }) => printing.setStoreLogo(actor, input)
    },
    'invoices:preview': {
      access: 'sale.view',
      input: previewReceiptSchema,
      handle: (input, { actor }) => printing.previewInvoiceA4(actor, input)
    },
    'invoices:print': {
      access: 'sale.view',
      overridable: true,
      input: printInvoiceSchema,
      handle: (input, { actor }) => printing.printInvoiceA4(actor, input)
    },
    'receipts:preview': {
      access: 'sale.view',
      input: previewReceiptSchema,
      handle: (input, { actor }) => printing.previewReceipt(actor, input)
    },
    'receipts:print': {
      access: 'sale.view',
      overridable: true,
      input: printReceiptSchema,
      handle: (input, { actor }) => printing.printReceipt(actor, input)
    },
    'labels:preview': {
      access: 'product.view',
      input: printLabelsSchema,
      handle: (input, { actor }) => printing.previewLabels(actor, input)
    },
    'labels:print': {
      access: 'product.view',
      input: printLabelsSchema,
      handle: (input, { actor }) => printing.printLabels(actor, input)
    },
    'grocery:get-weigh-barcode': {
      access: 'product.view',
      input: z.void(),
      handle: (_, { actor }) => printing.getWeighBarcodeSettings(actor)
    },
    'grocery:set-weigh-barcode': {
      access: 'settings.edit',
      module: 'grocery',
      input: weighBarcodeSettingsSchema,
      handle: (input, { actor }) => printing.setWeighBarcodeSettings(actor, input)
    }
  }
}
