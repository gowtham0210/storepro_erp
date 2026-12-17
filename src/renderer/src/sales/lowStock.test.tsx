import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { ItemLookup } from '@shared/ipc/contract'
import { billItem, findAndAdd } from '../test/billingEntry'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'
import { stockAfterBill, type CartLine } from './cart'

const SOAP_ITEM: ItemLookup = {
  variantId: 11,
  productId: 2,
  name: 'Neem Soap',
  sku: 'SOAP-1',
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: 5_000,
  mrpMinor: null,
  taxClassId: 2,
  tracksInventory: true,
  onHandMilli: 10_000,
  reorderLevelMilli: 5_000
}

function makeLine(
  itemOverrides: Partial<ItemLookup> = {},
  lineOverrides: Partial<CartLine> = {}
): CartLine {
  const item: ItemLookup = { ...SOAP_ITEM, ...itemOverrides }
  return {
    variantId: item.variantId,
    item,
    quantityMilli: 1_000,
    unitPriceMinor: item.sellingPriceMinor,
    discount: null,
    priceLocked: false,
    price: null,
    serials: [],
    ...lineOverrides
  }
}

describe('stockAfterBill', () => {
  it('marks low when stock left equals the low-stock level', () => {
    expect(stockAfterBill(makeLine({}, { quantityMilli: 5_000 }))).toEqual({
      leftMilli: 5_000,
      unitCode: 'pcs',
      short: false,
      low: true
    })
  })

  it('is not low when stock left is one unit above the level', () => {
    expect(stockAfterBill(makeLine({}, { quantityMilli: 4_000 }))).toEqual({
      leftMilli: 6_000,
      unitCode: 'pcs',
      short: false,
      low: false
    })
  })

  it('marks short and not low when quantity is more than stock', () => {
    expect(stockAfterBill(makeLine({}, { quantityMilli: 11_000 }))).toEqual({
      leftMilli: -1_000,
      unitCode: 'pcs',
      short: true,
      low: false
    })
  })

  it('is not low when the low-stock level is null or missing', () => {
    expect(
      stockAfterBill(makeLine({ reorderLevelMilli: null }, { quantityMilli: 10_000 }))
    ).toEqual({
      leftMilli: 0,
      unitCode: 'pcs',
      short: false,
      low: false
    })
    const { reorderLevelMilli: _omitted, ...withoutLevel } = SOAP_ITEM
    expect(
      stockAfterBill({
        ...makeLine({}, { quantityMilli: 10_000 }),
        item: withoutLevel
      })
    ).toEqual({
      leftMilli: 0,
      unitCode: 'pcs',
      short: false,
      low: false
    })
  })

  it('returns null when the item does not track stock or onHandMilli is null', () => {
    expect(stockAfterBill(makeLine({ tracksInventory: false, onHandMilli: null }))).toBeNull()
    expect(stockAfterBill(makeLine({ tracksInventory: true, onHandMilli: null }))).toBeNull()
  })

  it('marks low when level is 0 and stock sells out exactly', () => {
    expect(
      stockAfterBill(
        makeLine({ onHandMilli: 5_000, reorderLevelMilli: 0 }, { quantityMilli: 5_000 })
      )
    ).toEqual({
      leftMilli: 0,
      unitCode: 'pcs',
      short: false,
      low: true
    })
  })

  it('takes nothing from stock for a line fully from a delivery challan', () => {
    const line = makeLine(
      { onHandMilli: 10_000, reorderLevelMilli: 5_000 },
      {
        quantityMilli: 6_000,
        documentItems: [
          { documentItemId: 101, leftMilli: 6_000, unitPriceMinor: 5_000, goodsOut: true }
        ]
      }
    )
    expect(stockAfterBill(line)).toEqual({
      leftMilli: 10_000,
      unitCode: 'pcs',
      short: false,
      low: false
    })
  })

  it('takes only the extra quantity from stock when a line is partly from a challan', () => {
    const line = makeLine(
      { onHandMilli: 10_000, reorderLevelMilli: 5_000 },
      {
        quantityMilli: 8_000,
        documentItems: [
          { documentItemId: 101, leftMilli: 3_000, unitPriceMinor: 5_000, goodsOut: true }
        ]
      }
    )
    expect(stockAfterBill(line)).toEqual({
      leftMilli: 5_000,
      unitCode: 'pcs',
      short: false,
      low: true
    })
  })
})

describe('Low-stock warning on the billing page', () => {
  it('shows the warning at or below the level without blocking checkout, and only the stock badge when short', async () => {
    const user = userEvent.setup()
    fakeBackend.on('products:search', () => [SOAP_ITEM])

    renderApp('/billing')
    await screen.findByRole('heading', { level: 1, name: 'Billing' })
    await findAndAdd(user, 'soap', SOAP_ITEM.name)
    await billItem(SOAP_ITEM.name)

    const table = screen.getByRole('table', { name: 'Current bill items' })
    expect(within(table).getByText('Stock: 10 pcs')).toBeTruthy()
    expect(within(table).queryByText(/^Low: /)).toBeNull()

    const qtyInput = within(table).getByLabelText(`Quantity of ${SOAP_ITEM.name}`)
    await user.clear(qtyInput)
    await user.type(qtyInput, '5{Enter}')

    expect(await within(table).findByText('Low: 5 left')).toBeTruthy()
    expect(within(table).getByText('Stock: 10 pcs')).toBeTruthy()
    const payButton = screen.getByRole('button', { name: /Take payment/ }) as HTMLButtonElement
    await waitFor(() => expect(payButton.disabled).toBe(false))

    await user.clear(qtyInput)
    await user.type(qtyInput, '11{Enter}')

    await waitFor(() => expect(within(table).queryByText(/^Low: /)).toBeNull())
    expect(within(table).getByText('Stock: 10 pcs')).toBeTruthy()
  })
})
