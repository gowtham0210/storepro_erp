import { describe, expect, it } from 'vitest'
import { buildCustomerStatementA4, renderCustomerStatementA4Html } from './customerStatementA4'
import type { CustomerStatement, CustomerStatementEntry, StoreProfile } from './ipc/contract'

const STORE: StoreProfile = {
  name: 'Sri Mobiles & Gadgets',
  addressLine1: '42 Gandhi Bazaar Main Road',
  addressLine2: null,
  city: 'Bengaluru',
  regionCode: 'KA',
  postalCode: '560004',
  countryCode: 'IN',
  phone: '+91 80 2667 1234',
  email: null,
  taxRegistrationNumber: '29AABCU9603R1ZJ',
  currencyCode: 'INR',
  timeZone: 'Asia/Kolkata',
  businessTypeCode: 'electronics',
  pricesIncludeTax: true,
  allowNegativeStock: false,
  receiptHeader: null,
  receiptFooter: 'Thank you! Visit again.',
  invoicePrefix: 'INV',
  currency: { currencyCode: 'INR', name: 'Indian Rupee', symbol: '₹', minorUnits: 2 },
  businessTypeName: 'Electronics',
  enabledModules: ['electronics'],
  setUpAt: 0,
  updatedAt: 0
}

function entry(over: Partial<CustomerStatementEntry>): CustomerStatementEntry {
  return {
    key: 'k',
    kind: 'sale',
    of: 'sale',
    occurredAt: 0,
    date: '2026-10-05',
    documentNumber: 'INV000012',
    saleId: 12,
    customerReceiptId: null,
    methodName: null,
    reference: null,
    note: null,
    reversed: false,
    amountMinor: 250_000,
    balanceMinor: 350_000,
    ...over
  }
}

const STATEMENT: CustomerStatement = {
  customerId: 1,
  customerName: 'Meena <Stores>',
  from: '2026-10-01',
  to: '2026-10-31',
  broughtForwardMinor: 100_000,
  entries: [
    entry({}),
    entry({
      key: 'r',
      kind: 'repayment',
      of: 'repayment',
      documentNumber: 'RCP000001',
      saleId: null,
      methodName: 'UPI',
      reference: 'UTR1',
      amountMinor: -400_000,
      balanceMinor: -50_000
    })
  ],
  totals: { soldMinor: 250_000, refundedMinor: 0, repaidMinor: 400_000, otherMinor: 0 },
  closingBalanceMinor: -50_000
}

const OPTIONS = { printedAt: Date.UTC(2026, 10, 1, 6, 0), printedByName: 'Ravi Kumar' }

describe('A4 customer statement (A4-09)', () => {
  it('writes the period, who printed it and when', () => {
    const doc = buildCustomerStatementA4(STORE, STATEMENT, null, OPTIONS)
    expect(doc.periodText).toBe('1 Oct 2026 to 31 Oct 2026')
    expect(doc.printedText).toContain('1 Nov 2026')
    expect(doc.printedText).toContain('by Ravi Kumar')
    expect(
      buildCustomerStatementA4(STORE, { ...STATEMENT, from: null }, null, OPTIONS).periodText
    ).toBe('Up to 31 Oct 2026')
  })

  it('puts a sale under Owes more and a repayment under Owes less, with the balance after each', () => {
    const doc = buildCustomerStatementA4(STORE, STATEMENT, null, OPTIONS)
    expect(doc.broughtForward).toEqual({
      label: 'Balance brought forward',
      balanceText: '1,000.00'
    })
    expect(doc.rows[0]).toMatchObject({
      title: 'Sale INV000012 on account',
      owesMoreText: '2,500.00',
      owesLessText: '',
      balanceText: '3,500.00'
    })
    expect(doc.rows[1]).toMatchObject({
      title: 'Repayment RCP000001',
      detail: 'UPI UTR1',
      owesMoreText: '',
      owesLessText: '4,000.00',
      balanceText: '500.00 credit'
    })
  })

  it('says credit held when the customer is in credit, and you owe otherwise', () => {
    const credit = buildCustomerStatementA4(STORE, STATEMENT, null, OPTIONS)
    expect(credit.closing).toEqual({ label: 'Credit held for you', value: '₹500.00' })
    const owing = buildCustomerStatementA4(
      STORE,
      { ...STATEMENT, closingBalanceMinor: 350_000 },
      null,
      OPTIONS
    )
    expect(owing.closing).toEqual({ label: 'You owe', value: '₹3,500.00' })
  })

  it('lists returns and adjustments in the summary only when there are some', () => {
    const plain = buildCustomerStatementA4(STORE, STATEMENT, null, OPTIONS).summary
    expect(plain.map((t) => t.label)).toEqual(['Sold on account', 'Repaid'])
    const full = buildCustomerStatementA4(
      STORE,
      { ...STATEMENT, totals: { ...STATEMENT.totals, refundedMinor: 50_000, otherMinor: -20_000 } },
      null,
      OPTIONS
    ).summary
    expect(full.map((t) => [t.label, t.value])).toEqual([
      ['Sold on account', '₹2,500.00'],
      ['Returns credited', '₹500.00'],
      ['Repaid', '₹4,000.00'],
      ['Opening and adjustments', '-₹200.00']
    ])
  })

  it('marks a reversed entry and says so when there are no entries', () => {
    const html = renderCustomerStatementA4Html(
      buildCustomerStatementA4(
        STORE,
        { ...STATEMENT, entries: [entry({ reversed: true })] },
        null,
        OPTIONS
      )
    )
    expect(html).toContain('(reversed)')
    const empty = renderCustomerStatementA4Html(
      buildCustomerStatementA4(STORE, { ...STATEMENT, entries: [] }, null, OPTIONS)
    )
    expect(empty).toContain('No entries in this period')
  })

  it('uses the customer record for the address, and escapes every name', () => {
    const html = renderCustomerStatementA4Html(
      buildCustomerStatementA4(
        STORE,
        STATEMENT,
        {
          name: 'Meena <Stores>',
          phone: '+91 98765 43210',
          address: '7 Temple Street\nChennai 600001',
          taxRegistrationNumber: '33AAPFU0939F1ZV'
        },
        OPTIONS
      )
    )
    expect(html).toContain('Meena &lt;Stores&gt;')
    expect(html).not.toContain('Meena <Stores>')
    expect(html).toContain('7 Temple Street')
    expect(html).toContain('Ph: +91 98765 43210')
    expect(html).toContain('GSTIN: 33AAPFU0939F1ZV')
  })

  it('lists the devices with their warranty, a returned one as Returned', () => {
    const doc = buildCustomerStatementA4(STORE, STATEMENT, null, {
      ...OPTIONS,
      devices: [
        {
          name: 'Phone X',
          serial: '490154203237518 / 490154203237526',
          invoiceNumber: 'INV000012',
          warrantyEndsOn: '2027-10-05',
          warrantyNote: null
        },
        {
          name: 'Phone Y',
          serial: 'SN-2',
          invoiceNumber: 'INV000013',
          warrantyEndsOn: null,
          warrantyNote: 'Returned'
        },
        {
          name: 'Cable',
          serial: 'SN-3',
          invoiceNumber: 'INV000014',
          warrantyEndsOn: null,
          warrantyNote: null
        }
      ]
    })
    expect(doc.devices.map((d) => d.warrantyText)).toEqual([
      'Until 5 Oct 2027',
      'Returned',
      'No warranty'
    ])
    const html = renderCustomerStatementA4Html(doc)
    expect(html).toContain('Devices bought')
    expect(html.match(/<tr class="item">/g)).toHaveLength(1 + 2 + 3)
  })

  it('repeats the headings, keeps rows whole and has one totals block, for 1, 12 and 120 entries', () => {
    for (const count of [1, 12, 120]) {
      const html = renderCustomerStatementA4Html(
        buildCustomerStatementA4(
          STORE,
          { ...STATEMENT, entries: Array.from({ length: count }, () => entry({})) },
          null,
          OPTIONS
        )
      )
      // One row for the balance brought forward, then one for each entry.
      expect(html.match(/<tr class="item">/g)).toHaveLength(count + 1)
      expect(html.match(/<div class="closing">/g)).toHaveLength(1)
      expect(html).toContain('table.items thead { display: table-header-group; }')
      expect(html).toContain('size: A4;')
    }
  })
})
