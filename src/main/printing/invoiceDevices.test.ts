import type { InvoicePrinterConfig } from '@shared/ipc/contract'
import { luhnValid } from '@shared/serials'
import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../db/test/testDb'
import { ExchangeRepository } from '../returns/exchangeRepository'
import { ReturnPolicyRepository } from '../returns/returnPolicyRepository'
import { setUpStore, taxClassId, variant } from '../test/store'
import { PrintingService, type PrinterAdapter } from './printingService'

const LASER: InvoicePrinterConfig = {
  enabled: true,
  printerName: 'HP LaserJet',
  paperSize: 'A4',
  onlyPrinter: false,
  autoPrintAfterCheckout: 'none'
}

/** A 15-digit IMEI with a correct check digit, made from a counter. */
function imei(n: number): string {
  const body = `35${String(100_000_000_000 + n).slice(-12)}`
  for (let check = 0; check < 10; check += 1) {
    if (luhnValid(`${body}${check}`)) return `${body}${check}`
  }
  throw new Error('no check digit')
}

describe('Devices on the A4 invoice (A4-07)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let service: PrintingService
  let sent: string[]
  let phone: number
  let cash: number
  let key = 0
  const PRICE = 1_500_000

  const unitId = (serial: string): number =>
    bed.serialService.find(bed.actor(), serial)[0]!.serialUnitId

  const receive = (variantId: number, devices: Array<[string, string?]>): void => {
    bed.inventoryService.adjust(bed.actor(), {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId, quantityDeltaMilli: devices.length * 1000 }],
      serials: {
        lines: [
          {
            variantId,
            add: devices.map(([serialPrimary, serialSecondary]) => ({
              serialPrimary,
              ...(serialSecondary ? { serialSecondary } : {})
            }))
          }
        ]
      }
    })
  }

  beforeEach(async () => {
    key = 0
    sent = []
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const made = bed.productService.create(bed.actor(), {
      name: 'Phone X',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 18%'),
      hsnCode: '8517',
      tracksInventory: true,
      variants: [
        variant({ sku: 'PHONE-X', unitCode: 'pcs', sellingPriceMinor: PRICE, mrpMinor: PRICE * 2 })
      ]
    })
    bed.serialService.setTracking(bed.actor(), {
      productId: made.productId,
      tracksSerials: true,
      warrantyMonths: 12
    })
    phone = made.variants[0]!.variantId
    cash = bed.paymentService.listMethods().find((m) => m.methodCode === 'cash')!.paymentMethodId
    const adapter: PrinterAdapter = {
      async listPrinters() {
        return [{ name: 'HP LaserJet', displayName: 'HP LaserJet', isDefault: false }]
      },
      async printHtml(html) {
        sent.push(html)
      },
      async printEscPos() {
        throw new Error('never')
      }
    }
    service = new PrintingService({
      db: getDb(),
      printers: bed.printers,
      sales: bed.sales,
      customers: bed.customerRepository,
      returnPolicy: new ReturnPolicyRepository(getDb(), bed.clock),
      serials: bed.serialService,
      products: bed.products,
      store: bed.stores,
      modules: bed.moduleService,
      audit: bed.auditLog,
      exchanges: new ExchangeRepository(getDb(), bed.clock),
      returns: bed.returnRepository,
      adapter
    })
    service.setInvoicePrinterConfig(bed.actor(), LASER)
  })

  const sellOne = (serial: string, priceMinor = PRICE) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `chk-${++key}`,
      lines: [
        {
          variantId: phone,
          quantityMilli: 1000,
          unitPriceMinor: priceMinor,
          serialUnitIds: [unitId(serial)]
        }
      ],
      payments: [{ paymentMethodId: cash, amountMinor: priceMinor, tenderedMinor: priceMinor }]
    })

  const exchange = (
    sale: ReturnType<typeof sellOne>,
    back: string,
    replacement: string,
    replacementMinor: number,
    settlementMinor: number
  ) =>
    bed.exchangeService.create(bed.actor(), {
      checkoutKey: `ex-${++key}`,
      saleId: sale.saleId,
      reason: null,
      returnLines: [
        {
          saleItemId: sale.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'restock',
          serials: [{ serialUnitId: unitId(back), condition: 'sealed' }]
        }
      ],
      replacementLines: [
        {
          variantId: phone,
          quantityMilli: 1000,
          unitPriceMinor: replacementMinor,
          serialUnitIds: [unitId(replacement)]
        }
      ],
      settlement:
        settlementMinor === 0
          ? []
          : [
              {
                paymentMethodId: cash,
                amountMinor: settlementMinor,
                tenderedMinor: settlementMinor
              }
            ]
    })

  const document = (saleId: number) => service.previewInvoiceA4(bed.actor(), { saleId }).document

  describe('a bill of 12 dual-SIM phones', () => {
    const pairs = Array.from(
      { length: 12 },
      (_, i) => [imei(100 + 2 * i), imei(101 + 2 * i)] as const
    )
    let saleId: number

    beforeEach(() => {
      receive(
        phone,
        pairs.map(([first, second]) => [first, second])
      )
      saleId = bed.salesService.checkout(bed.actor(), {
        checkoutKey: `chk-${++key}`,
        lines: pairs.map(([first]) => ({
          variantId: phone,
          quantityMilli: 1000,
          unitPriceMinor: PRICE,
          serialUnitIds: [unitId(first)]
        })),
        payments: [{ paymentMethodId: cash, amountMinor: 12 * PRICE, tenderedMinor: 12 * PRICE }]
      }).saleId
    })

    it('prints both IMEI numbers and the warranty of every phone, once each', () => {
      const { html } = service.previewInvoiceA4(bed.actor(), { saleId })
      for (const [first, second] of pairs) {
        expect(html.split(`IMEI: ${first} / ${second}`)).toHaveLength(2)
      }
      expect(html.match(/Warranty: 12 months, till/g)).toHaveLength(12)
      expect(html.match(/<tr class="item">/g)).toHaveLength(12)
    })

    it('numbers the lines 1 to 12 and its amounts add up to the bill', () => {
      const doc = document(saleId)
      expect(doc.lines.map((l) => l.number)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1))
      expect(doc.totals.at(-1)).toEqual({
        label: 'Total payable',
        value: '₹1,80,000.00',
        strong: true
      })
      expect(doc.amountInWords).toBe('Rupees One Lakh Eighty Thousand Only')
      expect(doc.payments).toEqual([{ label: 'Paid: Cash', value: '₹1,80,000.00', note: null }])
      expect(doc.taxSummary?.rows).toHaveLength(1)
    })

    it('keeps each phone whole across the page break and puts the totals in one block', () => {
      const { html } = service.previewInvoiceA4(bed.actor(), { saleId })
      expect(html).toContain('table.items thead { display: table-header-group; }')
      expect(html).toMatch(/table\.items tr \{ break-inside: avoid;/)
      expect(html.match(/<div class="closing">/g)).toHaveLength(1)
    })

    it('prints as one A4 job', async () => {
      await service.printInvoiceA4(bed.actor(), { saleId })
      expect(sent).toHaveLength(1)
      expect(sent[0]).toContain(pairs[11]![0])
    })
  })

  describe('an exchange', () => {
    beforeEach(() => {
      receive(phone, [[imei(1), imei(2)], ['SN-2'], ['SN-3'], ['SN-4']])
    })

    it('shows the new device and its own warranty on the replacement bill', () => {
      const bought = sellOne(imei(1))
      const made = exchange(bought, imei(1), 'SN-2', PRICE + 200_000, 200_000)
      const doc = document(made.sale.saleId)
      expect(doc.lines).toHaveLength(1)
      expect(doc.lines[0]!.detailLines[0]).toBe('S/N: SN-2')
      expect(doc.lines[0]!.detailLines[1]).toMatch(/^Warranty: 12 months, till/)
      expect(JSON.stringify(doc)).not.toContain(imei(1))
    })

    it('shows the credit for the goods that came back, and only the difference as paid', () => {
      const bought = sellOne(imei(1))
      const made = exchange(bought, imei(1), 'SN-2', PRICE + 200_000, 200_000)
      const doc = document(made.sale.saleId)
      expect(doc.totals.at(-1)!.value).toBe('₹17,000.00')
      expect(doc.payments).toEqual([
        {
          label: `Credit: goods returned (${made.returned.returnNumber})`,
          value: '₹15,000.00',
          note: null
        },
        { label: 'Paid: Cash', value: '₹2,000.00', note: null }
      ])
    })

    it('shows only the credit when the goods and the new bill come to the same amount', () => {
      const bought = sellOne(imei(1))
      const made = exchange(bought, imei(1), 'SN-2', PRICE, 0)
      const doc = document(made.sale.saleId)
      expect(doc.payments).toEqual([
        {
          label: `Credit: goods returned (${made.returned.returnNumber})`,
          value: '₹15,000.00',
          note: null
        }
      ])
    })

    it('shows the credit as the whole bill when the new phone is cheaper, and no cash paid', () => {
      const bought = sellOne(imei(1))
      const made = exchange(bought, imei(1), 'SN-2', PRICE - 300_000, 300_000)
      const doc = document(made.sale.saleId)
      expect(doc.totals.at(-1)!.value).toBe('₹12,000.00')
      expect(doc.payments).toEqual([
        {
          label: `Credit: goods returned (${made.returned.returnNumber})`,
          value: '₹12,000.00',
          note: null
        }
      ])
    })

    it('shows the refund, and still the device that came back, on the original invoice', () => {
      const bought = sellOne(imei(1))
      const made = exchange(bought, imei(1), 'SN-2', PRICE + 200_000, 200_000)
      const doc = document(bought.saleId)
      expect(doc.refunds).toEqual([
        { label: `Refund (${made.returned.returnNumber} · Cash)`, value: '-₹15,000.00', note: null }
      ])
      expect(doc.lines[0]!.detailLines[0]).toBe(`IMEI: ${imei(1)} / ${imei(2)}`)
      expect(doc.payments).toEqual([{ label: 'Paid: Cash', value: '₹15,000.00', note: null }])
    })

    it('leaves a bill that is not an exchange alone', () => {
      const bought = sellOne('SN-3')
      expect(document(bought.saleId).payments).toEqual([
        { label: 'Paid: Cash', value: '₹15,000.00', note: null }
      ])
    })
  })
})
