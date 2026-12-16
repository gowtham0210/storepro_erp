import { describe, expect, it } from 'vitest'
import type { ItemLookup, SalesDocumentDetail } from '@shared/ipc/contract'
import { documentAllocation, documentsToCart, setCartCustomer, toCheckoutInput } from './cart'

const SOAP: ItemLookup = {
  variantId: 11,
  productId: 2,
  name: 'Neem Soap',
  sku: 'SOAP-1',
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: 5_000,
  mrpMinor: null,
  taxClassId: 3,
  tracksInventory: true,
  onHandMilli: 50_000
}
const RICE: ItemLookup = { ...SOAP, variantId: 12, name: 'Ponni Rice', sku: 'RICE-1' }
const ITEMS = new Map([
  [11, SOAP],
  [12, RICE]
])

function doc(
  id: number,
  number: string,
  lines: {
    itemId: number
    variantId: number
    qty: number
    invoiced?: number
    price?: number
    discount?: number
  }[],
  extra: Partial<SalesDocumentDetail> = {}
): SalesDocumentDetail {
  return {
    salesDocumentId: id,
    advanceMinor: 0,
    advances: [],
    invoices: [],
    kind: 'sale_order',
    documentNumber: number,
    status: 'open',
    customerId: 5,
    customerName: 'Anand Stores',
    issuedAt: 0,
    dueOn: null,
    grandTotalMinor: 0,
    createdByName: 'Ravi',
    notes: null,
    pricesIncludeTax: true,
    placeOfSupplyCode: null,
    shippingAddress: null,
    grossMinor: 0,
    discountMinor: 0,
    taxableMinor: 0,
    taxMinor: 0,
    roundOffMinor: 0,
    lines: lines.map((l, i) => ({
      documentItemId: l.itemId,
      lineNumber: i + 1,
      variantId: l.variantId,
      description: l.variantId === 11 ? 'Neem Soap' : 'Ponni Rice',
      sku: '',
      hsnCode: null,
      unitCode: 'pcs',
      quantityMilli: l.qty,
      unitPriceMinor: l.price ?? 5_000,
      discountMinor: l.discount ?? 0,
      taxableMinor: 0,
      totalMinor: 0,
      invoicedMilli: l.invoiced ?? 0,
      taxes: []
    })),
    taxSummary: [],
    cancelledAt: null,
    cancelReason: null,
    ...extra
  }
}

describe('A bill from several documents (M31-06)', () => {
  it('puts the same item of two documents on one line, with what is left of each', () => {
    const cart = documentsToCart(
      [
        doc(1, 'SO1', [{ itemId: 101, variantId: 11, qty: 2_000, invoiced: 500 }]),
        doc(2, 'SO2', [
          { itemId: 201, variantId: 11, qty: 3_000 },
          { itemId: 202, variantId: 12, qty: 1_000 }
        ])
      ],
      ITEMS
    )
    expect(cart.lines.map((l) => [l.variantId, l.quantityMilli])).toEqual([
      [11, 4_500],
      [12, 1_000]
    ])
    expect(cart.lines[0]!.documentItems).toEqual([
      { documentItemId: 101, leftMilli: 1_500, unitPriceMinor: 5_000 },
      { documentItemId: 201, leftMilli: 3_000, unitPriceMinor: 5_000 }
    ])
    expect(cart.customerName).toBe('Anand Stores')
    expect(cart.documentNotes).toEqual([])
  })

  it('adds up the discounts, scaled to what is left', () => {
    const cart = documentsToCart(
      [
        doc(1, 'SO1', [{ itemId: 101, variantId: 11, qty: 2_000, invoiced: 1_000, discount: 200 }]),
        doc(2, 'SO2', [{ itemId: 201, variantId: 11, qty: 1_000, discount: 50 }])
      ],
      ITEMS
    )
    expect(cart.lines[0]!.discount).toEqual({ kind: 'amount', minor: 150 })
  })

  it('points out different prices, states and delivery addresses', () => {
    const cart = documentsToCart(
      [
        doc(1, 'SO1', [{ itemId: 101, variantId: 11, qty: 1_000, price: 5_000 }], {
          shippingAddress: 'Godown 7'
        }),
        doc(2, 'SO2', [{ itemId: 201, variantId: 11, qty: 1_000, price: 4_500 }], {
          placeOfSupplyCode: '33',
          shippingAddress: 'Shop 2'
        })
      ],
      ITEMS
    )
    expect(cart.documentNotes).toHaveLength(3)
    expect(cart.documentNotes.join(' ')).toMatch(/different prices/)
    expect(cart.documentNotes.join(' ')).toMatch(/different states/)
    expect(cart.documentNotes.join(' ')).toMatch(/different delivery addresses/)
    // The first document decides the price, the delivery address and the tax.
    expect(cart.lines[0]!.unitPriceMinor).toBe(5_000)
    expect(cart.shippingAddress).toBe('Godown 7')
    expect(cart.supply).toBeNull()
  })

  it('leaves out what is all invoiced already', () => {
    const cart = documentsToCart(
      [doc(1, 'SO1', [{ itemId: 101, variantId: 11, qty: 1_000, invoiced: 1_000 }])],
      ITEMS
    )
    expect(cart.lines).toEqual([])
  })

  it('shares the quantity on the bill among the documents in order, and sends no more than is left', () => {
    const cart = documentsToCart(
      [
        doc(1, 'SO1', [{ itemId: 101, variantId: 11, qty: 2_000 }]),
        doc(2, 'SO2', [{ itemId: 201, variantId: 11, qty: 3_000 }])
      ],
      ITEMS
    )
    const line = cart.lines[0]!
    expect(documentAllocation(line)).toEqual([
      { documentItemId: 101, quantityMilli: 2_000 },
      { documentItemId: 201, quantityMilli: 3_000 }
    ])
    // Fewer on the bill: the first document is served first.
    expect(documentAllocation({ ...line, quantityMilli: 3_000 })).toEqual([
      { documentItemId: 101, quantityMilli: 2_000 },
      { documentItemId: 201, quantityMilli: 1_000 }
    ])
    // More than the documents hold: the extra is an ordinary sale.
    expect(documentAllocation({ ...line, quantityMilli: 7_000 })).toEqual([
      { documentItemId: 101, quantityMilli: 2_000 },
      { documentItemId: 201, quantityMilli: 3_000 }
    ])
    const sent = toCheckoutInput({ ...cart, lines: [{ ...line, quantityMilli: 3_000 }] }, [
      { paymentMethodId: 1, amountMinor: 100 }
    ])
    expect(sent.lines[0]!.documentItems).toEqual([
      { documentItemId: 101, quantityMilli: 2_000 },
      { documentItemId: 201, quantityMilli: 1_000 }
    ])
  })

  it('forgets the notes when another customer is chosen', () => {
    const cart = documentsToCart(
      [
        doc(1, 'SO1', [{ itemId: 101, variantId: 11, qty: 1_000 }], { shippingAddress: 'x' }),
        doc(2, 'SO2', [{ itemId: 201, variantId: 11, qty: 1_000 }])
      ],
      ITEMS
    )
    expect(cart.documentNotes.length).toBeGreaterThan(0)
    expect(setCartCustomer(cart, { customerId: 9, name: 'Other' }).documentNotes).toEqual([])
  })

  it('marks delivery challan parts with goodsOut, leaving quotation and order parts without it', () => {
    const cart = documentsToCart(
      [
        doc(1, 'EST1', [{ itemId: 101, variantId: 11, qty: 1_000 }], { kind: 'estimate' }),
        doc(2, 'SO1', [{ itemId: 201, variantId: 11, qty: 2_000 }], { kind: 'sale_order' }),
        doc(3, 'DC1', [{ itemId: 301, variantId: 11, qty: 3_000 }], { kind: 'delivery_challan' })
      ],
      ITEMS
    )
    const parts = cart.lines[0]!.documentItems!
    expect(parts).toEqual([
      { documentItemId: 101, leftMilli: 1_000, unitPriceMinor: 5_000 },
      { documentItemId: 201, leftMilli: 2_000, unitPriceMinor: 5_000 },
      { documentItemId: 301, leftMilli: 3_000, unitPriceMinor: 5_000, goodsOut: true }
    ])
    expect('goodsOut' in parts[0]!).toBe(false)
    expect('goodsOut' in parts[1]!).toBe(false)
  })
})
