import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type {
  InvoicePrinterConfig,
  NoInvoiceReturnDetail,
  ReturnableSale,
  ReturnDetail,
  ReturnInput,
  StoreProfile
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { buildCreditNoteA4, type CreditNoteSource } from '@shared/creditNoteA4'
import { fakeBackend, STORE, userWithRole } from '../test/fakeBackend'
import { tabTo } from '../test/keyboard'
import { renderApp } from '../test/renderApp'
import { CreditNotePagePreview } from './creditNoteA4'

const ELECTRONICS_STORE: StoreProfile = { ...STORE, enabledModules: ['grocery', 'electronics'] }

const SOURCE: CreditNoteSource = {
  returnNumber: 'CN000001',
  invoiceNumber: 'INV000001',
  invoiceDate: Date.UTC(2026, 9, 19, 6, 0),
  returnedAt: Date.UTC(2026, 9, 20, 6, 0),
  processedByName: 'Ravi Kumar',
  approvedByName: 'Arjun',
  customerName: 'Meena Sundar',
  reason: 'Wrong colour',
  pricesIncludeTax: true,
  lines: [
    {
      description: 'Galaxy Phone',
      quantityMilli: 1000,
      unitCode: 'pcs',
      unitPriceMinor: 3_200_000,
      taxMinor: 488_136,
      creditMinor: 3_200_000,
      goods: 'Back into stock',
      why: null,
      devices: [{ serialPrimary: '490154203237518', serialSecondary: null, condition: 'sealed' }]
    }
  ],
  creditMinor: 3_200_000,
  taxSummary: [
    { code: 'CGST', rateBp: 900, amountMinor: 244_068 },
    { code: 'SGST', rateBp: 900, amountMinor: 244_068 }
  ],
  refundDueMinor: 3_200_000,
  refunds: [{ kind: 'cash', methodName: 'Cash', reference: null, amountMinor: 3_200_000 }]
}

const OFF: InvoicePrinterConfig = {
  enabled: false,
  printerName: null,
  paperSize: 'A4',
  onlyPrinter: false,
  autoPrintAfterCheckout: 'none'
}
const A4: InvoicePrinterConfig = { ...OFF, enabled: true, printerName: 'HP LaserJet' }
const A4_ONLY: InvoicePrinterConfig = {
  ...A4,
  onlyPrinter: true,
  autoPrintAfterCheckout: 'invoice'
}

const INVOICE: ReturnableSale = {
  saleId: 101,
  invoiceNumber: 'INV000001',
  completedAt: Date.UTC(2026, 9, 19, 6, 0),
  customerId: null,
  customerName: 'Meena Sundar',
  pricesIncludeTax: true,
  isVoided: false,
  window: { windowDays: 7, daysSinceSale: 1, expired: false, canOverride: true },
  onAccountOwedMinor: 0,
  lines: [
    {
      saleItemId: 1,
      lineNumber: 1,
      variantId: 10,
      description: 'Ponni Rice 5 kg',
      sku: 'RICE-5KG',
      unitCode: 'pcs',
      allowsFraction: false,
      returnable: true,
      soldMilli: 2000,
      returnedMilli: 0,
      returnableMilli: 2000,
      unitPriceMinor: 32_000,
      netMinor: 64_000,
      taxes: []
    }
  ],
  payments: [{ paymentMethodId: 1, methodName: 'Cash', kind: 'cash', amountMinor: 64_000 }],
  returns: []
}

const RETURN: ReturnDetail = {
  saleReturnId: 7,
  returnNumber: 'CN000001',
  saleId: 101,
  invoiceNumber: 'INV000001',
  returnedAt: Date.UTC(2026, 9, 20, 6, 0),
  processedByName: 'Ravi Kumar',
  reason: null,
  customerName: 'Meena Sundar',
  pricesIncludeTax: true,
  lines: [
    {
      saleReturnItemId: 1,
      saleItemId: 1,
      lineNumber: 1,
      description: 'Ponni Rice 5 kg',
      sku: 'RICE-5KG',
      unitCode: 'pcs',
      disposition: 'restock',
      quantityMilli: 1000,
      unitPriceMinor: 32_000,
      creditMinor: 32_000,
      taxMinor: 0,
      returnReasonCode: 'damaged',
      returnReasonName: 'Damaged'
    }
  ],
  creditMinor: 32_000,
  taxMinor: 0,
  taxSummary: [],
  refundDueMinor: 32_000,
  refundedMinor: 32_000,
  refunds: [
    {
      returnRefundId: 1,
      saleReturnId: 7,
      returnNumber: 'CN000001',
      saleId: 101,
      returnedAt: Date.UTC(2026, 9, 20, 6, 0),
      paymentMethodId: 1,
      methodCode: 'cash',
      methodName: 'Cash',
      kind: 'cash',
      amountMinor: 32_000,
      reference: null
    }
  ]
}

const NO_INVOICE: NoInvoiceReturnDetail = {
  noInvoiceReturnId: 4,
  returnNumber: 'CN000004',
  returnedAt: Date.UTC(2026, 9, 20, 6, 0),
  processedByName: 'Ravi Kumar',
  reason: 'Lost the bill',
  customerId: null,
  customerName: null,
  lines: [
    {
      noInvoiceReturnItemId: 1,
      variantId: 10,
      description: 'Ponni Rice 5 kg',
      sku: 'RICE-5KG',
      unitCode: 'pcs',
      disposition: 'restock',
      quantityMilli: 1000,
      catalogueUnitPriceMinor: 32_000,
      creditMinor: 30_000,
      priceEntered: true,
      returnReasonCode: null,
      returnReasonName: null
    }
  ],
  refundDueMinor: 30_000,
  refundedMinor: 30_000,
  refunds: [
    {
      paymentMethodId: 1,
      methodName: 'Cash',
      kind: 'cash',
      amountMinor: 30_000,
      reference: null
    }
  ]
}

function serve(options: { electronics: boolean; invoice?: InvoicePrinterConfig }): void {
  // The setting is read in every store (A4-18); until it is switched on nothing is shown.
  fakeBackend.on('printers:get-invoice-config', () => options.invoice ?? OFF)
  if (options.electronics) {
    fakeBackend.on('store:get-profile', () => ELECTRONICS_STORE)
    fakeBackend.on('serials:tracked-variants', () => [])
  }
  fakeBackend.on('returns:find-sale', () => INVOICE)
  fakeBackend.on('returns:get', () => RETURN)
  fakeBackend.on('returns:get-no-invoice', () => NO_INVOICE)
  fakeBackend.on('returns:list-no-invoice', () => ({
    total: 1,
    items: [
      {
        noInvoiceReturnId: 4,
        returnNumber: 'CN000004',
        returnedAt: NO_INVOICE.returnedAt,
        processedByName: 'Ravi Kumar',
        customerName: null,
        itemCount: 1,
        refundDueMinor: 30_000,
        reason: 'Lost the bill'
      }
    ]
  }))
  fakeBackend.on('returns:list', () => ({
    total: 1,
    items: [
      {
        saleReturnId: 7,
        returnNumber: 'CN000001',
        saleId: 101,
        invoiceNumber: 'INV000001',
        returnedAt: RETURN.returnedAt,
        processedByName: 'Ravi Kumar',
        customerName: 'Meena Sundar',
        itemCount: 1,
        refundDueMinor: 32_000
      }
    ]
  }))
  fakeBackend.on('returns:create', (input: ReturnInput) => ({ ...RETURN, saleId: input.saleId }))
  fakeBackend.on('returns:preview-credit-note', ({ isReprint }) => ({
    returnNumber: 'CN000001',
    isReprint: Boolean(isReprint),
    document: buildCreditNoteA4(ELECTRONICS_STORE, SOURCE, null, { isReprint: Boolean(isReprint) }),
    html: '<html></html>'
  }))
}

async function openPastReturn(number: 'CN000001' | 'CN000004'): Promise<HTMLElement> {
  renderApp('/sales')
  await userEvent.click(await screen.findByRole('button', { name: 'Returns' }))
  const list = await screen.findByRole('dialog', { name: 'Returns' })
  await userEvent.click(await within(list).findByText(number))
  return screen.findByRole('dialog', { name: `Return ${number}` })
}

/** Takes the rice back through the screen, as a manager, and returns the "Return recorded" dialog. */
async function recordReturn(): Promise<HTMLElement> {
  renderApp('/sales')
  await userEvent.click(await screen.findByRole('button', { name: 'Returns' }))
  const list = await screen.findByRole('dialog', { name: 'Returns' })
  await userEvent.click(within(list).getByRole('button', { name: 'Take a return' }))
  const dialog = await screen.findByRole('dialog', { name: 'Take a return' })
  await userEvent.type(within(dialog).getByLabelText('Invoice number'), 'INV000001')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Find invoice' }))
  await within(dialog).findByText('Ponni Rice 5 kg')
  await userEvent.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'), '1')
  await within(dialog).findByText('The refund adds up.')
  for (const select of within(dialog).queryAllByRole('combobox', {
    name: /^Why .* is coming back$/
  })) {
    await userEvent.selectOptions(select, 'damaged')
  }
  await userEvent.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))
  return screen.findByRole('dialog', { name: 'Return CN000001' })
}

describe('A4 credit note on the return screen (A4-08)', () => {
  it('shows no A4 button while A4 is off in a store without Electronics (A4-18)', async () => {
    serve({ electronics: false })
    const dialog = await openPastReturn('CN000001')

    await waitFor(() => expect(fakeBackend.callsTo('printers:get-invoice-config')).toHaveLength(1))
    expect(within(dialog).getByRole('button', { name: 'Reprint receipt' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /A4/ })).toBeNull()
    expect(within(dialog).queryByText(/A4 credit note/)).toBeNull()
  })

  it('shows the A4 credit note button in a store without Electronics once A4 is on (A4-18)', async () => {
    serve({ electronics: false, invoice: A4 })
    const dialog = await openPastReturn('CN000001')
    expect(
      await within(dialog).findByRole('button', { name: 'Reprint A4 credit note' })
    ).toBeTruthy()
  })

  it('shows no A4 button while A4 invoices are off', async () => {
    serve({ electronics: true, invoice: OFF })
    const dialog = await openPastReturn('CN000001')

    await waitFor(() => expect(fakeBackend.callsTo('printers:get-invoice-config')).toHaveLength(1))
    expect(within(dialog).getByRole('button', { name: 'Reprint receipt' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /A4/ })).toBeNull()
  })

  it('reprints the credit note on A4 beside the receipt, and shows the duplicate page', async () => {
    serve({ electronics: true, invoice: A4 })
    fakeBackend.on('returns:print-credit-note', () => ({
      printed: true,
      printerName: 'HP LaserJet',
      paperSize: 'A4'
    }))
    const dialog = await openPastReturn('CN000001')

    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Reprint A4 credit note' })
    )

    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:print-credit-note')).toEqual([
        { saleReturnId: 7, isReprint: true }
      ])
    )
    const page = await within(dialog).findByRole('group', {
      name: 'Duplicate A4 credit note preview'
    })
    expect(page.textContent).toContain('CREDIT NOTE')
    expect(page.textContent).toContain('DUPLICATE / REPRINT')
    expect(page.textContent).toContain('IMEI: 490154203237518 · Sealed')
    expect(within(dialog).getByRole('button', { name: 'Reprint receipt' })).toBeTruthy()
    expect(fakeBackend.callsTo('returns:print-receipt')).toHaveLength(0)
  })

  it('saves the credit note as a PDF, and says nothing when the save window is closed (A4-14)', async () => {
    serve({ electronics: true, invoice: A4 })
    let closed = true
    fakeBackend.on('returns:print-credit-note', () =>
      closed
        ? { printed: false, printerName: 'Save as PDF', paperSize: 'A4', savedTo: null }
        : { printed: true, printerName: 'Save as PDF', paperSize: 'A4', savedTo: '/x/cn.pdf' }
    )
    const dialog = await openPastReturn('CN000001')
    const button = await within(dialog).findByRole('button', { name: 'Save credit note as PDF' })

    await userEvent.click(button)
    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:print-credit-note')).toEqual([
        { saleReturnId: 7, isReprint: true, pdf: true }
      ])
    )
    expect(screen.queryByText(/saved as a PDF/)).toBeNull()

    closed = false
    await userEvent.click(button)
    expect(
      await screen.findByText(/Credit note CN000001 saved as a PDF \(Duplicate\)/)
    ).toBeTruthy()
  })

  it('says the return is saved when the PDF could not be written (A4-14)', async () => {
    serve({ electronics: true, invoice: A4 })
    fakeBackend.on('returns:print-credit-note', () => {
      throw new AppError('INTERNAL', 'The PDF could not be saved: disk is full')
    })
    const dialog = await openPastReturn('CN000001')
    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Save credit note as PDF' })
    )
    expect(
      await within(dialog).findByText(/The return is saved, but the PDF was not saved\./)
    ).toBeTruthy()
  })

  it('opens the preview only when asked', async () => {
    serve({ electronics: true, invoice: A4 })
    const dialog = await openPastReturn('CN000001')
    await within(dialog).findByRole('button', { name: 'Reprint A4 credit note' })
    expect(fakeBackend.callsTo('returns:preview-credit-note')).toHaveLength(0)

    await userEvent.click(within(dialog).getByRole('button', { name: 'Show A4 credit note' }))

    expect(
      await within(dialog).findByRole('group', { name: 'Duplicate A4 credit note preview' })
    ).toBeTruthy()
    expect(fakeBackend.callsTo('returns:preview-credit-note')).toEqual([
      { saleReturnId: 7, isReprint: true }
    ])
  })

  it('keeps the return and says so when the credit note does not print', async () => {
    serve({ electronics: true, invoice: A4 })
    fakeBackend.on('returns:print-credit-note', () => {
      throw new AppError('NOT_FOUND', 'Printer “HP LaserJet” is not available on this computer')
    })
    const dialog = await openPastReturn('CN000001')

    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Reprint A4 credit note' })
    )

    expect(
      await within(dialog).findByText(/The return is saved, but the credit note did not print/)
    ).toBeTruthy()
    expect(within(dialog).getByText(/Printer “HP LaserJet” is not available/)).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Reprint A4 credit note' })).toBeTruthy()
  })

  it('asks a cashier for a manager to approve a duplicate, and sends the approval', async () => {
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    serve({ electronics: true, invoice: A4 })
    fakeBackend.on('returns:print-credit-note', (input) => {
      if (input.isReprint && !input.overrideId) {
        throw new AppError('FORBIDDEN', 'Manager approval required', {
          permission: 'sale.reprint',
          overridable: true
        })
      }
      return { printed: true, printerName: 'HP LaserJet', paperSize: 'A4' }
    })
    fakeBackend.on('auth:approve-override', () => ({
      overrideId: 'ovr-cn-1',
      approvedBy: 'Arjun',
      expiresAt: Date.now() + 60_000
    }))
    const dialog = await openPastReturn('CN000001')
    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Reprint A4 credit note' })
    )

    const approval = await screen.findByRole('dialog', { name: /Manager approval needed/i })
    await userEvent.type(within(approval).getByLabelText("Approver's username"), 'owner')
    await userEvent.type(within(approval).getByLabelText("Approver's password"), 'secret-pass')
    await userEvent.click(within(approval).getByRole('button', { name: 'Approve' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:print-credit-note').at(-1)).toEqual({
        saleReturnId: 7,
        isReprint: true,
        overrideId: 'ovr-cn-1'
      })
    )
  })

  it('has only Reprint, on A4, when A4 is the only printer', async () => {
    serve({ electronics: true, invoice: A4_ONLY })
    const dialog = await openPastReturn('CN000001')

    const reprint = await within(dialog).findByRole('button', { name: 'Reprint' })
    expect(within(dialog).queryByRole('button', { name: 'Reprint receipt' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Show receipt' })).toBeNull()

    await userEvent.click(reprint)
    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:print-credit-note')).toEqual([
        { saleReturnId: 7, isReprint: true }
      ])
    )
    expect(fakeBackend.callsTo('returns:print-receipt')).toHaveLength(0)
  })

  it('prints the original once after a return is recorded, then only duplicates', async () => {
    serve({ electronics: true, invoice: A4 })
    fakeBackend.on('returns:print-credit-note', () => ({
      printed: true,
      printerName: 'HP LaserJet',
      paperSize: 'A4'
    }))
    const done = await recordReturn()

    await userEvent.click(await within(done).findByRole('button', { name: 'Print A4 credit note' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:print-credit-note')).toEqual([
        { saleReturnId: 7, isReprint: false }
      ])
    )
    await userEvent.click(
      await within(done).findByRole('button', { name: 'Reprint A4 credit note' })
    )
    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:print-credit-note').at(-1)).toEqual({
        saleReturnId: 7,
        isReprint: true
      })
    )
  })

  it('prints the credit note by itself after a return when A4 is the only printer', async () => {
    serve({ electronics: true, invoice: A4_ONLY })
    fakeBackend.on('printers:get-config', () => ({
      printerName: null,
      paperWidthMm: 80,
      printMode: 'driver',
      autoPrintReceipt: true,
      openCashDrawer: false
    }))
    fakeBackend.on('returns:print-credit-note', () => ({
      printed: true,
      printerName: 'HP LaserJet',
      paperSize: 'A4'
    }))
    const done = await recordReturn()

    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:print-credit-note')).toEqual([
        { saleReturnId: 7, isReprint: false }
      ])
    )
    expect(await within(done).findByRole('button', { name: 'Reprint' })).toBeTruthy()
    // The receipt never printed, though its own auto-print is on.
    expect(fakeBackend.callsTo('returns:print-receipt')).toHaveLength(0)
  })

  it('prints the receipt by itself as before when A4 is not the only printer', async () => {
    serve({ electronics: true, invoice: A4 })
    fakeBackend.on('printers:get-config', () => ({
      printerName: null,
      paperWidthMm: 80,
      printMode: 'driver',
      autoPrintReceipt: true,
      openCashDrawer: false
    }))
    await recordReturn()

    await waitFor(() => expect(fakeBackend.callsTo('returns:print-receipt')).toHaveLength(1))
    expect(fakeBackend.callsTo('returns:print-credit-note')).toHaveLength(0)
  })

  it('reprints with the keyboard alone', async () => {
    serve({ electronics: true, invoice: A4 })
    const user = userEvent.setup()
    const dialog = await openPastReturn('CN000001')
    const button = await within(dialog).findByRole('button', { name: 'Reprint A4 credit note' })

    await tabTo(user, button)
    await user.keyboard('{Enter}')

    await waitFor(() => expect(fakeBackend.callsTo('returns:print-credit-note')).toHaveLength(1))
  })
})

describe('A4 credit note on a return without an invoice (A4-08)', () => {
  it('reprints on A4 with the return number, not an invoice', async () => {
    serve({ electronics: true, invoice: A4 })
    fakeBackend.on('returns:print-credit-note', () => ({
      printed: true,
      printerName: 'HP LaserJet',
      paperSize: 'A4'
    }))
    const dialog = await openPastReturn('CN000004')

    expect(within(dialog).getByRole('button', { name: 'Reprint receipt' })).toBeTruthy()
    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Reprint A4 credit note' })
    )

    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:print-credit-note')).toEqual([
        { noInvoiceReturnId: 4, isReprint: true }
      ])
    )
  })

  it('has only Reprint when A4 is the only printer, and nothing new without Electronics', async () => {
    serve({ electronics: true, invoice: A4_ONLY })
    const only = await openPastReturn('CN000004')
    expect(await within(only).findByRole('button', { name: 'Reprint' })).toBeTruthy()
    expect(within(only).queryByRole('button', { name: 'Reprint receipt' })).toBeNull()
  })

  it('shows only the receipt button in a store without Electronics', async () => {
    serve({ electronics: false })
    const dialog = await openPastReturn('CN000004')
    expect(within(dialog).getByRole('button', { name: 'Reprint receipt' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /A4/ })).toBeNull()
  })
})

describe('The credit note preview sheet (A4-08)', () => {
  it('shows the credit note number, the invoice, the devices, the totals and the refund', () => {
    const note = buildCreditNoteA4(ELECTRONICS_STORE, SOURCE, null, { isReprint: true })
    render(<CreditNotePagePreview note={note} />)

    const page = screen.getByRole('group', { name: 'A4 credit note preview' })
    const text = page.textContent ?? ''
    expect(text).toContain('CREDIT NOTE')
    expect(text).toContain('Credit note no. CN000001')
    expect(text).toContain('Against invoice: INV000001')
    expect(text).toContain('Approved by: Arjun')
    expect(text).toContain('DUPLICATE / REPRINT')
    expect(text).toContain('IMEI: 490154203237518 · Sealed')
    expect(text).toContain('Goods: Back into stock')
    expect(text).toContain('Total credit')
    expect(text).toContain('Refunded: Cash')
    expect(within(page).getByRole('table', { name: 'Items returned' })).toBeTruthy()
  })

  it('leaves out the banner on an original and the tax column when there is no tax', () => {
    const note = buildCreditNoteA4(
      ELECTRONICS_STORE,
      { ...SOURCE, taxSummary: [], approvedByName: null },
      null
    )
    render(<CreditNotePagePreview note={note} label="Plain" />)
    const page = screen.getByRole('group', { name: 'Plain' })
    expect(page.textContent).not.toContain('DUPLICATE')
    expect(page.textContent).not.toContain('Approved by')
    expect(within(page).queryByRole('columnheader', { name: 'Tax' })).toBeNull()
  })
})
