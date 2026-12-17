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
import { buildDocumentA4 } from '@shared/documentA4'
import type { StoreProfile } from '@shared/ipc/contract'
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
  advanceMinor: 0,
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
  advances: [],
  invoices: [],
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

const PRINT_STORE: StoreProfile = {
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
  receiptFooter: null,
  invoicePrefix: 'INV',
  currency: { currencyCode: 'INR', name: 'Indian Rupee', symbol: '₹', minorUnits: 2 },
  businessTypeName: 'Electronics',
  enabledModules: ['electronics'],
  setUpAt: 0,
  updatedAt: 0
}

describe('Printing a quotation on A4', () => {
  const a4 = (enabled: boolean) =>
    fakeBackend.on('printers:get-invoice-config', () => ({
      enabled,
      printerName: enabled ? 'HP LaserJet' : null,
      paperSize: 'A4' as const,
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none' as const,
      copies: 1
    }))

  it('offers Print or save as PDF only when A4 is on', async () => {
    const user = userEvent.setup()
    serve()
    a4(false)
    renderApp('/quotations')
    await user.click(await screen.findByRole('button', { name: 'Actions for EST000001' }))
    expect(await screen.findByRole('menuitem', { name: 'Open' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Print or save as PDF' })).toBeNull()
  })

  it('shows the page, then prints it and saves it as a PDF', async () => {
    const user = userEvent.setup()
    serve()
    a4(true)
    fakeBackend.on('documents:preview-a4', () => ({
      salesDocumentId: 1,
      documentNumber: 'EST000001',
      document: buildDocumentA4(PRINT_STORE, DETAIL, null),
      html: '<html></html>'
    }))
    fakeBackend.on('documents:print-a4', (input) => ({
      printed: true,
      printerName: input.pdf ? 'Save as PDF' : 'HP LaserJet',
      paperSize: 'A4' as const
    }))
    renderApp('/quotations')
    await user.click(await screen.findByRole('button', { name: 'Actions for EST000001' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Print or save as PDF' }))
    const dialog = await screen.findByRole('dialog', { name: 'Print EST000001' })
    const page = await within(dialog).findByRole('group', { name: 'A4 page preview' })
    expect(within(page).getByText('QUOTATION')).toBeTruthy()
    expect(within(page).getByText(/Quotation no\./)).toBeTruthy()
    expect(
      (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations
    ).toEqual([])

    await user.click(within(dialog).getByRole('button', { name: 'Save as PDF' }))
    await waitFor(() => expect(fakeBackend.callsTo('documents:print-a4')).toHaveLength(1))
    expect(fakeBackend.callsTo('documents:print-a4')[0]).toEqual({ salesDocumentId: 1, pdf: true })
  })

  it('shows what went wrong when the printer refuses', async () => {
    const user = userEvent.setup()
    serve()
    a4(true)
    fakeBackend.on('documents:preview-a4', () => ({
      salesDocumentId: 1,
      documentNumber: 'EST000001',
      document: buildDocumentA4(PRINT_STORE, DETAIL, null),
      html: '<html></html>'
    }))
    fakeBackend.on('documents:print-a4', () => {
      throw new AppError('CONFLICT', 'The printer is not ready')
    })
    renderApp('/quotations')
    await user.click(await screen.findByRole('button', { name: 'Actions for EST000001' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Print or save as PDF' }))
    const dialog = await screen.findByRole('dialog', { name: 'Print EST000001' })
    await within(dialog).findByRole('group', { name: 'A4 page preview' })
    await user.click(within(dialog).getByRole('button', { name: 'Print' }))
    expect(await within(dialog).findByText('The printer is not ready')).toBeTruthy()
  })
})

describe('An advance on a sale order', () => {
  const orderRow: SalesDocumentSummary = {
    ...ROW,
    kind: 'sale_order',
    documentNumber: 'SO000001',
    dueOn: null,
    advanceMinor: 25_000
  }

  it('shows the advance held and takes a new one', async () => {
    const user = userEvent.setup()
    fakeBackend.on('documents:list', () => ({ items: [orderRow], total: 1 }))
    fakeBackend.on('documents:record-advance', () => ({
      ...DETAIL,
      kind: 'sale_order',
      advanceMinor: 35_000
    }))
    renderApp('/orders')
    const table = await screen.findByRole('table', { name: 'Sale orders' })
    expect(await within(table).findByText('Advance')).toBeTruthy()
    expect(within(table).getByText(/250/)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Actions for SO000001' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Take an advance' }))
    const dialog = await screen.findByRole('dialog', { name: 'Take an advance for SO000001' })
    await user.click(within(dialog).getByRole('button', { name: 'Take advance' }))
    expect(await within(dialog).findByText('Enter an amount above zero')).toBeTruthy()
    await user.type(within(dialog).getByLabelText(/Amount/), '100')
    await user.click(within(dialog).getByRole('button', { name: 'Take advance' }))
    await waitFor(() => expect(fakeBackend.callsTo('documents:record-advance')).toHaveLength(1))
    expect(fakeBackend.callsTo('documents:record-advance')[0]).toMatchObject({
      salesDocumentId: 1,
      amountMinor: 10_000,
      reference: null
    })
  })

  it('has no advance action on a quotation, and no Advance column', async () => {
    serve()
    renderApp('/quotations')
    const user = userEvent.setup()
    const table = await screen.findByRole('table', { name: 'Quotations' })
    expect(within(table).queryByText('Advance')).toBeNull()
    await user.click(await screen.findByRole('button', { name: 'Actions for EST000001' }))
    await screen.findByRole('menuitem', { name: 'Open' })
    expect(screen.queryByRole('menuitem', { name: 'Take an advance' })).toBeNull()
  })

  it('shows what the main program refused', async () => {
    const user = userEvent.setup()
    fakeBackend.on('documents:list', () => ({ items: [orderRow], total: 1 }))
    fakeBackend.on('documents:record-advance', () => {
      throw new AppError(
        'CONFLICT',
        'This sale order is cancelled, so an advance cannot be taken on it.'
      )
    })
    renderApp('/orders')
    await user.click(await screen.findByRole('button', { name: 'Actions for SO000001' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Take an advance' }))
    const dialog = await screen.findByRole('dialog', { name: 'Take an advance for SO000001' })
    await user.type(within(dialog).getByLabelText(/Amount/), '10')
    await user.click(within(dialog).getByRole('button', { name: 'Take advance' }))
    expect(await within(dialog).findByText(/is cancelled/)).toBeTruthy()
  })

  it('locks the customer while editing an order that has an advance', async () => {
    const user = userEvent.setup()
    serve([orderRow])
    fakeBackend.on('documents:get', () => ({
      ...DETAIL,
      kind: 'sale_order',
      documentNumber: 'SO000001',
      dueOn: null,
      advanceMinor: 25_000,
      advances: [
        {
          customerReceiptId: 1,
          receiptNumber: 'RCP000001',
          amountMinor: 25_000,
          receivedAt: Date.UTC(2026, 11, 10, 6, 0),
          methodName: 'Cash',
          reversed: false
        }
      ]
    }))
    renderApp('/orders')
    await user.click(await screen.findByRole('button', { name: 'Actions for SO000001' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Open' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change sale order SO000001' })
    expect(within(dialog).getByText('Anand Stores')).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: 'Change customer' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Add customer' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: /Remove Anand Stores/ })).toBeNull()
    expect(
      within(dialog).getByText("The customer can't be changed while the order has an advance.")
    ).toBeTruthy()
  })

  it('lets the customer be changed again once the advance is reversed', async () => {
    const user = userEvent.setup()
    serve([{ ...orderRow, advanceMinor: 0 }])
    fakeBackend.on('documents:get', () => ({
      ...DETAIL,
      kind: 'sale_order',
      documentNumber: 'SO000001',
      dueOn: null,
      advanceMinor: 0,
      advances: [
        {
          customerReceiptId: 1,
          receiptNumber: 'RCP000001',
          amountMinor: 25_000,
          receivedAt: Date.UTC(2026, 11, 10, 6, 0),
          methodName: 'Cash',
          reversed: true
        }
      ]
    }))
    renderApp('/orders')
    await user.click(await screen.findByRole('button', { name: 'Actions for SO000001' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Open' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change sale order SO000001' })
    expect(within(dialog).getByRole('button', { name: 'Change customer' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: /Remove Anand Stores/ })).toBeTruthy()
    expect(
      within(dialog).queryByText("The customer can't be changed while the order has an advance.")
    ).toBeNull()
  })
})

describe('One invoice from several documents', () => {
  const order = (id: number, number: string): SalesDocumentSummary => ({
    ...ROW,
    salesDocumentId: id,
    kind: 'sale_order',
    documentNumber: number,
    dueOn: null
  })

  it('lists a customer’s open orders and challans, and opens one bill with the ticked ones', async () => {
    const user = userEvent.setup()
    fakeBackend.on('customers:list', () => ({
      items: [
        {
          customerId: 5,
          name: 'Anand Stores',
          phone: null,
          email: null,
          address: null,
          taxRegistrationNumber: null,
          active: true,
          allowCredit: false,
          creditLimitMinor: null,
          saleCount: 0,
          lastPurchaseAt: null,
          priceListId: null,
          priceListName: null,
          balanceMinor: 0,
          overdueMinor: 0
        }
      ],
      total: 1
    }))
    fakeBackend.on('documents:list', (filter) => {
      const items =
        filter.customerId === 5
          ? filter.kind === 'sale_order'
            ? [order(1, 'SO000001'), order(2, 'SO000002')]
            : [{ ...order(3, 'DC000001'), kind: 'delivery_challan' as const }]
          : [order(9, 'SO000009')]
      return { items, total: items.length }
    })
    fakeBackend.on('documents:get', (input) => ({
      ...DETAIL,
      salesDocumentId: input.salesDocumentId,
      documentNumber: `D${input.salesDocumentId}`,
      kind: 'sale_order'
    }))
    fakeBackend.on('products:search', () => [SOAP])
    renderApp('/orders')
    await user.click(await screen.findByRole('button', { name: 'One invoice from several' }))
    const dialog = await screen.findByRole('dialog', { name: 'One invoice from several documents' })
    const picker = await screen.findByRole('dialog', { name: /customer/i })
    await user.click(await within(picker).findByText('Anand Stores'))

    // Only this customer's documents, orders and challans together, none ticked yet.
    expect(await within(dialog).findByText('SO000001')).toBeTruthy()
    expect(within(dialog).getByText('SO000002')).toBeTruthy()
    expect(within(dialog).getByText('DC000001')).toBeTruthy()
    expect(within(dialog).queryByText('SO000009')).toBeNull()
    const make = within(dialog).getByRole('button', { name: 'Make invoice' })
    expect((make as HTMLButtonElement).disabled).toBe(true)

    await user.click(within(dialog).getByRole('checkbox', { name: /SO000001/ }))
    await user.click(within(dialog).getByRole('checkbox', { name: /DC000001/ }))
    await user.click(make)
    await screen.findByRole('heading', { level: 1, name: 'Billing' })
    await waitFor(() => expect(fakeBackend.callsTo('documents:get')).toHaveLength(2))
    expect(
      (fakeBackend.callsTo('documents:get') as { salesDocumentId: number }[]).map(
        (c) => c.salesDocumentId
      )
    ).toEqual([1, 3])
    expect(await screen.findByLabelText('Quantity of Neem Soap')).toBeTruthy()
  })

  it('is not offered on the quotations list', async () => {
    serve()
    renderApp('/quotations')
    await screen.findByRole('button', { name: 'New quotation' })
    expect(screen.queryByRole('button', { name: 'One invoice from several' })).toBeNull()
  })
})

describe('Links between documents and invoices', () => {
  const ORDER_ROW: SalesDocumentSummary = {
    ...ROW,
    kind: 'sale_order',
    documentNumber: 'SO000001',
    dueOn: null,
    status: 'partial'
  }

  it('opens a document that is partly invoiced as a read-only view with its invoices', async () => {
    const user = userEvent.setup()
    fakeBackend.on('documents:list', () => ({ items: [ORDER_ROW], total: 1 }))
    fakeBackend.on('documents:get', () => ({
      ...DETAIL,
      kind: 'sale_order',
      documentNumber: 'SO000001',
      status: 'partial',
      lines: [{ ...DETAIL.lines[0]!, invoicedMilli: 1_000 }],
      invoices: [
        {
          saleId: 7,
          invoiceNumber: 'INV000007',
          completedAt: Date.UTC(2026, 11, 11, 6, 0),
          voided: false,
          quantityMilli: 1_000
        },
        {
          saleId: 8,
          invoiceNumber: 'INV000008',
          completedAt: Date.UTC(2026, 11, 12, 6, 0),
          voided: true,
          quantityMilli: 500
        }
      ],
      advances: [
        {
          customerReceiptId: 3,
          receiptNumber: 'CR000003',
          amountMinor: 10_000,
          receivedAt: Date.UTC(2026, 11, 10, 6, 0),
          methodName: 'Cash',
          reversed: false
        }
      ]
    }))
    renderApp('/orders')
    await user.click(await screen.findByRole('button', { name: 'Actions for SO000001' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Open' }))
    const dialog = await screen.findByRole('dialog', { name: 'Sale order SO000001' })
    expect(within(dialog).getByText(/put on an invoice, so it can't be changed/)).toBeTruthy()
    const invoices = within(dialog).getByRole('list', { name: 'Invoices' })
    expect(within(invoices).getByText('INV000007')).toBeTruthy()
    expect(within(invoices).getByText('INV000008')).toBeTruthy()
    expect(within(invoices).getByText('Voided')).toBeTruthy()
    expect(within(dialog).getByRole('list', { name: 'Advances' })).toBeTruthy()
    // Nothing to save: it cannot be changed.
    expect(within(dialog).queryByRole('button', { name: /^Save/ })).toBeNull()
    expect(
      (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations
    ).toEqual([])
  })

  it('shows why a cancelled document cannot be changed', async () => {
    const user = userEvent.setup()
    fakeBackend.on('documents:list', () => ({ items: [{ ...ROW, status: 'cancelled' }], total: 1 }))
    fakeBackend.on('documents:get', () => ({
      ...DETAIL,
      status: 'cancelled',
      cancelReason: 'Went elsewhere'
    }))
    renderApp('/quotations')
    await user.click(await screen.findByRole('button', { name: 'Actions for EST000001' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Open' }))
    const dialog = await screen.findByRole('dialog', { name: 'Quotation EST000001' })
    expect(within(dialog).getByText('Went elsewhere')).toBeTruthy()
  })

  it('names the documents an invoice was made from, on the invoice screen', async () => {
    const user = userEvent.setup()
    fakeBackend.on('sales:list', () => ({
      items: [
        {
          saleId: 7,
          invoiceNumber: 'INV000007',
          completedAt: Date.UTC(2026, 11, 11, 6, 0),
          cashierName: 'Ravi Kumar',
          customerName: 'Anand Stores',
          priceListName: null,
          lineCount: 1,
          grandTotalMinor: 11_800,
          paymentSummary: 'Cash',
          isVoided: false
        }
      ],
      total: 1
    }))
    fakeBackend.on('sales:get', () => ({
      saleId: 7,
      invoiceNumber: 'INV000007',
      checkoutKey: 'k',
      completedAt: Date.UTC(2026, 11, 11, 6, 0),
      cashierUserId: 1,
      cashierName: 'Ravi Kumar',
      customerId: 5,
      customerName: 'Anand Stores',
      priceListName: null,
      pricesIncludeTax: true,
      placeOfSupplyCode: null,
      grossMinor: 11_800,
      discountMinor: 0,
      taxableMinor: 10_000,
      taxMinor: 1_800,
      roundOffMinor: 0,
      grandTotalMinor: 11_800,
      paidMinor: 11_800,
      tenderedMinor: 11_800,
      changeMinor: 0,
      lines: [],
      taxSummary: [],
      payments: [],
      refunds: [],
      voidInfo: null
    }))
    fakeBackend.on('documents:of-sale', () => [
      { salesDocumentId: 1, kind: 'sale_order', documentNumber: 'SO000001' },
      { salesDocumentId: 2, kind: 'delivery_challan', documentNumber: 'DC000002' }
    ])
    renderApp('/sales')
    await user.click(await screen.findByRole('button', { name: 'View invoice INV000007' }))
    const dialog = await screen.findByRole('dialog', { name: /Invoice INV000007/ })
    const made = await within(dialog).findByText(/Made from/)
    expect(made.textContent).toContain('sale order SO000001')
    expect(made.textContent).toContain('delivery challan DC000002')
  })
})
