import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { AppError } from '@shared/ipc/errors'
import type {
  GoodsReceiptDetail,
  ItemLookup,
  PurchaseOrderDetail,
  SupplierListItem
} from '@shared/ipc/contract'
import { fakeBackend, STORE } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const SUPPLIER: SupplierListItem = {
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
  onHandMilli: 0
}

const ORDER: PurchaseOrderDetail = {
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
}

const POSTED: GoodsReceiptDetail = {
  goodsReceiptId: 9,
  receiptNumber: 'GRN000009',
  status: 'posted',
  supplierId: 1,
  supplierName: 'Anand Wholesale',
  purchaseOrderId: 5,
  orderNumber: 'PO000005',
  supplierInvoiceNumber: null,
  supplierInvoiceDate: null,
  createdByName: 'Ravi Kumar',
  createdAt: Date.UTC(2026, 9, 19, 5, 0),
  postedAt: Date.UTC(2026, 9, 19, 5, 0),
  postedByName: 'Ravi Kumar',
  paymentDueDate: null,
  goodsMinor: 20_000_00,
  gstMinor: 0,
  roundOffMinor: 0,
  totalMinor: 20_000_00,
  gstMissingLines: 0,
  gstNotIncluded: false,
  lines: []
}

function serve(electronics: boolean, tracked: number[]): void {
  if (electronics) {
    fakeBackend.on('store:get-profile', () => ({
      ...STORE,
      enabledModules: ['grocery', 'electronics']
    }))
  }
  fakeBackend.on('suppliers:list', () => ({ items: [SUPPLIER], total: 1 }))
  fakeBackend.on('purchases:list-orders', () => ({
    items: [
      {
        purchaseOrderId: 5,
        orderNumber: 'PO000005',
        status: 'confirmed',
        supplierId: 1,
        supplierName: 'Anand Wholesale',
        createdAt: ORDER.createdAt,
        lineCount: 1,
        totalMinor: ORDER.totalMinor
      }
    ],
    total: 1
  }))
  fakeBackend.on('purchases:list-receipts', () => ({ items: [], total: 0 }))
  fakeBackend.on('purchases:get-order', () => ORDER)
  fakeBackend.on('products:search', () => [PHONE])
  fakeBackend.on('serials:tracked-variants', () => tracked)
}

async function openReceiveDialog(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(await screen.findByText('PO000005'))
  const detail = await screen.findByRole('dialog', { name: 'Order PO000005' })
  await user.click(await within(detail).findByRole('button', { name: 'Receive goods' }))
  return screen.findByRole('dialog', { name: 'Receive goods for PO000005' })
}

async function post(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement): Promise<void> {
  await user.click(within(dialog).getByRole('button', { name: 'Post and add to stock' }))
  const confirm = await screen.findByRole('dialog', { name: 'Add these goods to stock?' })
  await user.click(within(confirm).getByRole('button', { name: 'Add to stock' }))
}

describe('serial numbers on a goods receipt (M25-04)', () => {
  it('shows no serial boxes while the Electronics module is off', async () => {
    const user = userEvent.setup()
    serve(false, [11])
    fakeBackend.on('purchases:save-receipt', () => POSTED)
    fakeBackend.on('purchases:get-receipt', () => POSTED)
    renderApp('/purchases')
    const dialog = await openReceiveDialog(user)
    expect(within(dialog).queryByText('Serial numbers')).toBeNull()
    expect(fakeBackend.callsTo('serials:tracked-variants')).toEqual([])
    await post(user, dialog)
    await waitFor(() => expect(fakeBackend.callsTo('purchases:save-receipt')).toHaveLength(1))
    expect(fakeBackend.callsTo('purchases:save-receipt')[0]).not.toHaveProperty('serials')
  })

  it('sends the typed serial numbers with the receipt, matched to its line', async () => {
    const user = userEvent.setup()
    serve(true, [11])
    fakeBackend.on('purchases:save-receipt', () => POSTED)
    fakeBackend.on('purchases:get-receipt', () => POSTED)
    renderApp('/purchases')
    const dialog = await openReceiveDialog(user)

    const box = await within(dialog).findByLabelText(/Phone X: 2 serial numbers/)
    expect(within(dialog).getByText('0 of 2 entered')).toBeTruthy()
    await user.type(box, '490154203237518,490154203237526{Enter}SN-2')
    expect(within(dialog).getByText('2 of 2 entered ✓')).toBeTruthy()
    await post(user, dialog)

    await waitFor(() => expect(fakeBackend.callsTo('purchases:save-receipt')).toHaveLength(1))
    const sent = fakeBackend.callsTo('purchases:save-receipt')[0] as {
      post: boolean
      serials?: { lines: { lineNumber: number; entries: unknown[] }[] }
    }
    expect(sent.post).toBe(true)
    expect(sent.serials?.lines).toHaveLength(1)
    expect(sent.serials?.lines[0]?.lineNumber).toBe(1)
    expect(sent.serials?.lines[0]?.entries).toEqual([
      { serialPrimary: '490154203237518', serialSecondary: '490154203237526' },
      { serialPrimary: 'SN-2' }
    ])
  })

  it('does not post when the count is wrong, and says what is missing', async () => {
    const user = userEvent.setup()
    serve(true, [11])
    fakeBackend.on('purchases:save-receipt', () => POSTED)
    renderApp('/purchases')
    const dialog = await openReceiveDialog(user)
    await user.type(await within(dialog).findByLabelText(/Phone X: 2 serial numbers/), 'SN-1')
    await post(user, dialog)

    expect(
      await within(dialog).findByText(/2 devices need 2 serial numbers, but 1 was entered/)
    ).toBeTruthy()
    expect(fakeBackend.callsTo('purchases:save-receipt')).toHaveLength(0)
  })

  it('shows the main process error under the line it belongs to', async () => {
    const user = userEvent.setup()
    serve(true, [11])
    fakeBackend.on('purchases:save-receipt', () => {
      throw new AppError('VALIDATION_FAILED', 'Check the serial numbers.', [
        { path: 'serials.lines.1.entries.0.serialPrimary', message: 'SN-1 is already in stock' }
      ])
    })
    renderApp('/purchases')
    const dialog = await openReceiveDialog(user)
    await user.type(
      await within(dialog).findByLabelText(/Phone X: 2 serial numbers/),
      'SN-1{Enter}SN-2'
    )
    await post(user, dialog)
    expect(await within(dialog).findByText('SN-1 is already in stock')).toBeTruthy()
  })
})
