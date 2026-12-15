import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_TEMPLATES } from '@shared/messageTemplates'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** Phase D, M33-01 to M33-03: sharing by WhatsApp and email, and the messages. */
describe('Sharing documents (M33)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let soap: number
  let anand: number
  let cash: number

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    soap = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 18%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sku: 'SOAP', sellingPriceMinor: 100_00, mrpMinor: null })]
    }).variants[0]!.variantId
    anand = bed.customerService.create(bed.actor(), {
      name: 'Anand Stores',
      phone: '+91 98400 12345',
      email: 'anand@example.com',
      address: null,
      taxRegistrationNumber: null
    }).customerId
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
  })

  const sale = (customerId: number | null = anand) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `s-${Math.random()}`,
      customerId,
      lines: [{ variantId: soap, quantityMilli: 1_000, unitPriceMinor: 100_00 }],
      payments: [{ paymentMethodId: cash, amountMinor: 100_00 }]
    })

  it('writes the message for an invoice from the template, with the customer’s phone and email', () => {
    const made = sale()
    const preview = bed.shareService.compose(bed.actor(), { kind: 'invoice', saleId: made.saleId })
    expect(preview).toMatchObject({
      type: 'invoice',
      phone: '+91 98400 12345',
      email: 'anand@example.com',
      pdfName: `Invoice ${made.invoiceNumber}`,
      subject: `Invoice ${made.invoiceNumber} from Sharma General Stores`
    })
    expect(preview.text).toBe(
      `Hello Anand Stores, thank you for shopping at Sharma General Stores. Your invoice ${made.invoiceNumber} for ₹100.00 is attached.`
    )
  })

  it('has no phone for a walk-in sale, and still writes a message', () => {
    const preview = bed.shareService.compose(bed.actor(), {
      kind: 'invoice',
      saleId: sale(null).saleId
    })
    expect(preview.phone).toBeNull()
    expect(preview.text).toContain('Hello customer')
  })

  it('writes the message for a quotation with the valid-until date, and for an order and a challan', () => {
    const make = (kind: 'estimate' | 'sale_order' | 'delivery_challan', dueOn?: string) =>
      bed.documentService.create(bed.actor(), {
        kind,
        customerId: anand,
        ...(dueOn ? { dueOn } : {}),
        lines: [{ variantId: soap, quantityMilli: 1_000, unitPriceMinor: 100_00 }]
      })
    const quote = bed.shareService.compose(bed.actor(), {
      kind: 'document',
      salesDocumentId: make('estimate', '2099-03-05').salesDocumentId
    })
    expect(quote.type).toBe('estimate')
    expect(quote.text).toContain('quotation EST000001')
    expect(quote.text).toContain('valid until 5 Mar 2099')
    expect(quote.pdfName).toBe('Quotation EST000001')
    const order = bed.shareService.compose(bed.actor(), {
      kind: 'document',
      salesDocumentId: make('sale_order', '2099-03-05').salesDocumentId
    })
    expect(order.text).toContain('order SO000001')
    expect(order.text).toContain('Delivery is due on 5 Mar 2099')
    const challan = bed.shareService.compose(bed.actor(), {
      kind: 'document',
      salesDocumentId: make('delivery_challan').salesDocumentId
    })
    expect(challan.text).toContain('delivery challan DC000001')
  })

  it('writes a payment reminder with what the customer owes, and refuses when nothing is owed', async () => {
    expect(
      (
        await rejection(() =>
          bed.shareService.compose(bed.actor(), { kind: 'reminder', customerId: anand })
        )
      ).code
    ).toBe('CONFLICT')
    bed.creditService.setCustomerCredit(bed.actor(), {
      customerId: anand,
      allowCredit: true,
      creditLimitMinor: 10_000_00
    })
    const onAccount = bed.paymentService
      .listMethods({ includeCredit: true })
      .find((m) => m.kind === 'credit')!.paymentMethodId
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: 'credit',
      customerId: anand,
      lines: [{ variantId: soap, quantityMilli: 1_000, unitPriceMinor: 100_00 }],
      payments: [{ paymentMethodId: onAccount, amountMinor: 100_00 }]
    })
    const reminder = bed.shareService.compose(bed.actor(), { kind: 'reminder', customerId: anand })
    expect(reminder.type).toBe('payment_reminder')
    expect(reminder.text).toContain('₹100.00 is due')
    expect(reminder.pdfName).toBeNull()
  })

  it('opens WhatsApp with the number and the message, and writes an audit entry without the message', async () => {
    await bed.shareService.open(bed.actor(), {
      via: 'whatsapp',
      phone: '98400 12345',
      email: null,
      subject: 's',
      text: 'Hello & thanks',
      label: 'Invoice INV000001'
    })
    expect(bed.openedLinks).toEqual(['https://wa.me/919840012345?text=Hello%20%26%20thanks'])
    const entry = bed.audit().find((e) => e.action === 'share.opened')!
    expect(JSON.stringify(entry.details)).toContain('Invoice INV000001')
    expect(JSON.stringify(entry.details)).toContain('WhatsApp')
    expect(JSON.stringify(entry.details)).not.toContain('thanks')
  })

  it('opens the mail program, and refuses a bad number or address without opening anything', async () => {
    await bed.shareService.open(bed.actor(), {
      via: 'email',
      phone: null,
      email: 'anand@example.com',
      subject: 'Invoice INV1',
      text: 'Hello',
      label: 'Invoice INV1'
    })
    expect(bed.openedLinks).toEqual(['mailto:anand@example.com?subject=Invoice%20INV1&body=Hello'])
    const base = { subject: 's', text: 'Hello', label: 'x' }
    expect(
      (
        await rejection(() =>
          bed.shareService.open(bed.actor(), { ...base, via: 'whatsapp', phone: '123' })
        )
      ).code
    ).toBe('VALIDATION_FAILED')
    expect(
      (
        await rejection(() =>
          bed.shareService.open(bed.actor(), { ...base, via: 'email', email: 'nope' })
        )
      ).code
    ).toBe('VALIDATION_FAILED')
    expect(bed.openedLinks).toHaveLength(1)
  })

  describe('the messages (M33-03)', () => {
    it('starts with the defaults, and keeps a changed message, leaving the others on the default', () => {
      expect(bed.shareService.getTemplates(bed.actor())).toEqual(DEFAULT_TEMPLATES)
      const saved = bed.shareService.setTemplates(bed.actor(), {
        ...DEFAULT_TEMPLATES,
        invoice: 'Namaste {customer}! Invoice {number}, {amount}. - {store}'
      })
      expect(saved.invoice).toBe('Namaste {customer}! Invoice {number}, {amount}. - {store}')
      expect(saved.estimate).toBe(DEFAULT_TEMPLATES.estimate)
      const made = sale()
      expect(
        bed.shareService.compose(bed.actor(), { kind: 'invoice', saleId: made.saleId }).text
      ).toBe(
        `Namaste Anand Stores! Invoice ${made.invoiceNumber}, ₹100.00. - Sharma General Stores`
      )
      expect(bed.audit().filter((e) => e.action === 'share.templates_changed')).toHaveLength(1)
      // Saving the same messages again changes nothing and writes nothing.
      bed.shareService.setTemplates(bed.actor(), saved)
      expect(bed.audit().filter((e) => e.action === 'share.templates_changed')).toHaveLength(1)
    })

    it('refuses an empty message and a word it does not know, and saves nothing', async () => {
      const empty = await rejection(() =>
        Promise.resolve().then(() =>
          bed.shareService.setTemplates(bed.actor(), { ...DEFAULT_TEMPLATES, estimate: '   ' })
        )
      )
      expect(empty.code).toBe('VALIDATION_FAILED')
      const unknown = await rejection(() =>
        Promise.resolve().then(() =>
          bed.shareService.setTemplates(bed.actor(), {
            ...DEFAULT_TEMPLATES,
            invoice: 'Hi {nobody}'
          })
        )
      )
      expect(unknown.message).toContain('{nobody}')
      expect(bed.shareService.getTemplates(bed.actor())).toEqual(DEFAULT_TEMPLATES)
    })

    it('can be changed only by someone who may change settings', async () => {
      await bed.signInAs('manager')
      expect(bed.shareService.getTemplates(bed.actor()).invoice).toBe(DEFAULT_TEMPLATES.invoice)
      const refused = await rejection(() =>
        Promise.resolve().then(() => bed.shareService.setTemplates(bed.actor(), DEFAULT_TEMPLATES))
      )
      expect(refused.code).toBe('FORBIDDEN')
    })
  })

  it('shares an order only for someone who may see it', async () => {
    await bed.signInAs('manager')
    const order = bed.documentService.create(bed.actor(), {
      kind: 'sale_order',
      customerId: anand,
      lines: [{ variantId: soap, quantityMilli: 1_000, unitPriceMinor: 100_00 }]
    })
    await bed.signInAs('cashier')
    const refused = await rejection(() =>
      Promise.resolve().then(() =>
        bed.shareService.compose(bed.actor(), {
          kind: 'document',
          salesDocumentId: order.salesDocumentId
        })
      )
    )
    expect(refused.code).toBe('FORBIDDEN')
  })
})
