import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type {
  GoodsReceiptDetail,
  ItemLookup,
  PurchaseOrderDetail,
  SupplierListItem,
  SupplierReturnableLine
} from '@shared/ipc/contract'
import { DEFAULT_CURRENCY } from '@shared/money'
import { CurrencyContext } from '../components/ui'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'
import { LineEditor, newDraftLine } from './LineEditor'

const SUPPLIER: SupplierListItem = {
  supplierId: 1,
  name: 'Anand Wholesale',
  contactPerson: 'Anand',
  phone: null,
  email: null,
  address: null,
  taxRegistrationNumber: null,
  paymentTermsDays: 15,
  active: true,
  documentCount: 1,
  balanceMinor: 0,
  overdueMinor: 0
}

const BISCUITS_BOX: ItemLookup = {
  variantId: 20,
  productId: 2,
  name: 'Biscuits Box',
  sku: 'BISC-BOX',
  unitCode: 'box',
  allowsFraction: false,
  sellingPriceMinor: 11_000,
  mrpMinor: 12_000,
  taxClassId: 2,
  tracksInventory: true,
  onHandMilli: 3000,
  reorderLevelMilli: null,
  packStock: {
    stockVariantId: 19,
    stockName: 'Piece',
    stockUnitCode: 'pcs',
    factorMilli: 12_000,
    stockOnHandMilli: 45_000,
    stockReorderLevelMilli: 10_000
  }
}

const SOAP: ItemLookup = {
  variantId: 11,
  productId: 1,
  name: 'Neem Soap',
  sku: 'SOAP-100',
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: 4500,
  mrpMinor: 5000,
  taxClassId: 2,
  tracksInventory: true,
  onHandMilli: 8000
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
  totalMinor: 60_800,
  lines: [
    {
      lineNumber: 1,
      variantId: BISCUITS_BOX.variantId,
      name: BISCUITS_BOX.name,
      sku: BISCUITS_BOX.sku,
      unitCode: 'box',
      allowsFraction: false,
      quantityMilli: 5000,
      unitCostMinor: 9600,
      totalMinor: 48_000,
      receivedMilli: 2000,
      outstandingMilli: 3000,
      pack: { factorMilli: 12_000, stockUnitCode: 'pcs' }
    },
    {
      lineNumber: 2,
      variantId: SOAP.variantId,
      name: SOAP.name,
      sku: SOAP.sku,
      unitCode: 'pcs',
      allowsFraction: false,
      quantityMilli: 4000,
      unitCostMinor: 3200,
      totalMinor: 12_800,
      receivedMilli: 1000,
      outstandingMilli: 3000
    }
  ],
  receipts: []
}

const POSTED_RECEIPT: GoodsReceiptDetail = {
  goodsReceiptId: 9,
  receiptNumber: 'GRN000009',
  status: 'posted',
  supplierId: 1,
  supplierName: 'Anand Wholesale',
  purchaseOrderId: null,
  orderNumber: null,
  supplierInvoiceNumber: 'AW-1042',
  supplierInvoiceDate: null,
  createdByName: 'Ravi Kumar',
  createdAt: Date.UTC(2026, 9, 19, 5, 0),
  postedAt: Date.UTC(2026, 9, 19, 5, 0),
  postedByName: 'Ravi Kumar',
  paymentDueDate: '2026-11-03',
  goodsMinor: 60_800,
  gstMinor: 0,
  roundOffMinor: 0,
  totalMinor: 60_800,
  gstMissingLines: 0,
  gstNotIncluded: false,
  lines: [
    {
      lineNumber: 1,
      variantId: BISCUITS_BOX.variantId,
      name: BISCUITS_BOX.name,
      sku: BISCUITS_BOX.sku,
      unitCode: 'box',
      allowsFraction: false,
      quantityMilli: 5000,
      unitCostMinor: 9600,
      totalMinor: 48_000,
      gstRateBp: null,
      pack: { factorMilli: 12_000, stockUnitCode: 'pcs' }
    },
    {
      lineNumber: 2,
      variantId: SOAP.variantId,
      name: SOAP.name,
      sku: SOAP.sku,
      unitCode: 'pcs',
      allowsFraction: false,
      quantityMilli: 4000,
      unitCostMinor: 3200,
      totalMinor: 12_800,
      gstRateBp: null
    }
  ]
}

describe('Purchasing with linked packs (Task 3.7)', () => {
  it('shows "= 60 pcs" while typing 5 for a picked linked box and nothing for invalid text', async () => {
    const user = userEvent.setup()
    fakeBackend.on('suppliers:list', () => ({ items: [SUPPLIER], total: 1 }))
    fakeBackend.on('purchases:list-orders', () => ({ items: [], total: 0 }))
    fakeBackend.on('purchases:list-receipts', () => ({ items: [], total: 0 }))
    fakeBackend.on('products:search', ({ query }) =>
      query.toLowerCase().includes('bisc') ? [BISCUITS_BOX] : [SOAP]
    )

    renderApp('/purchases')
    await screen.findByText('No purchase orders yet')

    await user.click(screen.getByRole('button', { name: 'New purchase order' }))
    const dialog = await screen.findByRole('dialog', { name: 'New purchase order' })

    const search = await within(dialog).findByLabelText(/Add an item/)
    await user.type(search, 'bisc')
    await user.click(await within(dialog).findByRole('button', { name: /Biscuits Box/ }))

    await user.type(search, 'soap')
    await user.click(await within(dialog).findByRole('button', { name: /Neem Soap/ }))

    expect(within(dialog).queryByText(/^= /)).toBeNull()

    const boxQty = within(dialog).getByLabelText('Quantity (box)')
    await user.type(boxQty, '5')
    expect(within(dialog).getByText('= 60 pcs')).toBeTruthy()

    await user.clear(boxQty)
    await user.type(boxQty, '0')
    expect(within(dialog).queryByText(/^= /)).toBeNull()

    await user.type(within(dialog).getByLabelText('Quantity (pcs)'), '4')
    expect(within(dialog).queryByText(/^= /)).toBeNull()

    // Non-numeric invalid text on a DraftLine shows nothing.
    const invalidDraft = { ...newDraftLine(BISCUITS_BOX, 2), quantityText: 'abc' }
    const { container } = render(
      <CurrencyContext.Provider value={DEFAULT_CURRENCY}>
        <LineEditor lines={[invalidDraft]} onChange={() => {}} />
      </CurrencyContext.Provider>
    )
    expect(within(container).queryByText(/^= /)).toBeNull()
  })

  it('shows piece equivalents on order view, receiving against an order, and posted receipt view', async () => {
    const user = userEvent.setup()
    fakeBackend.on('suppliers:list', () => ({ items: [SUPPLIER], total: 1 }))
    fakeBackend.on('purchases:list-orders', () => ({
      items: [
        {
          purchaseOrderId: ORDER.purchaseOrderId,
          orderNumber: ORDER.orderNumber,
          status: ORDER.status,
          supplierId: ORDER.supplierId,
          supplierName: ORDER.supplierName,
          createdAt: ORDER.createdAt,
          lineCount: ORDER.lines.length,
          totalMinor: ORDER.totalMinor
        }
      ],
      total: 1
    }))
    fakeBackend.on('purchases:get-order', () => ORDER)
    fakeBackend.on('purchases:list-receipts', () => ({
      items: [
        {
          goodsReceiptId: POSTED_RECEIPT.goodsReceiptId,
          receiptNumber: POSTED_RECEIPT.receiptNumber,
          status: 'posted',
          supplierId: 1,
          supplierName: 'Anand Wholesale',
          orderNumber: null,
          supplierInvoiceNumber: POSTED_RECEIPT.supplierInvoiceNumber,
          occurredAt: POSTED_RECEIPT.postedAt!,
          lineCount: POSTED_RECEIPT.lines.length,
          totalMinor: POSTED_RECEIPT.totalMinor,
          paymentStatus: 'unpaid',
          paymentDueDate: POSTED_RECEIPT.paymentDueDate
        }
      ],
      total: 1
    }))
    fakeBackend.on('purchases:get-receipt', () => POSTED_RECEIPT)

    renderApp('/purchases')
    await user.click(await screen.findByText('PO000005'))
    const orderDialog = await screen.findByRole('dialog', { name: 'Order PO000005' })
    const orderTable = await within(orderDialog).findByRole('table', {
      name: 'Items on order PO000005'
    })
    const orderRows = within(orderTable).getAllByRole('row').slice(1)
    expect(orderRows[0]?.textContent).toContain('5 box= 60 pcs')
    expect(orderRows[0]?.textContent).toContain('2 box= 24 pcs')
    expect(orderRows[0]?.textContent).toContain('3 box= 36 pcs')
    expect(orderRows[1]?.textContent).toContain('4 pcs')
    expect(orderRows[1]?.textContent).not.toContain('=')

    // Receiving against the order carries pack info onto the receipt editor.
    await user.click(within(orderDialog).getByRole('button', { name: 'Receive goods' }))
    const receiveDialog = await screen.findByRole('dialog', {
      name: 'Receive goods for PO000005'
    })
    expect(within(receiveDialog).getByText('= 36 pcs')).toBeTruthy()
    await user.click(within(receiveDialog).getByRole('button', { name: 'Cancel' }))

    // Posted receipt view shows piece equivalents only for the linked pack.
    await user.click(screen.getByRole('tab', { name: 'Goods received' }))
    await user.click(await screen.findByText('GRN000009'))
    const receiptDialog = await screen.findByRole('dialog', { name: 'Receipt GRN000009' })
    const receiptTable = await within(receiptDialog).findByRole('table', {
      name: 'Items on receipt GRN000009'
    })
    const receiptRows = within(receiptTable).getAllByRole('row').slice(1)
    expect(receiptRows[0]?.textContent).toContain('5 box= 60 pcs')
    expect(receiptRows[1]?.textContent).toContain('4 pcs')
    expect(receiptRows[1]?.textContent).not.toContain('=')
  })

  it('shows pack unit codes and "= 12 pcs" on the supplier return form only for linked packs', async () => {
    const user = userEvent.setup()
    const BOX_LINE: SupplierReturnableLine = {
      goodsReceiptItemId: 30,
      goodsReceiptId: 9,
      receiptNumber: 'GRN000009',
      supplierInvoiceNumber: 'AW-1042',
      variantId: BISCUITS_BOX.variantId,
      name: BISCUITS_BOX.name,
      sku: BISCUITS_BOX.sku,
      unitCode: 'box',
      allowsFraction: false,
      unitCostMinor: 9600,
      gstRateBp: null,
      receivedMilli: 5000,
      returnedMilli: 1000,
      creditedGoodsMinor: 0,
      creditedGstMinor: 0,
      billTotalMinor: 80_000,
      billCreditedMinor: 0,
      billIncludesGst: true,
      onHandMilli: 4000,
      returnableMilli: 4000,
      pack: { factorMilli: 12_000, stockUnitCode: 'pcs' },
      devices: null
    }
    const SOAP_LINE: SupplierReturnableLine = {
      goodsReceiptItemId: 31,
      goodsReceiptId: 9,
      receiptNumber: 'GRN000009',
      supplierInvoiceNumber: 'AW-1042',
      variantId: SOAP.variantId,
      name: SOAP.name,
      sku: SOAP.sku,
      unitCode: 'pcs',
      allowsFraction: false,
      unitCostMinor: 3200,
      gstRateBp: null,
      receivedMilli: 10_000,
      returnedMilli: 0,
      creditedGoodsMinor: 0,
      creditedGstMinor: 0,
      billTotalMinor: 80_000,
      billCreditedMinor: 0,
      billIncludesGst: true,
      onHandMilli: 8000,
      returnableMilli: 8000,
      devices: null
    }

    fakeBackend.on('suppliers:list', () => ({ items: [SUPPLIER], total: 1 }))
    fakeBackend.on('suppliers:list-credit-notes', () => ({ items: [], total: 0 }))
    fakeBackend.on('suppliers:list-returnable', () => [BOX_LINE, SOAP_LINE])

    renderApp('/suppliers')
    await user.click(
      await screen.findByRole('button', { name: 'Returns and credit notes for Anand Wholesale' })
    )
    const returnsDialog = await screen.findByRole('dialog', {
      name: 'Returns and credit notes: Anand Wholesale'
    })
    await user.click(within(returnsDialog).getByRole('button', { name: 'Send goods back' }))
    const form = await screen.findByRole('dialog', {
      name: 'Send goods back to Anand Wholesale'
    })

    expect(
      await within(form).findByText(/Received 5 box · Already sent back 1 box · In stock 4 box/)
    ).toBeTruthy()
    expect(within(form).getByText(/Received 10 · In stock 8/)).toBeTruthy()

    const boxQty = within(form).getByLabelText(
      'Quantity of Biscuits Box to send back from GRN000009'
    )
    await user.type(boxQty, '1')
    expect(within(form).getByText('= 12 pcs')).toBeTruthy()

    await user.clear(boxQty)
    await user.type(boxQty, '9')
    expect(within(form).queryByText(/^= /)).toBeNull()

    await user.clear(boxQty)
    await user.type(
      within(form).getByLabelText('Quantity of Neem Soap to send back from GRN000009'),
      '2'
    )
    expect(within(form).queryByText(/^= /)).toBeNull()
  })
})
