import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { describe, expect, it } from 'vitest'
import type {
  ItemLookup,
  SalesDocumentDetail,
  SalesDocumentPage,
  SalesDocumentSummary
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { fakeBackend, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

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

const ROW: SalesDocumentSummary = {
  salesDocumentId: 1,
  kind: 'estimate',
  documentNumber: 'EST000001',
  status: 'open',
  customerId: 5,
  customerName: 'Anand Stores',
  issuedAt: Date.UTC(2026, 11, 10, 6, 0),
  dueOn: '2020-01-01',
  grandTotalMinor: 11_800,
  createdByName: 'Ravi Kumar'
}

const DETAIL: SalesDocumentDetail = {
  ...ROW,
  dueOn: null,
  notes: null,
  pricesIncludeTax: true,
  placeOfSupplyCode: null,
  shippingAddress: null,
  grossMinor: 10_000,
  discountMinor: 0,
  taxableMinor: 10_000,
  taxMinor: 1_800,
  roundOffMinor: 0,
  lines: [
    {
      documentItemId: 101,
      lineNumber: 1,
      variantId: 11,
      description: 'Neem Soap',
      sku: 'SOAP-1',
      hsnCode: null,
      unitCode: 'pcs',
      quantityMilli: 2_000,
      unitPriceMinor: 5_000,
      discountMinor: 0,
      taxableMinor: 10_000,
      totalMinor: 11_800,
      invoicedMilli: 0,
      taxes: []
    }
  ],
  taxSummary: [],
  cancelledAt: null,
  cancelReason: null
}

function serve(rows: SalesDocumentSummary[] = [ROW]): void {
  const page: SalesDocumentPage = { items: rows, total: rows.length }
  fakeBackend.on('documents:list', () => page)
  fakeBackend.on('documents:get', () => DETAIL)
  fakeBackend.on('products:search', () => [SOAP])
}

describe('Quotations (M31-02)', () => {
  it('lists quotations with their number, customer, total and status, and marks one that has expired', async () => {
    serve()
    renderApp('/quotations')
    const table = await screen.findByRole('table', { name: 'Quotations' })
    expect(await within(table).findByText('EST000001')).toBeTruthy()
    expect(within(table).getByText('Anand Stores')).toBeTruthy()
    expect(within(table).getByText('Open')).toBeTruthy()
    expect(within(table).getByText('Expired')).toBeTruthy()
  })

  it('says so when there are none', async () => {
    serve([])
    renderApp('/quotations')
    expect(await screen.findByText('No quotations')).toBeTruthy()
  })

  it('makes a quotation: adds an item, shows the total and sends the lines to be saved', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('documents:create', () => DETAIL)
    renderApp('/quotations')
    await user.click(await screen.findByRole('button', { name: 'New quotation' }))
    const dialog = await screen.findByRole('dialog', { name: 'New quotation' })

    await user.type(within(dialog).getByLabelText('Find items'), 'soap')
    await user.click(await within(dialog).findByRole('button', { name: 'Add Neem Soap to bill' }))
    const quantity = await within(dialog).findByLabelText('Quantity of Neem Soap')
    await user.clear(quantity)
    await user.type(quantity, '2')
    await waitFor(() => expect(within(dialog).getByText(/^Total/)).toBeTruthy())

    await user.click(within(dialog).getByRole('button', { name: 'Save quotation' }))
    await waitFor(() => expect(fakeBackend.callsTo('documents:create')).toHaveLength(1))
    expect(fakeBackend.callsTo('documents:create')[0]).toMatchObject({
      kind: 'estimate',
      customerId: null,
      lines: [{ variantId: 11, quantityMilli: 2_000, unitPriceMinor: 5_000 }]
    })
  })

  it('will not save with no items', async () => {
    const user = userEvent.setup()
    serve()
    renderApp('/quotations')
    await user.click(await screen.findByRole('button', { name: 'New quotation' }))
    const dialog = await screen.findByRole('dialog', { name: 'New quotation' })
    await user.click(within(dialog).getByRole('button', { name: 'Save quotation' }))
    expect(await within(dialog).findByText('Add at least one item.')).toBeTruthy()
    expect(fakeBackend.callsTo('documents:create')).toHaveLength(0)
  })

  it('opens a quotation to change it, with its items, and saves the change', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('documents:update', () => DETAIL)
    renderApp('/quotations')
    await user.click(await screen.findByRole('button', { name: 'Actions for EST000001' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Open' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change quotation EST000001' })
    const quantity = await within(dialog).findByLabelText('Quantity of Neem Soap')
    expect((quantity as HTMLInputElement).value).toBe('2')
    await user.click(within(dialog).getByRole('button', { name: 'Save quotation' }))
    await waitFor(() => expect(fakeBackend.callsTo('documents:update')).toHaveLength(1))
    expect(fakeBackend.callsTo('documents:update')[0]).toMatchObject({ salesDocumentId: 1 })
  })

  it('cancels a quotation with a reason', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('documents:cancel', () => ({ ...DETAIL, status: 'cancelled' }))
    renderApp('/quotations')
    await user.click(await screen.findByRole('button', { name: 'Actions for EST000001' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Cancel quotation' }))
    const dialog = await screen.findByRole('dialog', { name: 'Cancel quotation EST000001?' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel quotation' }))
    expect(await within(dialog).findByText('Say why it is cancelled.')).toBeTruthy()
    await user.type(within(dialog).getByLabelText(/Reason/), 'Went elsewhere')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel quotation' }))
    await waitFor(() => expect(fakeBackend.callsTo('documents:cancel')).toHaveLength(1))
    expect(fakeBackend.callsTo('documents:cancel')[0]).toEqual({
      salesDocumentId: 1,
      reason: 'Went elsewhere'
    })
  })

  it('shows what the main program refused', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('documents:create', () => {
      throw new AppError('VALIDATION_FAILED', 'Choose an active customer', [
        { path: 'customerId', message: 'Choose an active customer' }
      ])
    })
    renderApp('/quotations')
    await user.click(await screen.findByRole('button', { name: 'New quotation' }))
    const dialog = await screen.findByRole('dialog', { name: 'New quotation' })
    await user.type(within(dialog).getByLabelText('Find items'), 'soap')
    await user.click(await within(dialog).findByRole('button', { name: 'Add Neem Soap to bill' }))
    await user.click(within(dialog).getByRole('button', { name: 'Save quotation' }))
    expect(await within(dialog).findByText('Choose an active customer')).toBeTruthy()
  })

  it('is closed to a role without the permission', async () => {
    serve()
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('inventory_operator') }
    renderApp('/quotations')
    await waitFor(() => expect(screen.queryByRole('table', { name: 'Quotations' })).toBeNull())
    expect(screen.queryByRole('button', { name: 'New quotation' })).toBeNull()
    expect(fakeBackend.callsTo('documents:list')).toHaveLength(0)
  })

  it('has no axe violations in the list and the editor', async () => {
    const user = userEvent.setup()
    serve()
    renderApp('/quotations')
    await screen.findByRole('table', { name: 'Quotations' })
    const rules = { rules: { 'color-contrast': { enabled: false } } }
    expect((await axe.run(document.body, rules)).violations).toEqual([])
    await user.click(screen.getByRole('button', { name: 'New quotation' }))
    await screen.findByRole('dialog', { name: 'New quotation' })
    expect((await axe.run(document.body, rules)).violations).toEqual([])
    fireEvent.keyDown(document.body, { key: 'Escape' })
  })
})

describe('Sale orders and delivery challans', () => {
  it('lists sale orders with their due date and marks an overdue one', async () => {
    fakeBackend.on('documents:list', (filter) => ({
      items: [{ ...ROW, kind: filter.kind, documentNumber: 'SO000001', dueOn: '2020-01-01' }],
      total: 1
    }))
    renderApp('/orders')
    const table = await screen.findByRole('table', { name: 'Sale orders' })
    expect(await within(table).findByText('SO000001')).toBeTruthy()
    expect(within(table).getByText('Due on')).toBeTruthy()
    expect(within(table).getByText('Overdue')).toBeTruthy()
    expect(fakeBackend.callsTo('documents:list')[0]).toMatchObject({ kind: 'sale_order' })
  })

  it('lists delivery challans without a date column', async () => {
    fakeBackend.on('documents:list', (filter) => ({
      items: [{ ...ROW, kind: filter.kind, documentNumber: 'DC000001', dueOn: null }],
      total: 1
    }))
    renderApp('/challans')
    const table = await screen.findByRole('table', { name: 'Delivery challans' })
    expect(await within(table).findByText('DC000001')).toBeTruthy()
    expect(within(table).queryByText('Due on')).toBeNull()
  })

  it('needs a customer for a sale order, and says so', async () => {
    const user = userEvent.setup()
    serve()
    renderApp('/orders')
    await user.click(await screen.findByRole('button', { name: 'New sale order' }))
    const dialog = await screen.findByRole('dialog', { name: 'New sale order' })
    await user.type(within(dialog).getByLabelText('Find items'), 'soap')
    await user.click(await within(dialog).findByRole('button', { name: 'Add Neem Soap to bill' }))
    await user.click(within(dialog).getByRole('button', { name: 'Save sale order' }))
    expect(await within(dialog).findByText('Choose the customer for this sale order.')).toBeTruthy()
    expect(fakeBackend.callsTo('documents:create')).toHaveLength(0)
  })

  it('makes an invoice: the bill opens with the document’s lines left to invoice', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('documents:get', () => ({
      ...DETAIL,
      documentNumber: 'SO000001',
      kind: 'sale_order',
      lines: [{ ...DETAIL.lines[0]!, invoicedMilli: 500 }]
    }))
    fakeBackend.on('documents:list', (filter) => ({
      items: [{ ...ROW, kind: filter.kind, documentNumber: 'SO000001', dueOn: null }],
      total: 1
    }))
    fakeBackend.on('sales:checkout', (input) => {
      throw new AppError('CONFLICT', `seen ${JSON.stringify(input.lines)}`)
    })
    renderApp('/orders')
    await user.click(await screen.findByRole('button', { name: 'Actions for SO000001' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Make invoice' }))
    await screen.findByRole('heading', { level: 1, name: 'Billing' })
    const quantity = await screen.findByLabelText('Quantity of Neem Soap')
    // Two were ordered and half a unit is already on an invoice.
    expect((quantity as HTMLInputElement).value).toBe('1.5')
    expect(screen.getByText('Anand Stores')).toBeTruthy()
  })
})
