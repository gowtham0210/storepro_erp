import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type {
  CheckoutInput,
  InvoicePrinterConfig,
  ItemLookup,
  SaleDetail,
  SaleListItem,
  StoreProfile
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { buildInvoiceA4 } from '@shared/invoiceA4'
import { fakeBackend, STORE, userWithRole } from '../test/fakeBackend'
import { tabTo } from '../test/keyboard'
import { renderApp } from '../test/renderApp'
import { InvoicePagePreview } from './invoiceA4'
import { scanField } from '../test/billingEntry'

const ELECTRONICS_STORE: StoreProfile = {
  ...STORE,
  enabledModules: ['grocery', 'electronics']
}

const PHONE: ItemLookup = {
  variantId: 7,
  productId: 1,
  name: 'Galaxy Phone',
  sku: 'ITEM-00007',
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: 4_250_000,
  mrpMinor: 4_250_000,
  taxClassId: 2,
  tracksInventory: true,
  onHandMilli: 5_000
}

const SALE: SaleDetail = {
  saleId: 101,
  invoiceNumber: 'INV000001',
  checkoutKey: 'chk-101',
  completedAt: Date.UTC(2026, 11, 7, 6, 0),
  cashierUserId: 1,
  cashierName: 'Ravi Kumar',
  customerId: null,
  customerName: null,
  priceListName: null,
  pricesIncludeTax: true,
  placeOfSupplyCode: null,
  grossMinor: 4_250_000,
  discountMinor: 0,
  taxableMinor: 3_601_695,
  taxMinor: 648_305,
  roundOffMinor: 0,
  grandTotalMinor: 4_250_000,
  paidMinor: 4_250_000,
  tenderedMinor: 4_250_000,
  changeMinor: 0,
  lines: [
    {
      saleItemId: 1,
      lineNumber: 1,
      variantId: 7,
      description: 'Galaxy Phone',
      sku: 'ITEM-00007',
      hsnCode: '8517',
      unitCode: 'pcs',
      allowsFraction: false,
      quantityMilli: 1000,
      unitPriceMinor: 4_250_000,
      priceSource: null,
      offerName: null,
      offerSavingMinor: 0,
      priceListName: null,
      grossMinor: 4_250_000,
      discountMinor: 0,
      netMinor: 4_250_000,
      taxableMinor: 3_601_695,
      taxMinor: 648_305,
      totalMinor: 4_250_000,
      taxes: [
        { code: 'CGST', rateBp: 900, amountMinor: 324_152 },
        { code: 'SGST', rateBp: 900, amountMinor: 324_153 }
      ],
      serials: [
        {
          serialPrimary: '490154203237518',
          serialSecondary: null,
          warrantyMonths: 12,
          warrantyEndsOn: '2027-12-07'
        }
      ]
    }
  ],
  taxSummary: [
    { code: 'CGST', rateBp: 900, taxableMinor: 3_601_695, amountMinor: 324_152 },
    { code: 'SGST', rateBp: 900, taxableMinor: 3_601_695, amountMinor: 324_153 }
  ],
  payments: [
    {
      salePaymentId: 1,
      paymentMethodId: 1,
      methodCode: 'cash',
      methodName: 'Cash',
      kind: 'cash',
      amountMinor: 4_250_000,
      tenderedMinor: 4_250_000,
      changeMinor: 0,
      reference: null,
      verificationNotice: null
    }
  ],
  refunds: [],
  voidInfo: null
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

function serve(options: {
  electronics: boolean
  invoice?: InvoicePrinterConfig
  autoPrintReceipt?: boolean
}): void {
  // The setting is read in every store (A4-18); until it is switched on nothing is shown.
  fakeBackend.on('printers:get-invoice-config', () => options.invoice ?? OFF)
  if (options.electronics) {
    fakeBackend.on('store:get-profile', () => ELECTRONICS_STORE)
    fakeBackend.on('serials:tracked-variants', () => [])
  }
  fakeBackend.on('printers:get-config', () => ({
    printerName: null,
    paperWidthMm: 80,
    printMode: 'driver',
    autoPrintReceipt: options.autoPrintReceipt ?? false,
    openCashDrawer: false
  }))
  fakeBackend.on('products:find-by-barcode', () => ({ ...PHONE, scannedQuantityMilli: 1000 }))
  fakeBackend.on('sales:checkout', (_input: CheckoutInput) => SALE)
  fakeBackend.on('invoices:preview', ({ isReprint }) => ({
    saleId: SALE.saleId,
    invoiceNumber: SALE.invoiceNumber,
    isReprint: Boolean(isReprint),
    isVoided: false,
    document: buildInvoiceA4(ELECTRONICS_STORE, SALE, null, { isReprint: Boolean(isReprint) }),
    html: '<html></html>'
  }))
}

/** Rings up the phone and pays in cash; returns the "Sale completed" dialog. */
async function completeSale(): Promise<HTMLElement> {
  renderApp('/billing')
  const scanInput = await scanField(userEvent.setup())
  await userEvent.type(scanInput, 'ITEM-00007{Enter}')
  await screen.findByRole('table', { name: 'Current bill items' })
  await userEvent.click(screen.getByRole('button', { name: /Pay/i }))
  const pay = await screen.findByRole('dialog', { name: /Take payment/i })
  await userEvent.click(within(pay).getByRole('button', { name: /Complete sale/i }))
  return screen.findByRole('dialog', { name: /Sale completed · INV000001/i })
}

describe('A4 invoice on the sale-completed dialog (A4-06)', () => {
  it('shows no A4 button while A4 is off in a store without Electronics (A4-18)', async () => {
    serve({ electronics: false })
    const dialog = await completeSale()

    await waitFor(() => expect(fakeBackend.callsTo('printers:get-invoice-config')).toHaveLength(1))
    expect(within(dialog).getByRole('button', { name: 'Print receipt' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /A4 invoice/i })).toBeNull()
    expect(within(dialog).queryByText('A4 invoice preview')).toBeNull()
  })

  it('shows the A4 invoice button in a store without Electronics once A4 is on (A4-18)', async () => {
    serve({ electronics: false, invoice: A4 })
    const dialog = await completeSale()
    expect(await within(dialog).findByRole('button', { name: 'Print A4 invoice' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Print receipt' })).toBeTruthy()
  })

  it('shows no A4 button while A4 invoices are off', async () => {
    serve({ electronics: true, invoice: OFF })
    const dialog = await completeSale()

    await waitFor(() => expect(fakeBackend.callsTo('printers:get-invoice-config')).toHaveLength(1))
    expect(within(dialog).getByRole('button', { name: 'Print receipt' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /A4 invoice/i })).toBeNull()
  })

  it('prints the invoice on A4 beside the receipt button', async () => {
    serve({ electronics: true, invoice: A4 })
    const dialog = await completeSale()

    await userEvent.click(await within(dialog).findByRole('button', { name: 'Print A4 invoice' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('invoices:print')).toEqual([{ saleId: 101, isReprint: false }])
    )
    expect(
      await within(dialog).findByRole('button', { name: 'Print A4 invoice again' })
    ).toBeTruthy()
    // The receipt button is still there and untouched.
    expect(within(dialog).getByRole('button', { name: 'Print receipt' })).toBeTruthy()
    expect(fakeBackend.callsTo('receipts:print')).toHaveLength(0)
  })

  it('saves the invoice as a PDF, and says nothing when the save window is closed (A4-14)', async () => {
    serve({ electronics: true, invoice: A4 })
    let closed = true
    fakeBackend.on('invoices:print', () =>
      closed
        ? { printed: false, printerName: 'Save as PDF', paperSize: 'A4', savedTo: null }
        : {
            printed: true,
            printerName: 'Save as PDF',
            paperSize: 'A4',
            savedTo: '/Users/test/Invoice INV000001.pdf'
          }
    )
    const dialog = await completeSale()
    const button = await within(dialog).findByRole('button', {
      name: 'Save invoice INV000001 as PDF'
    })

    await userEvent.click(button)
    await waitFor(() =>
      expect(fakeBackend.callsTo('invoices:print')).toEqual([
        { saleId: 101, isReprint: false, pdf: true }
      ])
    )
    expect(screen.queryByText(/saved as a PDF/)).toBeNull()

    closed = false
    await userEvent.click(button)
    expect(await screen.findByText('Invoice INV000001 saved as a PDF.')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Print A4 invoice' })).toBeTruthy()
  })

  it('still has a Save as PDF button while A4 printing is off (A4-14)', async () => {
    serve({ electronics: true, invoice: OFF })
    const dialog = await completeSale()
    await waitFor(() => expect(fakeBackend.callsTo('printers:get-invoice-config')).toHaveLength(1))
    expect(within(dialog).getByRole('button', { name: /as PDF/ })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: 'Print A4 invoice' })).toBeNull()
  })

  it('shows the invoice page only when the preview is opened', async () => {
    serve({ electronics: true, invoice: A4 })
    const dialog = await completeSale()
    await within(dialog).findByRole('button', { name: 'Print A4 invoice' })
    expect(fakeBackend.callsTo('invoices:preview')).toHaveLength(0)

    await userEvent.click(within(dialog).getByText('A4 invoice preview'))

    const page = await within(dialog).findByRole('group', { name: 'A4 invoice preview' })
    expect(page.textContent).toContain('TAX INVOICE')
    expect(page.textContent).toContain('INV000001')
    expect(page.textContent).toContain('IMEI: 490154203237518')
    expect(page.textContent).toContain('Warranty: 12 months, till 7 Dec 2027')
    expect(page.textContent).toContain('Rupees Forty-Two Thousand Five Hundred Only')
    expect(fakeBackend.callsTo('invoices:preview')).toEqual([{ saleId: 101, isReprint: false }])
  })

  it('keeps the sale and offers to try again when the invoice does not print', async () => {
    serve({ electronics: true, invoice: A4 })
    let failing = true
    fakeBackend.on('invoices:print', () => {
      if (failing) {
        throw new AppError('NOT_FOUND', 'Printer “HP LaserJet” is not available on this computer')
      }
      return { printed: true, printerName: 'HP LaserJet', paperSize: 'A4' }
    })
    const dialog = await completeSale()

    await userEvent.click(await within(dialog).findByRole('button', { name: 'Print A4 invoice' }))

    expect(
      await within(dialog).findByText('Sale is saved, but the invoice did not print')
    ).toBeTruthy()
    expect(within(dialog).getByText(/Printer “HP LaserJet” is not available/)).toBeTruthy()
    expect(fakeBackend.callsTo('sales:checkout')).toHaveLength(1)

    failing = false
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }))
    await waitFor(() =>
      expect(within(dialog).queryByText('Sale is saved, but the invoice did not print')).toBeNull()
    )
    expect(fakeBackend.callsTo('invoices:print')).toHaveLength(2)
    expect(fakeBackend.callsTo('sales:checkout')).toHaveLength(1)
  })

  it('prints the invoice by itself after checkout when that is switched on', async () => {
    serve({
      electronics: true,
      invoice: { ...A4, autoPrintAfterCheckout: 'invoice' }
    })
    await completeSale()

    await waitFor(() =>
      expect(fakeBackend.callsTo('invoices:print')).toEqual([{ saleId: 101, isReprint: false }])
    )
    // Once only, and the receipt did not print because its own auto-print is off.
    expect(fakeBackend.callsTo('receipts:print')).toHaveLength(0)
  })

  it('prints the receipt and the invoice by themselves when both are switched on', async () => {
    serve({
      electronics: true,
      invoice: { ...A4, autoPrintAfterCheckout: 'invoice' },
      autoPrintReceipt: true
    })
    await completeSale()

    await waitFor(() => expect(fakeBackend.callsTo('invoices:print')).toHaveLength(1))
    await waitFor(() => expect(fakeBackend.callsTo('receipts:print')).toHaveLength(1))
  })

  it('has no receipt at all when A4 is the only printer, even if receipt auto-print is on', async () => {
    serve({ electronics: true, invoice: A4_ONLY, autoPrintReceipt: true })
    const dialog = await completeSale()

    // The one button says Print, and it prints the A4 invoice.
    await waitFor(() =>
      expect(fakeBackend.callsTo('invoices:print')).toEqual([{ saleId: 101, isReprint: false }])
    )
    expect(await within(dialog).findByRole('button', { name: 'Print again' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: 'Print receipt' })).toBeNull()
    expect(within(dialog).queryByText(/Receipt preview/)).toBeNull()
    expect(fakeBackend.callsTo('receipts:print')).toHaveLength(0)

    await userEvent.click(within(dialog).getByRole('button', { name: 'Print again' }))
    await waitFor(() => expect(fakeBackend.callsTo('invoices:print')).toHaveLength(2))
    expect(fakeBackend.callsTo('receipts:print')).toHaveLength(0)
  })

  it('prints the invoice with the keyboard alone', async () => {
    serve({ electronics: true, invoice: A4 })
    const user = userEvent.setup()
    const dialog = await completeSale()
    const button = await within(dialog).findByRole('button', { name: 'Print A4 invoice' })

    await tabTo(user, button)
    await user.keyboard('{Enter}')

    await waitFor(() => expect(fakeBackend.callsTo('invoices:print')).toHaveLength(1))
  })
})

describe('A4 invoice reprint on Sell → Sales (A4-06)', () => {
  const ITEM: SaleListItem = {
    saleId: SALE.saleId,
    invoiceNumber: SALE.invoiceNumber,
    completedAt: SALE.completedAt,
    cashierName: SALE.cashierName,
    customerName: null,
    priceListName: null,
    lineCount: 1,
    grandTotalMinor: SALE.grandTotalMinor,
    paymentSummary: 'Cash',
    isVoided: false
  }

  async function openInvoice(): Promise<HTMLElement> {
    fakeBackend.on('sales:list', () => ({ items: [ITEM], total: 1 }))
    fakeBackend.on('sales:get', () => SALE)
    renderApp('/sales')
    await userEvent.click(await screen.findByRole('button', { name: 'View invoice INV000001' }))
    return screen.findByRole('dialog', { name: /Invoice INV000001/i })
  }

  it('reprints on A4 with a manager approval and shows the duplicate invoice', async () => {
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    serve({ electronics: true, invoice: A4 })
    fakeBackend.on('invoices:print', (input) => {
      if (input.isReprint && !input.overrideId) {
        throw new AppError('FORBIDDEN', 'Manager approval required', {
          permission: 'sale.reprint',
          overridable: true
        })
      }
      return { printed: true, printerName: 'HP LaserJet', paperSize: 'A4' }
    })
    fakeBackend.on('auth:approve-override', () => ({
      overrideId: 'ovr-a4-1',
      approvedBy: 'Ravi Kumar',
      expiresAt: Date.now() + 60_000
    }))

    const detail = await openInvoice()
    await userEvent.click(await within(detail).findByRole('button', { name: 'Reprint A4 invoice' }))

    const approval = await screen.findByRole('dialog', { name: /Manager approval needed/i })
    await userEvent.type(within(approval).getByLabelText("Approver's username"), 'owner')
    await userEvent.type(within(approval).getByLabelText("Approver's password"), 'secret-pass')
    await userEvent.click(within(approval).getByRole('button', { name: 'Approve' }))

    const page = await screen.findByRole('group', { name: 'Reprint A4 invoice preview' })
    expect(page.textContent).not.toContain('DUPLICATE')
    expect(fakeBackend.callsTo('invoices:print').at(-1)).toEqual({
      saleId: 101,
      isReprint: true,
      overrideId: 'ovr-a4-1'
    })
    // The receipt was not reprinted.
    expect(fakeBackend.callsTo('receipts:print')).toHaveLength(0)
  })

  it('saves a duplicate invoice as a PDF, asking a manager first (A4-14)', async () => {
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    serve({ electronics: true, invoice: A4 })
    fakeBackend.on('invoices:print', (input) => {
      if (input.isReprint && !input.overrideId) {
        throw new AppError('FORBIDDEN', 'Manager approval required', {
          permission: 'sale.reprint',
          overridable: true
        })
      }
      return { printed: true, printerName: 'Save as PDF', paperSize: 'A4', savedTo: '/x/i.pdf' }
    })
    fakeBackend.on('auth:approve-override', () => ({
      overrideId: 'ovr-pdf-1',
      approvedBy: 'Ravi Kumar',
      expiresAt: Date.now() + 60_000
    }))

    const detail = await openInvoice()
    await userEvent.click(
      await within(detail).findByRole('button', { name: 'Save invoice INV000001 as PDF' })
    )
    const approval = await screen.findByRole('dialog', { name: /Manager approval needed/i })
    await userEvent.type(within(approval).getByLabelText("Approver's username"), 'owner')
    await userEvent.type(within(approval).getByLabelText("Approver's password"), 'secret-pass')
    await userEvent.click(within(approval).getByRole('button', { name: 'Approve' }))

    expect(await screen.findByText('Invoice INV000001 saved as a PDF.')).toBeTruthy()
    expect(fakeBackend.callsTo('invoices:print').at(-1)).toEqual({
      saleId: 101,
      isReprint: true,
      pdf: true,
      overrideId: 'ovr-pdf-1'
    })
  })

  it('keeps Reprint receipt beside Reprint A4 invoice', async () => {
    serve({ electronics: true, invoice: A4 })
    const detail = await openInvoice()

    expect(await within(detail).findByRole('button', { name: 'Reprint A4 invoice' })).toBeTruthy()
    expect(within(detail).getByRole('button', { name: 'Reprint receipt' })).toBeTruthy()
  })

  it('has only Reprint, on A4, when A4 is the only printer', async () => {
    serve({ electronics: true, invoice: A4_ONLY })
    const detail = await openInvoice()

    const reprint = await within(detail).findByRole('button', { name: 'Reprint' })
    expect(within(detail).queryByRole('button', { name: 'Reprint receipt' })).toBeNull()

    await userEvent.click(reprint)
    await waitFor(() =>
      expect(fakeBackend.callsTo('invoices:print')).toEqual([{ saleId: 101, isReprint: true }])
    )
    expect(fakeBackend.callsTo('receipts:print')).toHaveLength(0)
    expect(screen.queryByLabelText('Reprint receipt preview')).toBeNull()
  })

  it('shows only the receipt button in a store without Electronics while A4 is off (A4-18)', async () => {
    serve({ electronics: false })
    const detail = await openInvoice()

    expect(await within(detail).findByRole('button', { name: 'Reprint receipt' })).toBeTruthy()
    await waitFor(() => expect(fakeBackend.callsTo('printers:get-invoice-config')).toHaveLength(1))
    expect(within(detail).queryByRole('button', { name: /A4/i })).toBeNull()
  })
})

describe('The invoice preview sheet (A4-06)', () => {
  it('shows the banners, the buyer, the device lines and the totals of the invoice', () => {
    const voided: SaleDetail = {
      ...SALE,
      customerName: 'Meena Stores',
      voidInfo: {
        voidedAt: 1,
        voidedByUserId: 1,
        voidedByName: 'Owner',
        approvedByUserId: null,
        approvedByName: null,
        reason: 'Wrong bill'
      }
    }
    const invoice = buildInvoiceA4(
      ELECTRONICS_STORE,
      voided,
      {
        name: 'Meena Stores',
        phone: '+919876543210',
        address: '7 Temple Street\nChennai 600001',
        taxRegistrationNumber: '33AAPFU0939F1Z2'
      },
      { isReprint: true, returnWindowDays: 7 }
    )
    render(<InvoicePagePreview invoice={invoice} />)

    const page = screen.getByRole('group', { name: 'A4 invoice preview' })
    const text = page.textContent ?? ''
    expect(text).not.toContain('DUPLICATE / REPRINT')
    expect(text).toContain('VOIDED INVOICE')
    expect(text).toContain('Meena Stores')
    expect(text).toContain('7 Temple Street')
    expect(text).toContain('GSTIN: 33AAPFU0939F1Z2')
    // The fixture is a CGST and SGST sale: its place of supply is the store's own state.
    expect(text).toContain('Place of supply: Maharashtra (27)')
    expect(text).toContain('IMEI: 490154203237518')
    expect(text).toContain('Total payable')
    expect(text).toContain('Goods can be returned within 7 days')
    expect(within(page).getByRole('table', { name: 'Invoice lines' })).toBeTruthy()
  })

  it('leaves out the banners on an original invoice', () => {
    const invoice = buildInvoiceA4(ELECTRONICS_STORE, SALE, null)
    render(<InvoicePagePreview invoice={invoice} label="Plain sheet" />)
    const text = screen.getByRole('group', { name: 'Plain sheet' }).textContent ?? ''
    expect(text).not.toContain('DUPLICATE')
    expect(text).not.toContain('VOIDED')
    expect(text).toContain('Walk-in customer')
  })
})
