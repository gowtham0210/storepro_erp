import { describe, expect, it } from 'vitest'
import { encodeEscPosReceipt } from './escpos'
import type { SaleDetail, StoreProfile } from './ipc/contract'
import { buildPriceLabel, renderCode128Svg } from './label'
import { buildReceiptDocument, RECEIPT_WIDTH_COLS, renderReceiptHtml } from './receipt'

const STORE: StoreProfile = {
  name: 'Annapoorna Super Mart',
  addressLine1: '42 Gandhi Bazaar Main Road',
  addressLine2: 'Basavanagudi',
  city: 'Bengaluru',
  regionCode: 'KA',
  postalCode: '560004',
  countryCode: 'IN',
  phone: '+91 80 2667 1234',
  email: 'billing@annapoorna.example',
  taxRegistrationNumber: '29AABCU9603R1ZJ',
  currencyCode: 'INR',
  timeZone: 'Asia/Kolkata',
  businessTypeCode: 'grocery',
  pricesIncludeTax: true,
  allowNegativeStock: false,
  receiptHeader: 'Open 7am to 10pm daily',
  receiptFooter: 'Thank you! Visit again.',
  invoicePrefix: 'INV',
  currency: {
    currencyCode: 'INR',
    name: 'Indian Rupee',
    symbol: '₹',
    minorUnits: 2
  },
  businessTypeName: 'Grocery & Supermarkets',
  enabledModules: ['grocery'],
  setUpAt: Date.UTC(2026, 9, 1, 4, 0),
  updatedAt: Date.UTC(2026, 9, 1, 4, 0)
}

const SAMPLE_SALE: SaleDetail = {
  saleId: 1,
  invoiceNumber: 'INV000001',
  checkoutKey: 'chk-1',
  completedAt: Date.UTC(2026, 9, 19, 6, 0),
  cashierUserId: 1,
  cashierName: 'Ravi Kumar',
  customerId: null,
  customerName: 'Lakshmi Rao',
  priceListName: null,
  pricesIncludeTax: true,
  placeOfSupplyCode: null,
  grossMinor: 35_000,
  discountMinor: 1_000,
  taxableMinor: 32_380,
  taxMinor: 1_620,
  roundOffMinor: 0,
  grandTotalMinor: 34_000,
  paidMinor: 34_000,
  tenderedMinor: 50_000,
  changeMinor: 16_000,
  lines: [
    {
      saleItemId: 1,
      lineNumber: 1,
      variantId: 10,
      description: 'Sona Masoori Rice 5 kg',
      sku: 'ITEM-00010',
      hsnCode: '1006',
      unitCode: 'pcs',
      allowsFraction: false,
      quantityMilli: 1000,
      unitPriceMinor: 35_000,
      priceSource: null,
      offerName: null,
      offerSavingMinor: 0,
      priceListName: null,
      grossMinor: 35_000,
      discountMinor: 1_000,
      netMinor: 34_000,
      taxableMinor: 32_380,
      taxMinor: 1_620,
      totalMinor: 34_000,
      taxes: [
        { code: 'CGST', rateBp: 250, amountMinor: 810 },
        { code: 'SGST', rateBp: 250, amountMinor: 810 }
      ]
    }
  ],
  taxSummary: [
    { code: 'CGST', rateBp: 250, taxableMinor: 32_380, amountMinor: 810 },
    { code: 'SGST', rateBp: 250, taxableMinor: 32_380, amountMinor: 810 }
  ],
  payments: [
    {
      salePaymentId: 1,
      paymentMethodId: 1,
      methodCode: 'cash',
      methodName: 'Cash',
      kind: 'cash',
      amountMinor: 20_000,
      tenderedMinor: 36_000,
      changeMinor: 16_000,
      reference: null,
      verificationNotice: null
    },
    {
      salePaymentId: 2,
      paymentMethodId: 2,
      methodCode: 'upi',
      methodName: 'UPI',
      kind: 'upi',
      amountMinor: 14_000,
      tenderedMinor: null,
      changeMinor: 0,
      reference: 'UTR9988',
      verificationNotice: 'Recorded (not verified)'
    }
  ],
  refunds: [],
  voidInfo: null
}

describe('Receipt template engine (M13-02, M13-03, M13-05)', () => {
  it('formats 58 mm (32-col) and 80 mm (48-col) receipts within column limits', () => {
    for (const width of [58, 80] as const) {
      const doc = buildReceiptDocument(STORE, SAMPLE_SALE, { paperWidthMm: width })
      const maxCols = RECEIPT_WIDTH_COLS[width]
      expect(doc.columns).toBe(maxCols)
      expect(doc.isReprint).toBe(false)

      for (const line of doc.lines) {
        expect(line.length).toBeLessThanOrEqual(maxCols)
      }

      const fullText = doc.lines.join('\n')
      expect(fullText).toContain('ANNAPOORNA SUPER MART')
      expect(fullText).toContain('GSTIN: 29AABCU9603R1ZJ')
      expect(fullText).toContain('Open 7am to 10pm daily')
      expect(fullText).toContain('INV000001')
      expect(fullText).toContain('Cashier: Ravi Kumar')
      expect(fullText).toContain('Customer: Lakshmi Rao')
      expect(fullText).toContain('Sona Masoori Rice 5 kg')
      expect(fullText).toContain('[HSN:1006]')
      expect(fullText).toContain('CGST 2.50% (incl.)')
      expect(fullText).toContain('SGST 2.50% (incl.)')
      expect(fullText).toContain('TOTAL PAYABLE')
      expect(fullText).toContain('Paid: UPI (UTR9988)')
      expect(fullText).toContain('Recorded (not verified)')
      expect(fullText).toContain('Change returned')
      expect(fullText).toContain('Thank you! Visit again.')
      expect(fullText).not.toContain('DUPLICATE / REPRINT')

      const html = renderReceiptHtml(doc)
      expect(html).toContain(`size: ${width}mm auto`)
      expect(html).toContain('INV000001')
    }
  })

  it('keeps the receipt in the middle of the roll, never wraps a line, and shows the logo', () => {
    const PNG =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
    for (const width of [58, 80] as const) {
      const doc = buildReceiptDocument(STORE, SAMPLE_SALE, { paperWidthMm: width })
      const html = renderReceiptHtml(doc)
      // Exactly the receipt's own columns, centred, no page margin that the driver could add to.
      expect(html).toContain(`width: ${doc.columns}ch`)
      expect(html).toContain('margin: 0 auto')
      expect(html).toContain('white-space: pre;')
      expect(html).toContain('margin: 0;')
      expect(html).not.toContain('<img')
      const withLogo = renderReceiptHtml(doc, PNG)
      expect(withLogo).toContain(`<img class="logo" src="${PNG}" alt="" />`)
      expect(withLogo.indexOf('<img')).toBeLessThan(withLogo.indexOf('<pre>'))
      // A picture that is not a PNG or JPEG data URL is never put in the page.
      expect(renderReceiptHtml(doc, 'https://example.com/x.png')).not.toContain('<img')
      expect(renderReceiptHtml(doc, 'data:image/svg+xml;base64,AAAA')).not.toContain('<img')
    }
  })

  it('prints a reprint like the original, with no DUPLICATE word, and marks voided sales with VOIDED INVOICE (M13-05)', () => {
    const voidedSale: SaleDetail = {
      ...SAMPLE_SALE,
      voidInfo: {
        voidedAt: Date.UTC(2026, 9, 19, 7, 0),
        voidedByUserId: 1,
        voidedByName: 'Ravi Kumar',
        approvedByUserId: null,
        approvedByName: null,
        reason: 'Wrong item'
      }
    }
    const doc = buildReceiptDocument(STORE, voidedSale, {
      paperWidthMm: 80,
      isReprint: true
    })
    expect(doc.isReprint).toBe(true)
    expect(doc.isVoided).toBe(true)
    const fullText = doc.lines.join('\n')
    expect(fullText).not.toContain('DUPLICATE')
    expect(fullText).toContain('*** VOIDED INVOICE ***')
  })
})

describe('ESC/POS raw byte-stream encoder (M21-04)', () => {
  it('encodes initialization, optional cash-drawer kick, ASCII text, and paper cut', () => {
    const doc = buildReceiptDocument(STORE, SAMPLE_SALE, { paperWidthMm: 80 })
    const withDrawer = encodeEscPosReceipt(doc, { openCashDrawer: true, cutPaper: true })

    // Starts with ESC @ (0x1b, 0x40) followed by drawer kick ESC p 0 25 250 (0x1b, 0x70, 0x00, 0x19, 0xfa)
    expect(Array.from(withDrawer.slice(0, 7))).toEqual([0x1b, 0x40, 0x1b, 0x70, 0x00, 0x19, 0xfa])
    // Ends with GS V 66 3 (0x1d, 0x56, 0x42, 0x03)
    expect(Array.from(withDrawer.slice(-4))).toEqual([0x1d, 0x56, 0x42, 0x03])

    // Without drawer kick
    const withoutDrawer = encodeEscPosReceipt(doc, { openCashDrawer: false })
    expect(Array.from(withoutDrawer.slice(0, 2))).toEqual([0x1b, 0x40])
    expect(Array.from(withoutDrawer.slice(2, 5))).toEqual([0x1b, 0x61, 0x00])
  })
})

describe('Price & barcode label generator (M24-03)', () => {
  it('builds a printable label with Code-128B SVG barcode, MRP, and copies', () => {
    const svg = renderCode128Svg('8901052001012')
    expect(svg).toContain('<svg')
    expect(svg).toContain('aria-label="Barcode 8901052001012"')

    const label = buildPriceLabel({
      storeName: STORE.name,
      productName: 'Turmeric Powder',
      variantName: '200 g',
      sku: 'ITEM-00005',
      barcode: '8901052001012',
      unitCode: 'pcs',
      sellingPriceMinor: 6500,
      mrpMinor: 7200,
      currency: STORE.currency,
      packedDate: '2026-10-20',
      copies: 3
    })

    expect(label.title).toBe('Turmeric Powder · 200 g')
    expect(label.priceText).toBe('₹65.00')
    expect(label.mrpText).toBe('₹72.00')
    expect(label.copies).toBe(3)
    expect(label.html.match(/class="label"/g)?.length).toBe(3)
    expect(label.html).toContain('Packed: 2026-10-20')
  })
})

describe('serial numbers and warranty on the receipt (M25-08)', () => {
  const withDevices = (
    serials: NonNullable<SaleDetail['lines'][number]['serials']>
  ): SaleDetail => ({
    ...SAMPLE_SALE,
    lines: [{ ...SAMPLE_SALE.lines[0]!, serials }]
  })

  it('prints no serial lines for a sale without devices', () => {
    const text = buildReceiptDocument(STORE, SAMPLE_SALE, { paperWidthMm: 80 }).lines.join('\n')
    expect(text).not.toContain('S/N')
    expect(text).not.toContain('IMEI')
    expect(text).not.toContain('arranty')
  })

  it('prints each device and the warranty end date under its line', () => {
    const doc = buildReceiptDocument(
      STORE,
      withDevices([
        {
          serialPrimary: '490154203237518',
          serialSecondary: '490154203237526',
          warrantyMonths: 12,
          warrantyEndsOn: '2027-10-19'
        },
        {
          serialPrimary: 'SN-2',
          serialSecondary: null,
          warrantyMonths: 12,
          warrantyEndsOn: '2027-10-19'
        }
      ]),
      { paperWidthMm: 80 }
    )
    expect(doc.lines).toContain('  IMEI: 490154203237518 / 490154203237526')
    expect(doc.lines).toContain('  S/N: SN-2')
    expect(doc.lines.filter((l) => l.startsWith('  Warranty: 12 months, till'))).toHaveLength(1)
    expect(doc.lines.join('\n')).toContain('19 Oct 2027')
  })

  it('says so when a device has no warranty', () => {
    const doc = buildReceiptDocument(
      STORE,
      withDevices([
        { serialPrimary: 'SN-9', serialSecondary: null, warrantyMonths: 0, warrantyEndsOn: null }
      ]),
      { paperWidthMm: 58 }
    )
    expect(doc.lines).toContain('  No warranty')
  })

  it('keeps every line inside the paper width', () => {
    const doc = buildReceiptDocument(
      STORE,
      withDevices([
        {
          serialPrimary: '490154203237518',
          serialSecondary: '490154203237526',
          warrantyMonths: 12,
          warrantyEndsOn: '2027-10-19'
        }
      ]),
      { paperWidthMm: 58 }
    )
    for (const line of doc.lines) expect(line.length).toBeLessThanOrEqual(32)
  })
})

describe('UPI QR code on the receipt (A4-19)', () => {
  const LINK = 'upi://pay?pa=shop@okbank&pn=Shop&am=50.00&cu=INR&tn=Invoice%20INV1'

  it('has no QR code unless a UPI link is given', () => {
    const doc = buildReceiptDocument(STORE, SAMPLE_SALE, { paperWidthMm: 80 })
    expect(doc.upiLink).toBeNull()
    expect(renderReceiptHtml(doc)).not.toContain('<svg')
    expect(Array.from(encodeEscPosReceipt(doc)).join(',')).not.toContain('29,40,107')
  })

  it('draws the QR code on the printed page and asks the printer for one in ESC/POS', () => {
    const doc = buildReceiptDocument(STORE, SAMPLE_SALE, { paperWidthMm: 58, upiLink: LINK })
    expect(renderReceiptHtml(doc)).toContain('<svg')
    expect(renderReceiptHtml(doc)).toContain('Scan to pay the balance by UPI')
    const bytes = Array.from(encodeEscPosReceipt(doc))
    // GS ( k 3 0 49 81 48: print the stored QR code
    const print = [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]
    expect(bytes.join(',')).toContain(print.join(','))
    const text = new TextDecoder().decode(
      Uint8Array.from(bytes.filter((b) => b >= 0x20 && b < 0x7f))
    )
    expect(text).toContain(LINK)
  })
})
