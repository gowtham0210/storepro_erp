import { describe, expect, it } from 'vitest'
import type { SaleDetail, SaleLineDetail, SaleLineSerial, StoreProfile } from './ipc/contract'
import {
  buildInvoiceA4,
  invoiceCopyLabels,
  renderInvoiceA4Html,
  type InvoiceA4Document,
  type InvoiceCustomer
} from './invoiceA4'

const STORE: StoreProfile = {
  name: 'Sri Mobiles & Gadgets',
  addressLine1: '42 Gandhi Bazaar Main Road',
  addressLine2: 'Basavanagudi',
  city: 'Bengaluru',
  regionCode: 'KA',
  postalCode: '560004',
  countryCode: 'IN',
  phone: '+91 80 2667 1234',
  email: 'billing@srimobiles.example',
  taxRegistrationNumber: '29AABCU9603R1ZJ',
  currencyCode: 'INR',
  timeZone: 'Asia/Kolkata',
  businessTypeCode: 'electronics',
  pricesIncludeTax: true,
  allowNegativeStock: false,
  receiptHeader: 'Authorised dealer',
  receiptFooter: 'Thank you! Visit again.',
  invoicePrefix: 'INV',
  currency: { currencyCode: 'INR', name: 'Indian Rupee', symbol: '₹', minorUnits: 2 },
  businessTypeName: 'Electronics',
  enabledModules: ['electronics'],
  setUpAt: Date.UTC(2026, 9, 1, 4, 0),
  updatedAt: Date.UTC(2026, 9, 1, 4, 0)
}

const BUYER: InvoiceCustomer = {
  name: 'Lakshmi Rao',
  phone: '+919840012345',
  address: '7 Temple Street\nChennai 600001',
  taxRegistrationNumber: '33AAPFU0939F1ZV'
}

interface LineOptions {
  hsn?: string | null
  /** The price the customer pays for one unit, tax included. */
  unitMinor?: number
  /** The tax rate in basis points, split into CGST and SGST. */
  rateBp?: number
  igst?: boolean
  quantityMilli?: number
  discountMinor?: number
  serials?: SaleLineSerial[]
}

/** A line whose amounts add up: the price includes tax, so tax is worked back from it. */
function line(n: number, o: LineOptions = {}): SaleLineDetail {
  const quantityMilli = o.quantityMilli ?? 1000
  const rateBp = o.rateBp ?? 1800
  const gross = Math.round(((o.unitMinor ?? 11_800) * quantityMilli) / 1000)
  const discount = o.discountMinor ?? 0
  const net = gross - discount
  const tax = Math.round((net * rateBp) / (10_000 + rateBp))
  const taxes = o.igst
    ? [{ code: 'IGST' as const, rateBp, amountMinor: tax }]
    : [
        { code: 'CGST' as const, rateBp: rateBp / 2, amountMinor: Math.floor(tax / 2) },
        { code: 'SGST' as const, rateBp: rateBp / 2, amountMinor: tax - Math.floor(tax / 2) }
      ]
  return {
    saleItemId: n,
    lineNumber: n,
    variantId: n,
    description: `Phone model ${n}`,
    sku: `PH-${n}`,
    hsnCode: o.hsn === undefined ? '8517' : o.hsn,
    unitCode: 'pcs',
    allowsFraction: false,
    quantityMilli,
    unitPriceMinor: o.unitMinor ?? 11_800,
    priceSource: null,
    offerName: null,
    offerSavingMinor: 0,
    priceListName: null,
    grossMinor: gross,
    discountMinor: discount,
    netMinor: net,
    taxableMinor: net - tax,
    taxMinor: tax,
    totalMinor: net,
    taxes,
    ...(o.serials ? { serials: o.serials } : {})
  }
}

function saleOf(lines: SaleLineDetail[], overrides: Partial<SaleDetail> = {}): SaleDetail {
  const sum = (pick: (l: SaleLineDetail) => number): number =>
    lines.reduce((total, l) => total + pick(l), 0)
  const summary = new Map<string, SaleDetail['taxSummary'][number]>()
  for (const l of lines) {
    for (const t of l.taxes) {
      const key = `${t.code}:${t.rateBp}`
      const row = summary.get(key)
      if (row) {
        row.amountMinor += t.amountMinor
        row.taxableMinor += l.taxableMinor
      } else {
        summary.set(key, { ...t, taxableMinor: l.taxableMinor })
      }
    }
  }
  const grand = sum((l) => l.totalMinor)
  return {
    saleId: 1,
    invoiceNumber: 'INV000001',
    checkoutKey: 'chk-1',
    completedAt: Date.UTC(2026, 11, 7, 6, 0),
    cashierUserId: 1,
    cashierName: 'Ravi Kumar',
    customerId: null,
    customerName: null,
    priceListName: null,
    pricesIncludeTax: true,
    placeOfSupplyCode: null,
    grossMinor: sum((l) => l.grossMinor),
    discountMinor: sum((l) => l.discountMinor),
    taxableMinor: sum((l) => l.taxableMinor),
    taxMinor: sum((l) => l.taxMinor),
    roundOffMinor: 0,
    grandTotalMinor: grand,
    paidMinor: grand,
    tenderedMinor: grand,
    changeMinor: 0,
    lines,
    taxSummary: [...summary.values()],
    payments: [
      {
        salePaymentId: 1,
        paymentMethodId: 1,
        methodCode: 'cash',
        methodName: 'Cash',
        kind: 'cash',
        amountMinor: grand,
        tenderedMinor: grand,
        changeMinor: 0,
        reference: null,
        verificationNotice: null
      }
    ],
    refunds: [],
    voidInfo: null,
    ...overrides
  }
}

const PHONE_SERIALS: SaleLineSerial[] = [
  {
    serialPrimary: '490154203237518',
    serialSecondary: '490154203237526',
    warrantyMonths: 12,
    warrantyEndsOn: '2027-12-07'
  }
]

function build(
  sale: SaleDetail,
  customer: InvoiceCustomer | null = null,
  options: Parameters<typeof buildInvoiceA4>[3] = {},
  store: StoreProfile = STORE
): InvoiceA4Document {
  return buildInvoiceA4(store, sale, customer, options)
}

describe('A4 invoice, the header and the buyer (A4-04)', () => {
  const doc = build(saleOf([line(1)], { customerId: 5, customerName: 'Lakshmi Rao' }), BUYER)

  it('is a TAX INVOICE for a store registered for tax', () => {
    expect(doc.title).toBe('TAX INVOICE')
  })

  it('shows the store, its contact details and its GSTIN', () => {
    expect(doc.store.name).toBe('Sri Mobiles & Gadgets')
    expect(doc.store.addressLines).toEqual([
      '42 Gandhi Bazaar Main Road',
      'Basavanagudi',
      'Bengaluru KA 560004'
    ])
    expect(doc.store.contactLine).toBe('Ph: +91 80 2667 1234  ·  billing@srimobiles.example')
    expect(doc.store.taxIdLabel).toBe('GSTIN')
    expect(doc.store.taxId).toBe('29AABCU9603R1ZJ')
    expect(doc.store.headerNote).toBe('Authorised dealer')
  })

  it('shows the invoice number, the date in the store time zone and the cashier', () => {
    expect(doc.invoiceNumber).toBe('INV000001')
    expect(doc.dateText).toBe('7 Dec 2026, 11:30 am')
    expect(doc.cashierName).toBe('Ravi Kumar')
  })

  it("prints the buyer's name, address, phone and GSTIN from the customer record", () => {
    expect(doc.billTo).toEqual({
      name: 'Lakshmi Rao',
      isWalkIn: false,
      addressLines: ['7 Temple Street', 'Chennai 600001'],
      phone: '+919840012345',
      taxId: '33AAPFU0939F1ZV'
    })
  })

  it('names the buyer from the sale when the record is gone', () => {
    const withName = build(saleOf([line(1)], { customerName: 'Meena S' }))
    expect(withName.billTo).toMatchObject({ name: 'Meena S', isWalkIn: false, addressLines: [] })
  })

  it('prints a sale with no customer as a walk-in sale', () => {
    const walkIn = build(saleOf([line(1)]))
    expect(walkIn.billTo).toEqual({
      name: 'Walk-in customer',
      isWalkIn: true,
      addressLines: [],
      phone: null,
      taxId: null
    })
  })

  it("takes the place of supply from the sale: the store's state, or the state kept for IGST", () => {
    // A buyer's GSTIN in another state does not change it on its own: the tax charged must agree.
    expect(doc.placeOfSupply).toBe('Karnataka (29)')
    expect(build(saleOf([line(1)]), { ...BUYER, taxRegistrationNumber: null }).placeOfSupply).toBe(
      'Karnataka (29)'
    )
    expect(build(saleOf([line(1)], { placeOfSupplyCode: '33' })).placeOfSupply).toBe(
      'Tamil Nadu (33)'
    )
  })

  it('is a plain INVOICE with no place of supply for a store with no GSTIN', () => {
    const unregistered = { ...STORE, taxRegistrationNumber: null }
    const plain = build(saleOf([line(1)]), null, {}, unregistered)
    expect(plain.title).toBe('INVOICE')
    expect(plain.store.taxId).toBeNull()
    expect(plain.placeOfSupply).toBeNull()
  })

  it('calls the tax number "Tax ID" outside India', () => {
    const abroad = { ...STORE, countryCode: 'AE', regionCode: null }
    const gulf = build(saleOf([line(1)]), null, {}, abroad)
    expect(gulf.store.taxIdLabel).toBe('Tax ID')
    expect(gulf.placeOfSupply).toBeNull()
  })

  it('marks a reprint and a voided sale', () => {
    expect(doc.isReprint).toBe(false)
    expect(doc.isVoided).toBe(false)
    expect(build(saleOf([line(1)]), null, { isReprint: true }).isReprint).toBe(true)
    const voided = build(
      saleOf([line(1)], {
        voidInfo: {
          voidedAt: 1,
          voidedByUserId: 1,
          voidedByName: 'Owner',
          approvedByUserId: null,
          approvedByName: null,
          reason: 'Wrong item'
        }
      })
    )
    expect(voided.isVoided).toBe(true)
  })
})

describe('A4 invoice, the lines (A4-04)', () => {
  it('writes each line with its HSN, quantity, rate, tax and amount', () => {
    const doc = build(
      saleOf([line(1, { unitMinor: 1_179_900, quantityMilli: 2000, discountMinor: 20_000 })])
    )
    expect(doc.lines).toHaveLength(1)
    expect(doc.lines[0]).toMatchObject({
      number: 1,
      description: 'Phone model 1',
      hsn: '8517',
      quantityText: '2 pcs',
      rateText: '11,799.00',
      discountText: '200.00',
      taxRateText: '18%',
      detailLines: []
    })
    expect(doc.lines[0]!.totalText).toBe('23,398.00')
  })

  it('leaves the discount empty and the HSN blank when there is none', () => {
    const doc = build(saleOf([line(1, { hsn: null })]))
    expect(doc.lines[0]).toMatchObject({ hsn: null, discountText: '' })
  })

  it('shows a fractional quantity without trailing zeros', () => {
    const doc = build(saleOf([line(1, { quantityMilli: 1500 })]))
    expect(doc.lines[0]!.quantityText).toBe('1.5 pcs')
  })

  it('numbers lines from 1 in bill order, for 1, 12 and 120 lines', () => {
    for (const count of [1, 12, 120]) {
      const lines = Array.from({ length: count }, (_, i) => line(i + 1))
      const doc = build(saleOf(lines))
      expect(doc.lines).toHaveLength(count)
      expect(doc.lines.map((l) => l.number)).toEqual(lines.map((_, i) => i + 1))
      expect(doc.lines.at(-1)!.description).toBe(`Phone model ${count}`)
    }
  })
})

describe('A4 invoice, devices (A4-04)', () => {
  it('prints the IMEI numbers and the warranty end date under the line', () => {
    const doc = build(saleOf([line(1, { serials: PHONE_SERIALS })]))
    expect(doc.lines[0]!.detailLines).toEqual([
      'IMEI: 490154203237518 / 490154203237526',
      'Warranty: 12 months, till 7 Dec 2027'
    ])
  })

  it('says S/N for a number that is not an IMEI, and "No warranty" when there is none', () => {
    const doc = build(
      saleOf([
        line(1, {
          serials: [
            {
              serialPrimary: 'PF000123',
              serialSecondary: null,
              warrantyMonths: 0,
              warrantyEndsOn: null
            }
          ]
        })
      ])
    )
    expect(doc.lines[0]!.detailLines).toEqual(['S/N: PF000123', 'No warranty'])
  })

  it('lists every device of a line with several units', () => {
    const serials = Array.from({ length: 12 }, (_, i) => ({
      serialPrimary: `49015420323${String(7000 + i).padStart(4, '0')}`,
      serialSecondary: null,
      warrantyMonths: 12,
      warrantyEndsOn: '2027-12-07'
    }))
    const doc = build(saleOf([line(1, { quantityMilli: 12_000, serials })]))
    expect(doc.lines[0]!.detailLines).toHaveLength(13)
    expect(doc.lines[0]!.detailLines[11]).toBe('IMEI: 490154203237011')
  })

  it('says nothing for a line that sold no device', () => {
    expect(build(saleOf([line(1)])).lines[0]!.detailLines).toEqual([])
  })
})

describe('A4 invoice, the tax summary (A4-04)', () => {
  it('groups lines by HSN and rate, with CGST and SGST for each', () => {
    const doc = build(
      saleOf([
        line(1, { hsn: '8517', unitMinor: 11_800 }),
        line(2, { hsn: '8517', unitMinor: 23_600 }),
        line(3, { hsn: '8528', unitMinor: 11_200, rateBp: 1200 })
      ])
    )
    const summary = doc.taxSummary!
    expect(summary.componentCodes).toEqual(['CGST', 'SGST'])
    expect(summary.rows).toHaveLength(2)
    expect(summary.rows[0]).toMatchObject({
      hsn: '8517',
      taxableText: '300.00',
      taxText: '54.00',
      cells: [
        { rateText: '9%', amountText: '27.00' },
        { rateText: '9%', amountText: '27.00' }
      ]
    })
    expect(summary.rows[1]).toMatchObject({
      hsn: '8528',
      taxableText: '100.00',
      taxText: '12.00',
      cells: [
        { rateText: '6%', amountText: '6.00' },
        { rateText: '6%', amountText: '6.00' }
      ]
    })
    expect(summary.totalTaxableText).toBe('400.00')
    expect(summary.totalCells).toEqual(['33.00', '33.00'])
    expect(summary.totalTaxText).toBe('66.00')
  })

  it('splits one HSN sold at two rates into two rows', () => {
    const doc = build(
      saleOf([line(1, { hsn: '8517', rateBp: 1800 }), line(2, { hsn: '8517', rateBp: 1200 })])
    )
    expect(doc.taxSummary!.rows).toHaveLength(2)
  })

  it('shows IGST alone for a sale between states', () => {
    const doc = build(saleOf([line(1, { igst: true })]))
    expect(doc.taxSummary!.componentCodes).toEqual(['IGST'])
    expect(doc.taxSummary!.rows[0]!.cells).toEqual([{ rateText: '18%', amountText: '18.00' }])
    expect(doc.lines[0]!.taxRateText).toBe('18%')
  })

  it('totals add up to the sale', () => {
    const lines = Array.from({ length: 12 }, (_, i) => line(i + 1, { unitMinor: 9_999 + i * 111 }))
    const sale = saleOf(lines)
    const doc = build(sale)
    const taxTotal = sale.taxSummary.reduce((total, row) => total + row.amountMinor, 0)
    expect(doc.taxSummary!.totalTaxText).toBe(
      new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2 }).format(taxTotal / 100)
    )
  })

  it('has no tax columns and no summary for a sale with no tax', () => {
    const noTax = line(1, { rateBp: 0 })
    const sale = saleOf([{ ...noTax, taxes: [], taxMinor: 0, taxableMinor: noTax.totalMinor }])
    const doc = build(sale)
    expect(doc.showTax).toBe(false)
    expect(doc.taxSummary).toBeNull()
    expect(doc.totals.map((t) => t.label)).toEqual(['Gross amount', 'Total payable'])
  })
})

describe('A4 invoice, totals and payments (A4-04)', () => {
  it('lists the amounts down to the total payable, and writes it in words', () => {
    const sale = saleOf([line(1, { unitMinor: 4_250_000, discountMinor: 50_000 })], {
      roundOffMinor: 0
    })
    const doc = build(sale)
    expect(doc.totals.map((t) => t.label)).toEqual([
      'Gross amount',
      'Discount',
      'Taxable amount',
      'CGST 9%',
      'SGST 9%',
      'Total payable'
    ])
    expect(doc.totals.at(-1)).toEqual({
      label: 'Total payable',
      value: '₹42,000.00',
      strong: true
    })
    expect(doc.amountInWords).toBe('Rupees Forty-Two Thousand Only')
  })

  it('shows the round-off with its sign', () => {
    const up = build(saleOf([line(1)], { roundOffMinor: 40 }))
    expect(up.totals.find((t) => t.label === 'Round off')).toMatchObject({ value: '+₹0.40' })
    const down = build(saleOf([line(1)], { roundOffMinor: -40 }))
    expect(down.totals.find((t) => t.label === 'Round off')).toMatchObject({ value: '-₹0.40' })
  })

  it('writes paise in the total in words', () => {
    const doc = build(saleOf([line(1, { unitMinor: 12_345 })]))
    expect(doc.amountInWords).toBe('Rupees One Hundred Twenty-Three and Forty-Five Paise Only')
  })

  it('lists each payment with the UPI notice, the cash tendered and the change', () => {
    const base = saleOf([line(1, { unitMinor: 20_000 })])
    const doc = build({
      ...base,
      changeMinor: 5_000,
      payments: [
        { ...base.payments[0]!, amountMinor: 12_000, tenderedMinor: 17_000, changeMinor: 5_000 },
        {
          ...base.payments[0]!,
          salePaymentId: 2,
          methodCode: 'upi',
          methodName: 'UPI',
          kind: 'upi',
          amountMinor: 8_000,
          tenderedMinor: null,
          reference: 'UTR9988',
          verificationNotice: 'Recorded (not verified)'
        }
      ]
    })
    expect(doc.payments).toEqual([
      { label: 'Paid: Cash', value: '₹120.00', note: 'Cash tendered ₹170.00' },
      { label: 'Paid: UPI (UTR9988)', value: '₹80.00', note: 'Recorded (not verified)' },
      { label: 'Change returned', value: '₹50.00', note: null }
    ])
  })

  it('lists the refunds of returns made on this sale', () => {
    const base = saleOf([line(1)])
    const doc = build({
      ...base,
      refunds: [
        {
          returnRefundId: 1,
          saleReturnId: 1,
          returnNumber: 'RET000001',
          saleId: 1,
          returnedAt: 1,
          paymentMethodId: 1,
          methodCode: 'cash',
          methodName: 'Cash',
          kind: 'cash',
          amountMinor: 11_800,
          reference: null
        }
      ]
    })
    expect(doc.refunds).toEqual([
      { label: 'Refund (RET000001 · Cash)', value: '-₹118.00', note: null }
    ])
  })
})

describe('A4 invoice, the replacement bill of an exchange (A4-07)', () => {
  const credit = { returnNumber: 'CN000007', goodsMinor: 6_000 }
  const paymentOf = (
    base: SaleDetail,
    amountMinor: number,
    extra: Partial<SaleDetail['payments'][number]> = {}
  ) => ({
    ...base.payments[0]!,
    amountMinor,
    tenderedMinor: amountMinor,
    ...extra
  })

  it('shows the credit first and takes it off the payment', () => {
    const base = saleOf([line(1, { unitMinor: 20_000 })])
    const doc = build(base, null, { exchangeCredit: credit })
    expect(doc.payments).toEqual([
      { label: 'Credit: goods returned (CN000007)', value: '₹60.00', note: null },
      { label: 'Paid: Cash', value: '₹140.00', note: null }
    ])
  })

  it('takes the credit off the payments in order, and drops a payment it covers fully', () => {
    const base = saleOf([line(1, { unitMinor: 13_000 })])
    const doc = build(
      {
        ...base,
        payments: [
          paymentOf(base, 5_000),
          paymentOf(base, 8_000, {
            salePaymentId: 2,
            methodName: 'UPI',
            kind: 'upi',
            tenderedMinor: null
          })
        ]
      },
      null,
      { exchangeCredit: credit }
    )
    expect(doc.payments.map((p) => [p.label, p.value])).toEqual([
      ['Credit: goods returned (CN000007)', '₹60.00'],
      ['Paid: UPI', '₹70.00']
    ])
  })

  it('shows only the credit when it covers the whole bill, and never more than the bill', () => {
    const base = saleOf([line(1, { unitMinor: 4_000 })])
    const doc = build(base, null, { exchangeCredit: credit })
    expect(doc.payments).toEqual([
      { label: 'Credit: goods returned (CN000007)', value: '₹40.00', note: null }
    ])
  })

  it('leaves store credit payments alone', () => {
    const base = saleOf([line(1, { unitMinor: 10_000 })])
    const doc = build(
      {
        ...base,
        payments: [
          paymentOf(base, 4_000, {
            methodName: 'Store credit',
            kind: 'credit',
            tenderedMinor: null
          }),
          paymentOf(base, 6_000, { salePaymentId: 2 })
        ]
      },
      null,
      { exchangeCredit: credit }
    )
    expect(doc.payments.map((p) => [p.label, p.value])).toEqual([
      ['Credit: goods returned (CN000007)', '₹60.00'],
      ['Paid: Store credit', '₹40.00']
    ])
  })

  it('changes nothing for a bill that is not an exchange', () => {
    const base = saleOf([line(1, { unitMinor: 20_000 })])
    const plain = build(base).payments
    expect(build(base, null, { exchangeCredit: null }).payments).toEqual(plain)
    expect(
      build(base, null, { exchangeCredit: { returnNumber: 'CN1', goodsMinor: 0 } }).payments
    ).toEqual(plain)
  })
})

describe('A4 invoice, the notes (A4-04)', () => {
  it('prints the return window, the warranty line and the store footer', () => {
    const doc = build(saleOf([line(1, { serials: PHONE_SERIALS })]), null, {
      returnWindowDays: 7
    })
    expect(doc.notes).toEqual([
      'Goods can be returned within 7 days of purchase, with this invoice.',
      'Warranty is counted from the date of this invoice. Please keep this invoice for any warranty claim.',
      'Thank you! Visit again.'
    ])
  })

  it('leaves out the warranty line when no device was sold, and the return line when there is no window', () => {
    expect(build(saleOf([line(1)])).notes).toEqual(['Thank you! Visit again.'])
    expect(build(saleOf([line(1)]), null, { returnWindowDays: null }).notes).toEqual([
      'Thank you! Visit again.'
    ])
  })

  it('says "1 day" for a one-day window', () => {
    expect(build(saleOf([line(1)]), null, { returnWindowDays: 1 }).notes[0]).toContain(
      'within 1 day '
    )
  })

  it('signs for the store', () => {
    expect(build(saleOf([line(1)])).signatory).toBe('For Sri Mobiles & Gadgets')
  })
})

describe('A4 invoice, the page (A4-04)', () => {
  const sale = saleOf([line(1, { serials: PHONE_SERIALS })], { customerName: 'Lakshmi Rao' })
  const html = renderInvoiceA4Html(build(sale, BUYER, { returnWindowDays: 7 }))

  it('asks for an A4 page with the page number at the foot', () => {
    expect(html).toContain('size: A4;')
    expect(html).toContain('content: "Page " counter(page) " of " counter(pages);')
    expect(html).toContain('content: "Sri Mobiles & Gadgets · INV000001";')
  })

  it('repeats the column headings on every page and keeps each row whole', () => {
    expect(html).toContain('table.items thead { display: table-header-group; }')
    expect(html).toMatch(/table\.items tr \{ break-inside: avoid;/)
    expect(html).toMatch(/\.closing \{ break-inside: avoid;/)
  })

  it('shows the title, the numbers, the buyer and the total in words', () => {
    expect(html).toContain('TAX INVOICE')
    expect(html).toContain('INV000001')
    expect(html).toContain('Lakshmi Rao')
    expect(html).toContain('GSTIN: 33AAPFU0939F1ZV')
    expect(html).toContain('Place of supply')
    expect(html).toContain('Karnataka (29)')
    expect(html).toContain('Rupees One Hundred Eighteen Only')
    expect(html).toContain('Authorised signatory')
    expect(html).toContain('This is a computer-generated invoice.')
  })

  it('prints the device lines under the product name', () => {
    expect(html).toContain('IMEI: 490154203237518 / 490154203237526')
    expect(html).toContain('Warranty: 12 months, till 7 Dec 2027')
  })

  it('has no banner or watermark on an original invoice', () => {
    expect(html).not.toContain('<div class="banner">')
    expect(html).not.toContain('<div class="watermark">')
  })

  it('shows DUPLICATE / REPRINT as a banner and a watermark', () => {
    const copy = renderInvoiceA4Html(build(sale, BUYER, { isReprint: true }))
    expect(copy).toContain('<div class="banner">DUPLICATE / REPRINT</div>')
    expect(copy).toContain('<div class="watermark">DUPLICATE</div>')
  })

  it('shows VOIDED on a voided sale, above a reprint banner when both apply', () => {
    const voided = saleOf([line(1)], {
      voidInfo: {
        voidedAt: 1,
        voidedByUserId: 1,
        voidedByName: 'Owner',
        approvedByUserId: null,
        approvedByName: null,
        reason: 'Wrong item'
      }
    })
    const page = renderInvoiceA4Html(build(voided, null, { isReprint: true }))
    expect(page).toContain('<div class="banner">VOIDED INVOICE</div>')
    expect(page).toContain('<div class="banner">DUPLICATE / REPRINT</div>')
    expect(page).toContain('<div class="watermark">VOIDED</div>')
    expect(page).not.toContain('Wrong item')
  })

  it('escapes names so they cannot break the page', () => {
    const rough = saleOf([{ ...line(1), description: '<b>Phone</b> "X" & Y' }], {
      customerName: '<script>alert(1)</script>'
    })
    const page = renderInvoiceA4Html(build(rough))
    expect(page).toContain('&lt;b&gt;Phone&lt;/b&gt; &quot;X&quot; &amp; Y')
    expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(page).not.toContain('<script>')
    expect(page).toContain('Sri Mobiles &amp; Gadgets')
  })

  it('leaves out the tax columns and the tax summary for a sale with no tax', () => {
    const noTax = line(1, { rateBp: 0 })
    const page = renderInvoiceA4Html(
      build(saleOf([{ ...noTax, taxes: [], taxMinor: 0, taxableMinor: noTax.totalMinor }]))
    )
    expect(page).not.toContain('<th>Tax %</th>')
    expect(page).not.toContain('<table class="tax">')
  })

  it('prints the tax summary with a group of columns for each tax part', () => {
    expect(html).toContain('<table class="tax">')
    expect(html).toContain('<th colspan="2">CGST</th><th colspan="2">SGST</th>')
    const abroad = renderInvoiceA4Html(build(saleOf([line(1, { igst: true })])))
    expect(abroad).toContain('<th colspan="2">IGST</th>')
    expect(abroad).not.toContain('<th colspan="2">CGST</th>')
  })

  it('says when prices include tax', () => {
    expect(html).toContain('Prices include tax.')
  })

  it('builds and draws a 200-line invoice quickly, with one row per line', () => {
    const started = performance.now()
    const page = renderInvoiceA4Html(
      build(saleOf(Array.from({ length: 200 }, (_, i) => line(i + 1))))
    )
    expect(page.match(/<tr class="item">/g)).toHaveLength(200)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('prints a row for every line, for 1, 12 and 120 lines', () => {
    for (const count of [1, 12, 120]) {
      const page = renderInvoiceA4Html(
        build(saleOf(Array.from({ length: count }, (_, i) => line(i + 1))))
      )
      expect(page.match(/<tr class="item">/g)).toHaveLength(count)
      expect(page).toContain(`Phone model ${count}`)
      // One bottom block, however long the table.
      expect(page.match(/<div class="closing">/g)).toHaveLength(1)
    }
  })
})

describe('A4 invoice, copy labels (A4-17)', () => {
  const doc = build(saleOf([line(1)]), BUYER)

  it('names the copies for who keeps them', () => {
    expect(invoiceCopyLabels(1)).toEqual([])
    expect(invoiceCopyLabels(2)).toEqual(['ORIGINAL FOR RECIPIENT', 'DUPLICATE FOR SUPPLIER'])
    expect(invoiceCopyLabels(3)).toEqual([
      'ORIGINAL FOR RECIPIENT',
      'DUPLICATE FOR TRANSPORTER',
      'TRIPLICATE FOR SUPPLIER'
    ])
  })

  it('prints the label top right of the page, and nothing when there is none', () => {
    expect(renderInvoiceA4Html(doc, 'ORIGINAL FOR RECIPIENT')).toContain(
      '<div class="copy-label">ORIGINAL FOR RECIPIENT</div>'
    )
    expect(renderInvoiceA4Html(doc)).not.toContain('<div class="copy-label">')
  })

  it('does not change the rest of the invoice', () => {
    const plain = renderInvoiceA4Html(doc)
    const labelled = renderInvoiceA4Html(doc, 'DUPLICATE FOR SUPPLIER')
    expect(labelled.replace('<div class="copy-label">DUPLICATE FOR SUPPLIER</div>', '')).toBe(plain)
  })
})
