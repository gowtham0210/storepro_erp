import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type {
  HeldBillDetail,
  HeldBillSummary,
  ItemLookup,
  SaleSerialMatch
} from '@shared/ipc/contract'
import {
  addItemToCart,
  addSerialToCart,
  createEmptyCart,
  removeSerialFromCart,
  resumeHeldBillToCart,
  serialGaps,
  serialOnBill,
  toCheckoutInput,
  toHoldBillInput,
  updateLineQuantity,
  priceCart
} from '../sales/cart'
import { fakeBackend, STORE, TAX_CLASSES } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const PHONE: ItemLookup = {
  variantId: 11,
  productId: 2,
  name: 'Phone X',
  sku: 'PHONE-X',
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: 10_000_00,
  mrpMinor: null,
  taxClassId: 2,
  tracksInventory: true,
  onHandMilli: 3000
}

const serial = (id: number, primary: string, extra: Partial<SaleSerialMatch> = {}) => ({
  serialUnitId: id,
  serialPrimary: primary,
  serialSecondary: null,
  isPlaceholder: false,
  problem: null,
  ...extra
})

const match = (
  id: number,
  primary: string,
  extra: Partial<SaleSerialMatch> = {}
): SaleSerialMatch => ({
  serialUnitId: id,
  variantId: 11,
  name: 'Phone X',
  sku: 'PHONE-X',
  serialPrimary: primary,
  serialSecondary: null,
  isPlaceholder: false,
  sellable: true,
  problem: null,
  ...extra
})

describe('the bill, as a cart (M25-06)', () => {
  it('a scanned device fills its line, and the next one adds a unit', () => {
    let cart = addSerialToCart(createEmptyCart(), PHONE, serial(1, 'SN-1'))
    expect(cart.lines[0]).toMatchObject({ quantityMilli: 1000 })
    expect(cart.lines[0]!.serials.map((s) => s.serialPrimary)).toEqual(['SN-1'])
    cart = addSerialToCart(cart, PHONE, serial(2, 'SN-2'))
    expect(cart.lines).toHaveLength(1)
    expect(cart.lines[0]!.quantityMilli).toBe(2000)
    expect(serialOnBill(cart, 2)).toBe(true)
    expect(serialOnBill(cart, 9)).toBe(false)
  })

  it('a device fills an open place before it adds a unit', () => {
    let cart = addItemToCart(createEmptyCart(), PHONE, 2000)
    cart = addSerialToCart(cart, PHONE, serial(1, 'SN-1'))
    expect(cart.lines[0]!.quantityMilli).toBe(2000)
    expect(serialGaps(cart, [11])).toEqual([
      { variantId: 11, name: 'Phone X', message: '1 serial number to add' }
    ])
    cart = addSerialToCart(cart, PHONE, serial(2, 'SN-2'))
    expect(cart.lines[0]!.quantityMilli).toBe(2000)
    expect(serialGaps(cart, [11])).toEqual([])
  })

  it('needs no devices for an item that does not track serials', () => {
    const cart = addItemToCart(createEmptyCart(), PHONE, 2000)
    expect(serialGaps(cart, [])).toEqual([])
  })

  it('lowering the quantity drops the devices picked last; removing one leaves a place open', () => {
    let cart = addSerialToCart(createEmptyCart(), PHONE, serial(1, 'SN-1'))
    cart = addSerialToCart(cart, PHONE, serial(2, 'SN-2'))
    cart = addSerialToCart(cart, PHONE, serial(3, 'SN-3'))
    cart = updateLineQuantity(cart, 11, 2000)
    expect(cart.lines[0]!.serials.map((s) => s.serialPrimary)).toEqual(['SN-1', 'SN-2'])
    cart = removeSerialFromCart(cart, 11, 1)
    expect(cart.lines[0]!.quantityMilli).toBe(2000)
    expect(serialGaps(cart, [11])[0]!.message).toBe('1 serial number to add')
  })

  it('a device no longer in stock blocks the bill, with the reason', () => {
    const cart = addSerialToCart(
      createEmptyCart(),
      PHONE,
      serial(1, 'SN-1', { problem: 'Serial not available: sold' })
    )
    expect(serialGaps(cart, [11])).toEqual([
      { variantId: 11, name: 'Phone X', message: 'SN-1: Serial not available: sold' }
    ])
  })

  it('sends the devices with the checkout and with a held bill', () => {
    let cart = addSerialToCart(createEmptyCart(), PHONE, serial(1, 'SN-1'))
    cart = addSerialToCart(cart, PHONE, serial(2, 'SN-2'))
    expect(toCheckoutInput(cart, []).lines[0]).toMatchObject({ serialUnitIds: [1, 2] })
    const calculated = priceCart(
      cart,
      { pricesIncludeTax: true, regime: 'gst', roundingMinor: 1 },
      TAX_CLASSES
    )
    expect(toHoldBillInput(cart, calculated, null).items[0]).toMatchObject({
      serialUnitIds: [1, 2]
    })
    // A plain line sends none.
    const plain = addItemToCart(createEmptyCart(), PHONE, 1000)
    expect(toCheckoutInput(plain, []).lines[0]).not.toHaveProperty('serialUnitIds')
  })

  it('sends the reason only when a device with no serial number is on the bill', () => {
    let cart = addSerialToCart(
      createEmptyCart(),
      PHONE,
      serial(1, 'PENDING-SERIAL-1', { isPlaceholder: true })
    )
    cart = { ...cart, serialReason: '  Supplier sent no list ' }
    expect(toCheckoutInput(cart, [])).toMatchObject({ serialReason: 'Supplier sent no list' })
    const plain = {
      ...addSerialToCart(createEmptyCart(), PHONE, serial(1, 'SN-1')),
      serialReason: 'x'
    }
    expect(toCheckoutInput(plain, [])).not.toHaveProperty('serialReason')
  })

  it('a resumed held bill marks a device that is no longer in stock', () => {
    const held: HeldBillDetail = {
      heldBillId: 1,
      label: null,
      customerId: null,
      customerName: null,
      customerAllowsCredit: false,
      heldByName: 'Ravi',
      heldAt: 0,
      items: [
        {
          lineNumber: 1,
          item: PHONE,
          quantityMilli: 2000,
          unitPriceOverrideMinor: null,
          discountMinor: 0,
          serials: [
            { ...serial(1, 'SN-1'), available: true, problem: null },
            { ...serial(2, 'SN-2'), available: false, problem: 'Serial not available: sold' }
          ]
        }
      ]
    }
    const cart = resumeHeldBillToCart(held)
    expect(cart.lines[0]!.serials.map((s) => s.problem)).toEqual([
      null,
      'Serial not available: sold'
    ])
    expect(serialGaps(cart, [11])[0]!.message).toBe('SN-2: Serial not available: sold')
  })
})

describe('the billing screen with the Electronics module on (M25-06)', () => {
  function serve(): void {
    fakeBackend.on('store:get-profile', () => ({
      ...STORE,
      enabledModules: ['grocery', 'electronics']
    }))
    fakeBackend.on('serials:tracked-variants', ({ variantIds }) =>
      variantIds.filter((id) => id === PHONE.variantId)
    )
    fakeBackend.on('products:find-by-barcode', ({ barcode }) =>
      barcode === 'PHONE-X' ? { ...PHONE, scannedQuantityMilli: 1000 } : null
    )
    fakeBackend.on('serials:find-for-sale', ({ text }) => {
      if (text === 'SN-1') return [match(1, 'SN-1')]
      if (text === 'SN-2') return [match(2, 'SN-2')]
      if (text === 'SN-SOLD') {
        return [match(3, 'SN-SOLD', { sellable: false, problem: 'not in stock: sold' })]
      }
      if (text === 'TAB-1') {
        return [match(4, 'TAB-1', { variantId: 12, name: 'Tablet Y', sku: 'TAB-Y' })]
      }
      return []
    })
  }

  it('a serial number scanned in the scan box puts the device on the bill', async () => {
    const user = userEvent.setup()
    serve()
    renderApp('/billing')
    const scan = await screen.findByLabelText('Scan barcode or enter SKU')
    await user.type(scan, 'SN-1{Enter}')
    expect(await screen.findByText('Phone X')).toBeTruthy()
    const list = await screen.findByRole('list', { name: 'Serial numbers of Phone X' })
    expect(within(list).getByText('SN-1')).toBeTruthy()
    expect(fakeBackend.callsTo('products:find-by-barcode')).toEqual([
      { barcode: 'SN-1' },
      { barcode: 'PHONE-X' }
    ])
    // The next device adds a unit.
    await user.type(scan, 'SN-2{Enter}')
    await waitFor(() =>
      expect((screen.getByLabelText('Quantity of Phone X') as HTMLInputElement).value).toBe('2')
    )
    expect(screen.getByText('SN-2')).toBeTruthy()
  })

  it('refuses a device that is not in stock, with its status', async () => {
    const user = userEvent.setup()
    serve()
    renderApp('/billing')
    await user.type(await screen.findByLabelText('Scan barcode or enter SKU'), 'SN-SOLD{Enter}')
    expect(await screen.findByText('SN-SOLD is not in stock: sold.')).toBeTruthy()
    expect(screen.queryByRole('table', { name: 'Current bill items' })).toBeNull()
  })

  it('a tracked item added without a serial number cannot be paid until one is given', async () => {
    const user = userEvent.setup()
    serve()
    renderApp('/billing')
    await user.type(await screen.findByLabelText('Scan barcode or enter SKU'), 'PHONE-X{Enter}')
    expect(await screen.findByText('Serial numbers needed before payment')).toBeTruthy()
    expect(screen.getByText('Phone X: 1 serial number to add')).toBeTruthy()
    const pay = screen.getByRole('button', { name: /Take payment/ }) as HTMLButtonElement
    expect(pay.disabled).toBe(true)

    // Typing the serial number under the line fills it.
    await user.type(screen.getByLabelText('Serial number for Phone X'), 'SN-1{Enter}')
    await waitFor(() =>
      expect(screen.queryByText('Serial numbers needed before payment')).toBeNull()
    )
    expect(
      (screen.getByRole('button', { name: /Take payment/ }) as HTMLButtonElement).disabled
    ).toBe(false)
  })

  it('refuses a serial number of another item under a line', async () => {
    const user = userEvent.setup()
    serve()
    renderApp('/billing')
    await user.type(await screen.findByLabelText('Scan barcode or enter SKU'), 'PHONE-X{Enter}')
    await user.type(await screen.findByLabelText('Serial number for Phone X'), 'TAB-1{Enter}')
    expect(await screen.findByText('TAB-1 belongs to a different item: Tablet Y.')).toBeTruthy()
  })

  it('refuses the same device twice on one bill', async () => {
    const user = userEvent.setup()
    serve()
    renderApp('/billing')
    const scan = await screen.findByLabelText('Scan barcode or enter SKU')
    await user.type(scan, 'SN-1{Enter}')
    await screen.findByRole('list', { name: 'Serial numbers of Phone X' })
    await user.type(scan, 'SN-1{Enter}')
    expect(await screen.findByText('SN-1 is already on this bill.')).toBeTruthy()
    expect((screen.getByLabelText('Quantity of Phone X') as HTMLInputElement).value).toBe('1')
  })

  it('holds the bill with the devices picked', async () => {
    const user = userEvent.setup()
    serve()
    const held: HeldBillSummary = {
      heldBillId: 1,
      label: null,
      customerId: null,
      customerName: null,
      heldByUserId: 1,
      heldByName: 'Ravi',
      heldAt: 0,
      lineCount: 1,
      itemSummary: 'Phone X'
    }
    fakeBackend.on('sales:hold', () => held)
    renderApp('/billing')
    await user.type(await screen.findByLabelText('Scan barcode or enter SKU'), 'SN-1{Enter}')
    await screen.findByRole('list', { name: 'Serial numbers of Phone X' })
    await user.click(screen.getByRole('button', { name: /Hold bill/ }))
    const dialog = await screen.findByRole('dialog', { name: /Hold/ })
    await user.click(within(dialog).getByRole('button', { name: /Hold bill|Hold/ }))
    await waitFor(() => expect(fakeBackend.callsTo('sales:hold')).toHaveLength(1))
    expect(fakeBackend.callsTo('sales:hold')[0]).toMatchObject({
      items: [{ variantId: 11, quantityMilli: 1000, serialUnitIds: [1] }]
    })
  })

  it('asks for nothing while the module is off', async () => {
    const user = userEvent.setup()
    fakeBackend.on('products:find-by-barcode', () => ({ ...PHONE, scannedQuantityMilli: 1000 }))
    renderApp('/billing')
    await user.type(await screen.findByLabelText('Scan barcode or enter SKU'), 'PHONE-X{Enter}')
    await screen.findByText('Phone X')
    expect(screen.queryByLabelText('Serial number for Phone X')).toBeNull()
    expect(fakeBackend.callsTo('serials:tracked-variants')).toEqual([])
    expect(
      (screen.getByRole('button', { name: /Take payment/ }) as HTMLButtonElement).disabled
    ).toBe(false)
  })

  it('shows the plain message for an unknown code while the module is off', async () => {
    const user = userEvent.setup()
    fakeBackend.on('products:find-by-barcode', () => null)
    renderApp('/billing')
    await user.type(await screen.findByLabelText('Scan barcode or enter SKU'), '12345{Enter}')
    expect(await screen.findByText('No product matches barcode or SKU “12345”.')).toBeTruthy()
    expect(fakeBackend.callsTo('serials:find-for-sale')).toEqual([])
  })
})
