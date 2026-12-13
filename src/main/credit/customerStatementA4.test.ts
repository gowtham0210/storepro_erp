import { luhnValid } from '@shared/serials'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customerBalance } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** A 15-digit IMEI with a correct check digit, made from a counter. */
function imei(n: number): string {
  const body = `35${String(100_000_000_000 + n).slice(-12)}`
  for (let check = 0; check < 10; check += 1) {
    if (luhnValid(`${body}${check}`)) return `${body}${check}`
  }
  throw new Error('no check digit')
}

/** The A4 account statement: balance brought forward, each entry, the totals and the devices bought. */
describe('The A4 customer statement (A4-09)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let meena: number
  let sent: string[]
  let phone: number
  let cash: number

  const statement = async (input: { from?: string; to?: string } = {}) => {
    await bed.creditService.printStatementA4(bed.actor(), { customerId: meena, ...input })
    return sent.at(-1)!
  }

  beforeEach(async () => {
    sent = []
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    meena = bed.customerService.create(bed.actor(), {
      name: 'Meena Stores & Co',
      phone: '+91 98765 43210',
      email: null,
      address: '7 Temple Street\nChennai 600001',
      taxRegistrationNumber: '33AAPFU0939F1Z2'
    }).customerId
    bed.creditService.setOpeningBalance(bed.actor(), {
      customerId: meena,
      amountMinor: 1_000_00,
      asOfDate: '2026-10-01'
    })
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    bed.creditService.recordRepayment(bed.actor(), {
      requestKey: 'rcp-1',
      customerId: meena,
      amountMinor: 400_00,
      paymentMethodId: cash,
      receivedOn: '2026-10-19',
      reference: 'Cheque 4411',
      note: null
    })
    vi.spyOn(bed.printingService, 'printA4Html').mockImplementation(async (html) => {
      sent.push(html)
      return { printed: true, printerName: 'HP LaserJet', paperSize: 'A4' }
    })

    const made = bed.productService.create(bed.actor(), {
      name: 'Phone X',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 18%'),
      hsnCode: '8517',
      tracksInventory: true,
      variants: [
        variant({
          sku: 'PHONE-X',
          unitCode: 'pcs',
          sellingPriceMinor: 1_500_000,
          mrpMinor: 2_000_000
        })
      ]
    })
    bed.serialService.setTracking(bed.actor(), {
      productId: made.productId,
      tracksSerials: true,
      warrantyMonths: 12
    })
    phone = made.variants[0]!.variantId
  })

  const sellPhones = (devices: Array<[string, string?]>) => {
    bed.inventoryService.adjust(bed.actor(), {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId: phone, quantityDeltaMilli: devices.length * 1000 }],
      serials: {
        lines: [
          {
            variantId: phone,
            add: devices.map(([serialPrimary, serialSecondary]) => ({
              serialPrimary,
              ...(serialSecondary ? { serialSecondary } : {})
            }))
          }
        ]
      }
    })
    const ids = devices.map(
      ([primary]) => bed.serialService.find(bed.actor(), primary)[0]!.serialUnitId
    )
    return bed.salesService.checkout(bed.actor(), {
      checkoutKey: 'chk-a4-statement',
      customerId: meena,
      lines: [
        {
          variantId: phone,
          quantityMilli: devices.length * 1000,
          unitPriceMinor: 1_500_000,
          serialUnitIds: ids
        }
      ],
      payments: [
        {
          paymentMethodId: cash,
          amountMinor: devices.length * 1_500_000,
          tenderedMinor: devices.length * 1_500_000
        }
      ]
    })
  }

  it('shows the customer, the period, each entry, the totals and what the customer owes', async () => {
    const html = await statement({ from: '2026-10-01' })

    expect(html).toContain('ACCOUNT STATEMENT')
    expect(html).toContain('Meena Stores &amp; Co')
    expect(html).toContain('7 Temple Street')
    expect(html).toContain('GSTIN: 33AAPFU0939F1Z2')
    expect(html).toContain('1 Oct 2026 to ')
    expect(html).toContain('Balance brought forward')
    expect(html).toContain('Repayment RCP000001')
    expect(html).toContain('Cheque 4411')
    expect(html).toContain('Owes more')
    expect(html).toContain('Owes less')
    expect(html).toContain('Repaid')
    expect(html).toMatch(/You owe<\/td><td>₹600\.00/)
    expect(html).toContain('This is a computer-generated statement.')
    expect(html).toContain('size: A4;')
    expect(html.match(/<div class="closing">/g)).toHaveLength(1)
  })

  it('starts from the first entry when no start date is given', async () => {
    const html = await statement()
    expect(html).toContain('Up to ')
    expect(html).toContain('Starting balance')
    expect(html).toContain('Opening balance')
  })

  it('lists the devices bought, with both IMEI numbers, the invoice and the warranty', async () => {
    const sale = sellPhones([[imei(1), imei(2)], ['SN-2']])
    const html = await statement()

    expect(html).toContain('Devices bought')
    expect(html).toContain('Phone X')
    expect(html).toContain(`${imei(1)} / ${imei(2)}`)
    expect(html).toContain('SN-2')
    expect(html).toContain(sale.invoiceNumber)
    expect(html).toContain('Until ')
  })

  it('says a returned device was returned instead of giving a warranty', async () => {
    const sale = sellPhones([['SN-2']])
    const unit = bed.serialService.find(bed.actor(), 'SN-2')[0]!.serialUnitId
    bed.returnService.create(bed.actor(), {
      saleId: sale.saleId,
      reason: null,
      lines: [
        {
          saleItemId: sale.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'restock',
          serials: [{ serialUnitId: unit, condition: 'sealed' }]
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 1_500_000 }]
    })
    const html = await statement()
    expect(html).toContain('Returned')
  })

  it('has no devices section for a customer without devices', async () => {
    expect(await statement()).not.toContain('Devices bought')
  })

  it('prints through the app channel, for anyone who can see customers', async () => {
    const ipc = createRealIpc(bed)
    await ipc.invoke('printers:set-invoice-config', {
      enabled: true,
      printerName: 'System Default Printer',
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    })
    await bed.signInAs('cashier')
    expect(await ipc.invoke('customers:print-statement-a4', { customerId: meena })).toMatchObject({
      printed: true,
      paperSize: 'A4'
    })
    await bed.signInAs('inventory_operator')
    expect(await ipc.send('customers:print-statement-a4', { customerId: meena })).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' }
    })
  })

  it('can save the statement as a PDF instead of printing it (A4-14)', async () => {
    const spy = vi.spyOn(bed.printingService, 'printA4Html')
    await bed.creditService.printStatementA4(bed.actor(), { customerId: meena, pdf: true })
    expect(spy.mock.calls[0]![1]).toEqual({ pdf: true, name: 'Statement Meena Stores & Co' })
  })

  it('refuses while A4 is off, and changes nothing', async () => {
    vi.restoreAllMocks()
    const error = await rejection(() =>
      bed.creditService.printStatementA4(bed.actor(), { customerId: meena })
    )
    expect(error).toMatchObject({ code: 'SETUP_REQUIRED' })
    expect(customerBalance(getDb(), meena)).toBe(600_00)
  })

  it('refuses a customer that does not exist', async () => {
    const error = await rejection(() =>
      bed.creditService.printStatementA4(bed.actor(), { customerId: 9999 })
    )
    expect(error.code).toBe('NOT_FOUND')
  })

  it('is closed while A4 is switched off in a store without Electronics, and works once it is on (A4-18)', async () => {
    const ipc = createRealIpc(bed)
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
    await ipc.invoke('printers:set-invoice-config', {
      enabled: false,
      printerName: null,
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    })
    await expect(ipc.invoke('customers:print-statement-a4', { customerId: meena })).rejects.toThrow(
      /A4 invoices are switched off/i
    )
    // The statement on the receipt printer still works.
    expect(await ipc.invoke('customers:print-statement', { customerId: meena })).toMatchObject({
      printed: true
    })
    // Switching A4 on is all a store without Electronics needs.
    await ipc.invoke('printers:set-invoice-config', {
      enabled: true,
      printerName: 'System Default Printer',
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    })
    expect(await ipc.invoke('customers:print-statement-a4', { customerId: meena })).toMatchObject({
      printed: true
    })
  })
})
