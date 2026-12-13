import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type {
  CheckoutInput,
  GoodsReceiptDetail,
  ItemLookup,
  PurchaseOrderDetail,
  ReturnableSale,
  ReturnDetail,
  ReturnInput,
  SaleDetail,
  SaleSerialMatch,
  SerialLookupDevice,
  SupplierListItem
} from '@shared/ipc/contract'
import { fakeBackend, STORE } from '../test/fakeBackend'
import { chooseWithKeyboard, pressEnterOn, tabTo } from '../test/keyboard'
import { renderApp } from '../test/renderApp'

/**
 * M30-17: the whole device flow with the keyboard only. Every step below is reached with Tab and
 * done with Enter or typing, never a mouse click: receive devices, sell one by its serial number,
 * look up its warranty, and take it back. A shop with a scanner and no mouse must never get stuck.
 */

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
  onHandMilli: 2000
}

function serveModule(): void {
  fakeBackend.on('store:get-profile', () => ({
    ...STORE,
    enabledModules: ['grocery', 'electronics']
  }))
  fakeBackend.on('serials:tracked-variants', ({ variantIds }) =>
    variantIds.filter((id) => id === PHONE.variantId)
  )
}

/** Goes to a screen with the sidebar link, by keyboard. */
async function goTo(user: ReturnType<typeof userEvent.setup>, screenName: string): Promise<void> {
  await screen.findByRole('heading', { level: 1 })
  await pressEnterOn(user, await screen.findByRole('link', { name: new RegExp(screenName) }))
  await screen.findByRole('heading', { level: 1, name: screenName })
}

describe('the device flow with the keyboard only (M30-17)', () => {
  it('receives devices: pick the order, receive, type the serial numbers, post and confirm', async () => {
    const user = userEvent.setup()
    serveModule()
    const supplier: SupplierListItem = {
      supplierId: 1,
      name: 'Anand Wholesale',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null,
      paymentTermsDays: 15,
      active: true,
      documentCount: 0,
      balanceMinor: 0,
      overdueMinor: 0
    }
    const order = {
      purchaseOrderId: 5,
      orderNumber: 'PO000005',
      status: 'confirmed',
      supplierId: 1,
      supplierName: 'Anand Wholesale',
      notes: null,
      createdByName: 'Ravi Kumar',
      createdAt: Date.UTC(2026, 9, 18, 5, 0),
      updatedAt: Date.UTC(2026, 9, 18, 5, 0),
      confirmedAt: Date.UTC(2026, 9, 18, 5, 1),
      closedAt: null,
      cancelledAt: null,
      totalMinor: 20_000_00,
      lines: [
        {
          lineNumber: 1,
          variantId: PHONE.variantId,
          name: PHONE.name,
          sku: PHONE.sku,
          unitCode: 'pcs',
          allowsFraction: false,
          quantityMilli: 2_000,
          unitCostMinor: 10_000_00,
          totalMinor: 20_000_00,
          receivedMilli: 0,
          outstandingMilli: 2_000
        }
      ],
      receipts: []
    } as PurchaseOrderDetail
    fakeBackend.on('suppliers:list', () => ({ items: [supplier], total: 1 }))
    fakeBackend.on('purchases:list-orders', () => ({
      items: [
        {
          purchaseOrderId: 5,
          orderNumber: 'PO000005',
          status: 'confirmed',
          supplierId: 1,
          supplierName: 'Anand Wholesale',
          createdAt: order.createdAt,
          lineCount: 1,
          totalMinor: order.totalMinor
        }
      ],
      total: 1
    }))
    fakeBackend.on('purchases:list-receipts', () => ({ items: [], total: 0 }))
    fakeBackend.on('purchases:get-order', () => order)
    fakeBackend.on('products:search', () => [PHONE])
    fakeBackend.on(
      'purchases:save-receipt',
      () =>
        ({
          goodsReceiptId: 9,
          receiptNumber: 'GRN000009',
          status: 'posted',
          lines: []
        }) as unknown as GoodsReceiptDetail
    )
    fakeBackend.on('purchases:get-receipt', () => ({ receiptNumber: 'GRN000009' }) as never)

    renderApp('/')
    await goTo(user, 'Purchases')
    // The whole table row takes focus; Enter opens it.
    await pressEnterOn(user, (await screen.findByText('PO000005')).closest('tr')!)
    const detail = await screen.findByRole('dialog', { name: 'Order PO000005' })
    await pressEnterOn(user, await within(detail).findByRole('button', { name: 'Receive goods' }))
    const dialog = await screen.findByRole('dialog', { name: 'Receive goods for PO000005' })

    const box = await within(dialog).findByLabelText(/Phone X: 2 serial numbers/)
    await tabTo(user, box)
    await user.keyboard('490154203237518,490154203237526{Enter}SN-2')
    expect(within(dialog).getByText('2 of 2 entered ✓')).toBeTruthy()
    await pressEnterOn(user, within(dialog).getByRole('button', { name: 'Post and add to stock' }))
    const confirm = await screen.findByRole('dialog', { name: 'Add these goods to stock?' })
    await pressEnterOn(user, within(confirm).getByRole('button', { name: 'Add to stock' }))

    await waitFor(() => expect(fakeBackend.callsTo('purchases:save-receipt')).toHaveLength(1))
    const sent = fakeBackend.callsTo('purchases:save-receipt')[0] as {
      serials?: { lines: { entries: unknown[] }[] }
    }
    expect(sent.serials?.lines[0]?.entries).toEqual([
      { serialPrimary: '490154203237518', serialSecondary: '490154203237526' },
      { serialPrimary: 'SN-2' }
    ])
  })

  it('sells a device by its serial number: scan, check the bill, F12, complete', async () => {
    const user = userEvent.setup()
    serveModule()
    const match: SaleSerialMatch = {
      serialUnitId: 1,
      variantId: PHONE.variantId,
      name: 'Phone X',
      sku: 'PHONE-X',
      serialPrimary: 'SN-1',
      serialSecondary: null,
      isPlaceholder: false,
      sellable: true,
      problem: null
    }
    fakeBackend.on('products:find-by-barcode', ({ barcode }) =>
      barcode === 'PHONE-X' ? { ...PHONE, scannedQuantityMilli: 1000 } : null
    )
    fakeBackend.on('serials:find-for-sale', ({ text }) => (text === 'SN-1' ? [match] : []))
    fakeBackend.on('sales:checkout', (input: CheckoutInput) => {
      const paid = input.payments.reduce((sum, p) => sum + p.amountMinor, 0)
      return {
        saleId: 101,
        invoiceNumber: 'INV000001',
        checkoutKey: input.checkoutKey,
        completedAt: Date.UTC(2026, 11, 7, 6, 0),
        cashierUserId: 1,
        cashierName: 'Ravi Kumar',
        customerId: null,
        customerName: null,
        priceListName: null,
        pricesIncludeTax: true,
        grossMinor: paid,
        discountMinor: 0,
        taxableMinor: paid,
        taxMinor: 0,
        roundOffMinor: 0,
        grandTotalMinor: paid,
        paidMinor: paid,
        tenderedMinor: paid,
        changeMinor: 0,
        lines: [],
        taxSummary: [],
        payments: [],
        refunds: [],
        voidInfo: null
      } as unknown as SaleDetail
    })

    renderApp('/')
    await goTo(user, 'Billing')
    // The search bar has focus when the screen opens, so a scanner needs no key at all: a serial
    // number typed there and confirmed with Enter puts the device on the bill.
    const find = await screen.findByLabelText('Find items')
    await tabTo(user, find)
    await user.keyboard('SN-1{Enter}')
    const list = await screen.findByRole('list', { name: 'Serial numbers of Phone X' })
    expect(within(list).getByText('SN-1')).toBeTruthy()

    await user.keyboard('{F12}')
    const pay = await screen.findByRole('dialog', { name: 'Take payment' })
    await pressEnterOn(user, within(pay).getByRole('button', { name: 'Complete sale' }))

    await screen.findByRole('dialog', { name: 'Sale completed · INV000001' })
    expect(fakeBackend.callsTo('sales:checkout')).toHaveLength(1)
    expect(fakeBackend.callsTo('sales:checkout')[0]).toMatchObject({
      lines: [{ variantId: 11, quantityMilli: 1000, serialUnitIds: [1] }]
    })
  })

  it('looks up the warranty: type the serial number, see the buyer and the end date', async () => {
    const user = userEvent.setup()
    serveModule()
    const device: SerialLookupDevice = {
      serialUnitId: 1,
      productName: 'Phone X',
      variantName: null,
      sku: 'PHONE-X',
      serialPrimary: 'SN-1',
      serialSecondary: null,
      isPlaceholder: false,
      status: 'SOLD',
      statusAt: Date.UTC(2026, 11, 7, 6, 0),
      sale: {
        saleId: 101,
        invoiceNumber: 'INV000001',
        soldAt: Date.UTC(2026, 11, 7, 6, 0),
        customerName: 'Meena Stores',
        customerPhone: '+91 98765 43210'
      },
      warranty: { state: 'in_warranty', months: 12, endsOn: '2027-12-07', note: null },
      history: [
        {
          serialEventId: 1,
          eventType: 'SOLD',
          occurredAt: Date.UTC(2026, 11, 7, 6, 0),
          byUserName: 'Ravi Kumar',
          approvedByUserName: null,
          document: { type: 'sale', number: 'INV000001' },
          returnCondition: null,
          newSerialPrimary: null,
          newSerialSecondary: null,
          reason: null
        }
      ]
    }
    fakeBackend.on('serials:lookup', () => ({ devices: [device], truncated: false }))

    renderApp('/')
    await goTo(user, 'Serial numbers')
    await tabTo(user, await screen.findByLabelText(/Serial, IMEI, invoice/))
    await user.keyboard('SN-1')
    const card = await screen.findByTestId('device-card')
    expect(within(card).getByText('In warranty')).toBeTruthy()
    expect(card.textContent).toContain('Meena Stores')
    expect(card.textContent).toMatch(/ends 7 Dec 2027/)

    // The history opens with the keyboard too.
    await pressEnterOn(user, within(card).getByRole('button', { name: 'Show history' }))
    expect(await screen.findByRole('list', { name: 'Device history' })).toBeTruthy()
  })

  it('takes the device back: find the invoice, choose its condition, record the return', async () => {
    const user = userEvent.setup()
    serveModule()
    const invoice = {
      saleId: 101,
      invoiceNumber: 'INV000001',
      completedAt: Date.UTC(2026, 11, 7, 6, 0),
      customerId: null,
      customerName: 'Meena Stores',
      pricesIncludeTax: true,
      isVoided: false,
      window: { windowDays: 7, daysSinceSale: 1, expired: false, canOverride: true },
      onAccountOwedMinor: 0,
      lines: [
        {
          saleItemId: 1,
          lineNumber: 1,
          variantId: 11,
          description: 'Phone X',
          sku: 'PHONE-X',
          unitCode: 'pcs',
          allowsFraction: false,
          returnable: true,
          soldMilli: 1000,
          returnedMilli: 0,
          returnableMilli: 1000,
          unitPriceMinor: 10_000_00,
          netMinor: 10_000_00,
          taxes: [],
          serials: [
            {
              serialUnitId: 1,
              serialPrimary: 'SN-1',
              serialSecondary: null,
              returnable: true,
              problem: null
            }
          ]
        }
      ],
      payments: [{ paymentMethodId: 1, methodName: 'Cash', kind: 'cash', amountMinor: 10_000_00 }],
      returns: []
    } as ReturnableSale
    fakeBackend.on('returns:find-sale', () => invoice)
    fakeBackend.on('returns:list', () => ({ items: [], total: 0 }))
    const made = {
      saleReturnId: 7,
      returnNumber: 'CN000001',
      saleId: 101,
      invoiceNumber: 'INV000001',
      returnedAt: Date.UTC(2026, 11, 8, 6, 0),
      processedByName: 'Ravi Kumar',
      reason: null,
      customerName: 'Meena Stores',
      pricesIncludeTax: true,
      lines: [],
      refunds: [],
      refundDueMinor: 0,
      refundedMinor: 0
    } as unknown as ReturnDetail
    fakeBackend.on('returns:create', () => made)
    fakeBackend.on('returns:get', () => made)

    renderApp('/')
    await goTo(user, 'Sales')
    await pressEnterOn(user, await screen.findByRole('button', { name: 'Returns' }))
    const list = await screen.findByRole('dialog', { name: 'Returns' })
    await pressEnterOn(user, within(list).getByRole('button', { name: 'Take a return' }))
    const dialog = await screen.findByRole('dialog', { name: 'Take a return' })

    await tabTo(user, within(dialog).getByLabelText('Invoice number'))
    await user.keyboard('INV000001')
    await pressEnterOn(user, within(dialog).getByRole('button', { name: 'Find invoice' }))
    await chooseWithKeyboard(
      user,
      await within(dialog).findByLabelText('What happens to SN-1'),
      'faulty'
    )
    for (const reason of within(dialog).queryAllByRole('combobox', {
      name: /^Why .* is coming back$/
    })) {
      await chooseWithKeyboard(user, reason, 'damaged')
    }
    await pressEnterOn(
      user,
      within(dialog).getByRole('button', { name: 'Record return and refund' })
    )

    await waitFor(() => expect(fakeBackend.callsTo('returns:create')).toHaveLength(1))
    const sent = fakeBackend.callsTo('returns:create')[0] as ReturnInput
    expect(sent.lines).toEqual([
      expect.objectContaining({
        saleItemId: 1,
        quantityMilli: 1000,
        disposition: 'quarantine',
        serials: [{ serialUnitId: 1, condition: 'faulty' }]
      })
    ])
  })
})
