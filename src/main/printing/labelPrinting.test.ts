import type { LabelPrinterConfig, PrinterConfig, PrinterDeviceInfo } from '@shared/ipc/contract'
import { DEFAULT_LABEL_FIELDS } from '@shared/labelSheet'
import { TEST_STORE } from '@shared/test/stores'
import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'
import {
  PrintingService,
  type PrinterAdapter,
  type PrintHtmlOptions,
  type PrintPageSize
} from './printingService'

const DEVICES: PrinterDeviceInfo[] = [
  { name: 'Zebra ZD220', displayName: 'Zebra ZD220', isDefault: false },
  { name: 'EPSON-TM-T82', displayName: 'Epson TM-T82', isDefault: true }
]

const RECEIPT_WITH_PRINTER: PrinterConfig = {
  printerName: 'EPSON-TM-T82',
  paperWidthMm: 80,
  printMode: 'driver',
  autoPrintReceipt: false,
  openCashDrawer: false
}

interface Sent {
  html: string
  printerName: string | null
  pageSize: PrintPageSize | undefined
  margins: 'none' | undefined
}

/** A printer adapter that remembers every HTML print job sent to it. */
function recordingAdapter(): PrinterAdapter & { sent: Sent[] } {
  const adapter = {
    sent: [] as Sent[],
    async listPrinters() {
      return DEVICES
    },
    async printHtml(html: string, options: PrintHtmlOptions): Promise<void> {
      adapter.sent.push({
        html,
        printerName: options.printerName,
        pageSize: options.pageSize,
        margins: options.margins
      })
    },
    async printEscPos(): Promise<void> {
      throw new Error('ESC/POS is never used for labels')
    }
  }
  return adapter
}

describe('Label settings and multi-item label printing', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let adapter: ReturnType<typeof recordingAdapter>
  let service: PrintingService
  let tea: number
  let coffee: number

  function serviceFor(a: PrinterAdapter): PrintingService {
    return new PrintingService({
      db: getDb(),
      printers: bed.printers,
      sales: bed.sales,
      products: bed.products,
      store: bed.stores,
      modules: bed.moduleService,
      audit: bed.auditLog,
      adapter: a
    })
  }

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const gst5 = taxClassId(bed, 'GST 5%')
    const teaProduct = bed.productService.create(bed.actor(), {
      name: '3 Roses Tea',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({
          variantName: '250g',
          sku: 'TEA-250',
          unitCode: 'pcs',
          sellingPriceMinor: 4500,
          mrpMinor: 5000,
          location: 'Aisle 2',
          barcodes: ['8900077000243']
        })
      ]
    })
    const coffeeProduct = bed.productService.create(bed.actor(), {
      name: 'Filter Coffee',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({
          variantName: '500g',
          sku: 'COFFEE-500',
          unitCode: 'pcs',
          sellingPriceMinor: 12000,
          mrpMinor: null,
          location: 'Rack B1',
          barcodes: ['8900077000999']
        })
      ]
    })
    tea = teaProduct.variants[0]!.variantId
    coffee = coffeeProduct.variants[0]!.variantId
    adapter = recordingAdapter()
    service = serviceFor(adapter)
  })

  it('defaults label config, saves and reads back, falls back when damaged, and audits changes', async () => {
    expect(service.getLabelPrinterConfig(bed.actor())).toEqual({
      printerName: null,
      sizeId: 'roll-50x30',
      fields: DEFAULT_LABEL_FIELDS
    })

    const next: LabelPrinterConfig = {
      printerName: 'Zebra ZD220',
      sizeId: 'a4-24',
      fields: {
        shopName: false,
        price: true,
        mrp: false,
        sku: true,
        packedDate: false,
        location: true
      }
    }
    const saved = service.setLabelPrinterConfig(bed.actor(), next)
    expect(saved).toEqual(next)
    expect(service.getLabelPrinterConfig(bed.actor())).toEqual(next)

    // Saving the same config again writes no duplicate audit entry.
    service.setLabelPrinterConfig(bed.actor(), next)
    const entries = bed.audit().filter((e) => e.action === 'printer.updated')
    expect(entries).toHaveLength(1)
    expect(JSON.parse(entries[0]!.details!)).toEqual({
      changes: {
        labelPrinter: { from: 'Same as receipt printer', to: 'Zebra ZD220' },
        labelSize: {
          from: '50 × 30 mm roll',
          to: 'A4 sheet, 24 labels (64 × 34 mm)'
        },
        labelFields: {
          from: 'shop name, price, MRP, packed date',
          to: 'price, SKU, location'
        }
      }
    })

    // All fields may be switched off at once.
    const allOff: LabelPrinterConfig = {
      printerName: null,
      sizeId: 'roll-50x30',
      fields: {
        shopName: false,
        price: false,
        mrp: false,
        sku: false,
        packedDate: false,
        location: false
      }
    }
    expect(service.setLabelPrinterConfig(bed.actor(), allOff)).toEqual(allOff)

    // Damaged JSON and schema-invalid JSON both fall back to the default config.
    getDb().run(
      "UPDATE app_settings SET setting_value = 'not-json{' WHERE setting_key = 'labelprinterconfig'"
    )
    expect(service.getLabelPrinterConfig(bed.actor())).toEqual({
      printerName: null,
      sizeId: 'roll-50x30',
      fields: DEFAULT_LABEL_FIELDS
    })

    getDb().run(
      `UPDATE app_settings SET setting_value = ? WHERE setting_key = 'labelprinterconfig'`,
      [JSON.stringify({ printerName: null, sizeId: 'bad-size', fields: {} })]
    )
    expect(service.getLabelPrinterConfig(bed.actor())).toEqual({
      printerName: null,
      sizeId: 'roll-50x30',
      fields: DEFAULT_LABEL_FIELDS
    })
  })

  it('allows a cashier to read label config but refuses to save it', async () => {
    await bed.signInAs('cashier')
    expect(service.getLabelPrinterConfig(bed.actor())).toEqual({
      printerName: null,
      sizeId: 'roll-50x30',
      fields: DEFAULT_LABEL_FIELDS
    })

    const err = await rejection(() =>
      service.setLabelPrinterConfig(bed.actor(), {
        printerName: 'Zebra ZD220',
        sizeId: 'roll-50x30',
        fields: DEFAULT_LABEL_FIELDS
      })
    )
    expect(err.code).toBe('FORBIDDEN')
  })

  it('prints on the label printer when set, falls back to the receipt printer, and refuses when neither is set', async () => {
    const missing = await rejection(() =>
      service.printLabels(bed.actor(), { items: [{ variantId: tea, copies: 1 }] })
    )
    expect(missing.code).toBe('CONFLICT')
    expect(missing.message).toBe(
      'Choose a printer for labels first, in Settings under Label printer.'
    )
    expect(adapter.sent).toHaveLength(0)

    service.setPrinterConfig(bed.actor(), RECEIPT_WITH_PRINTER)
    const viaReceipt = await service.printLabels(bed.actor(), {
      items: [{ variantId: tea, copies: 1 }]
    })
    expect(viaReceipt.printerName).toBe('EPSON-TM-T82')
    expect(adapter.sent[0]!.printerName).toBe('EPSON-TM-T82')

    service.setLabelPrinterConfig(bed.actor(), {
      printerName: 'Zebra ZD220',
      sizeId: 'roll-50x30',
      fields: DEFAULT_LABEL_FIELDS
    })
    const viaLabel = await service.printLabels(bed.actor(), {
      items: [{ variantId: tea, copies: 1 }]
    })
    expect(viaLabel.printerName).toBe('Zebra ZD220')
    expect(adapter.sent[1]!.printerName).toBe('Zebra ZD220')
  })

  it('passes roll dimensions and margins none for rolls, and A4 with margins none for sheets', async () => {
    service.setPrinterConfig(bed.actor(), RECEIPT_WITH_PRINTER)

    await service.printLabels(bed.actor(), {
      items: [{ variantId: tea, copies: 1 }],
      sizeId: 'roll-38x25'
    })
    expect(adapter.sent[0]!.pageSize).toEqual({ widthMm: 38, heightMm: 25 })
    expect(adapter.sent[0]!.margins).toBe('none')

    await service.printLabels(bed.actor(), {
      items: [{ variantId: tea, copies: 1 }],
      sizeId: 'a4-24'
    })
    expect(adapter.sent[1]!.pageSize).toBe('A4')
    expect(adapter.sent[1]!.margins).toBe('none')
  })

  it('uses saved size and fields by default and lets the input override them', async () => {
    service.setLabelPrinterConfig(bed.actor(), {
      printerName: 'Zebra ZD220',
      sizeId: 'a4-24',
      fields: {
        shopName: false,
        price: true,
        mrp: false,
        sku: true,
        packedDate: false,
        location: false
      }
    })

    const savedPreview = service.previewLabels(bed.actor(), {
      items: [{ variantId: tea, copies: 1 }]
    })
    expect(savedPreview.sizeId).toBe('a4-24')
    expect(savedPreview.first.storeText).toBeNull()
    expect(savedPreview.first.mrpText).toBeNull()
    expect(savedPreview.first.metaText).toBe('SKU TEA-250')

    await service.printLabels(bed.actor(), { items: [{ variantId: tea, copies: 1 }] })
    expect(adapter.sent[0]!.pageSize).toBe('A4')
    expect(adapter.sent[0]!.html).not.toContain('<div class="store">')
    expect(adapter.sent[0]!.html).toContain('SKU TEA-250')

    const overriddenPreview = service.previewLabels(bed.actor(), {
      items: [{ variantId: tea, copies: 1 }],
      sizeId: 'roll-50x25',
      fields: { ...DEFAULT_LABEL_FIELDS }
    })
    expect(overriddenPreview.sizeId).toBe('roll-50x25')
    expect(overriddenPreview.first.storeText).toBe(TEST_STORE.name)
    expect(overriddenPreview.first.mrpText).toBe('MRP ₹50.00')

    await service.printLabels(bed.actor(), {
      items: [{ variantId: tea, copies: 1 }],
      sizeId: 'roll-50x25',
      fields: { ...DEFAULT_LABEL_FIELDS }
    })
    expect(adapter.sent[1]!.pageSize).toEqual({ widthMm: 50, heightMm: 25 })
    expect(adapter.sent[1]!.html).toContain(`<div class="store">${TEST_STORE.name}</div>`)
  })

  it('renders multiple items in the order given and returns the total labelCount', async () => {
    service.setPrinterConfig(bed.actor(), RECEIPT_WITH_PRINTER)

    const preview = service.previewLabels(bed.actor(), {
      items: [
        { variantId: tea, copies: 2 },
        { variantId: coffee, copies: 3 }
      ]
    })
    expect(preview.labelCount).toBe(5)
    expect(preview.first.title).toBe('3 Roses Tea · 250g')

    const printed = await service.printLabels(bed.actor(), {
      items: [
        { variantId: tea, copies: 2 },
        { variantId: coffee, copies: 3 }
      ]
    })
    expect(printed.labelCount).toBe(5)

    const html = adapter.sent[0]!.html
    const teaIndex = html.indexOf('3 Roses Tea · 250g')
    const coffeeIndex = html.indexOf('Filter Coffee · 500g')
    expect(teaIndex).toBeGreaterThan(-1)
    expect(coffeeIndex).toBeGreaterThan(teaIndex)
    expect(html.split('3 Roses Tea · 250g')).toHaveLength(3)
    expect(html.split('Filter Coffee · 500g')).toHaveLength(4)
  })

  it('rejects an unknown item with NOT_FOUND and prints nothing', async () => {
    service.setPrinterConfig(bed.actor(), RECEIPT_WITH_PRINTER)

    const previewErr = await rejection(() =>
      service.previewLabels(bed.actor(), { items: [{ variantId: 999_999, copies: 1 }] })
    )
    expect(previewErr.code).toBe('NOT_FOUND')

    const printErr = await rejection(() =>
      service.printLabels(bed.actor(), {
        items: [
          { variantId: tea, copies: 1 },
          { variantId: 999_999, copies: 1 }
        ]
      })
    )
    expect(printErr.code).toBe('NOT_FOUND')
    expect(adapter.sent).toHaveLength(0)
  })

  it('rejects 501 labels across two items with VALIDATION_FAILED on items', async () => {
    service.setPrinterConfig(bed.actor(), RECEIPT_WITH_PRINTER)

    const previewErr = await rejection(() =>
      service.previewLabels(bed.actor(), {
        items: [
          { variantId: tea, copies: 300 },
          { variantId: coffee, copies: 201 }
        ]
      })
    )
    expect(previewErr.code).toBe('VALIDATION_FAILED')
    expect(previewErr.details).toEqual([
      { path: 'items', message: 'Print at most 500 labels at a time' }
    ])

    const printErr = await rejection(() =>
      service.printLabels(bed.actor(), {
        items: [
          { variantId: tea, copies: 300 },
          { variantId: coffee, copies: 201 }
        ]
      })
    )
    expect(printErr.code).toBe('VALIDATION_FAILED')
    expect(printErr.details).toEqual([
      { path: 'items', message: 'Print at most 500 labels at a time' }
    ])
    expect(adapter.sent).toHaveLength(0)
  })

  it('prints the item location only when location is switched on', async () => {
    service.setPrinterConfig(bed.actor(), RECEIPT_WITH_PRINTER)

    const withoutLocation = service.previewLabels(bed.actor(), {
      items: [{ variantId: tea, copies: 1 }],
      fields: { ...DEFAULT_LABEL_FIELDS, location: false }
    })
    expect(withoutLocation.first.metaText).toBeNull()

    const withLocation = service.previewLabels(bed.actor(), {
      items: [{ variantId: tea, copies: 1 }],
      fields: { ...DEFAULT_LABEL_FIELDS, location: true }
    })
    expect(withLocation.first.metaText).toBe('Aisle 2')

    await service.printLabels(bed.actor(), {
      items: [{ variantId: tea, copies: 1 }],
      fields: { ...DEFAULT_LABEL_FIELDS, location: true }
    })
    expect(adapter.sent[0]!.html).toContain('Aisle 2')
  })

  it('reads today’s price from the database after a price change', async () => {
    service.setPrinterConfig(bed.actor(), RECEIPT_WITH_PRINTER)

    expect(
      service.previewLabels(bed.actor(), { items: [{ variantId: tea, copies: 1 }] }).first.priceText
    ).toBe('₹45.00')

    bed.productService.updateVariant(bed.actor(), {
      variantId: tea,
      variantName: '250g',
      sku: 'TEA-250',
      unitCode: 'pcs',
      sellingPriceMinor: 5200,
      mrpMinor: 6000,
      costPriceMinor: 3800,
      reorderLevelMilli: null,
      location: 'Aisle 2',
      barcodes: ['8900077000243']
    })

    const updatedPreview = service.previewLabels(bed.actor(), {
      items: [{ variantId: tea, copies: 1 }]
    })
    expect(updatedPreview.first.priceText).toBe('₹52.00')

    await service.printLabels(bed.actor(), { items: [{ variantId: tea, copies: 1 }] })
    expect(adapter.sent[0]!.html).toContain('₹52.00')
    expect(adapter.sent[0]!.html).not.toContain('₹45.00')
  })

  it('refuses duplicate items, 0 copies, and startAt 66 in schema validation', async () => {
    const ipc = createRealIpc(bed)

    const duplicate = await ipc.send('labels:preview', {
      items: [
        { variantId: tea, copies: 1 },
        { variantId: tea, copies: 2 }
      ]
    })
    expect(duplicate).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } })

    const zeroCopies = await ipc.send('labels:preview', {
      items: [{ variantId: tea, copies: 0 }]
    })
    expect(zeroCopies).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } })

    const badStartAt = await ipc.send('labels:print', {
      items: [{ variantId: tea, copies: 1 }],
      startAt: 66
    })
    expect(badStartAt).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } })
  })
})
