import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type {
  CustomerListItem,
  CustomerReceipt,
  CustomerReceiptDetail,
  InvoicePrinterConfig,
  StoreProfile
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { fakeBackend, STORE } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const ELECTRONICS_STORE: StoreProfile = { ...STORE, enabledModules: ['grocery', 'electronics'] }

const RAVI: CustomerListItem = {
  customerId: 2,
  name: 'Ravi Kumar',
  phone: null,
  email: null,
  address: null,
  taxRegistrationNumber: null,
  active: true,
  allowCredit: true,
  creditLimitMinor: 5_000_00,
  saleCount: 0,
  lastPurchaseAt: null,
  priceListId: null,
  priceListName: null,
  balanceMinor: 500_00,
  overdueMinor: 0
}

const REPAYMENT: CustomerReceipt = {
  customerReceiptId: 4,
  receiptNumber: 'RCP000004',
  customerId: 2,
  customerName: 'Ravi Kumar',
  receivedAt: Date.UTC(2026, 9, 15, 6, 30),
  receivedOn: '2026-10-15',
  paymentMethodId: 2,
  methodName: 'UPI',
  methodKind: 'upi',
  amountMinor: 500_00,
  reference: 'UPI-1',
  note: null,
  recordedAt: Date.UTC(2026, 9, 15, 6, 30),
  recordedByName: 'Ravi Kumar',
  allocatedMinor: 0,
  reversed: false
}

const OFF: InvoicePrinterConfig = {
  enabled: false,
  printerName: null,
  paperSize: 'A4',
  onlyPrinter: false,
  autoPrintAfterCheckout: 'none'
}
const A4: InvoicePrinterConfig = { ...OFF, enabled: true, printerName: 'HP LaserJet' }
const A4_ONLY: InvoicePrinterConfig = { ...A4, onlyPrinter: true }

const A4_RESULT = { printed: true, printerName: 'HP LaserJet', paperSize: 'A4' } as const
const RECEIPT_RESULT = {
  printed: true,
  printerName: null,
  printMode: 'driver',
  paperWidthMm: 80,
  escPosByteLength: null
} as const

function serve(options: { electronics: boolean; invoice?: InvoicePrinterConfig }): void {
  // The setting is read in every store (A4-18); until it is switched on nothing is shown.
  fakeBackend.on('printers:get-invoice-config', () => options.invoice ?? OFF)
  if (options.electronics) {
    fakeBackend.on('store:get-profile', () => ELECTRONICS_STORE)
    fakeBackend.on('serials:tracked-variants', () => [])
  }
  fakeBackend.on('customers:list', () => ({ items: [RAVI], total: 1 }))
  fakeBackend.on('credit:get-settings', () => ({ defaultLimitMinor: 2_000_00, overdueDays: 30 }))
  fakeBackend.on('customers:get-credit-status', () => ({
    customerId: 2,
    allowCredit: true,
    limitMinor: 5_000_00,
    usesDefaultLimit: false,
    balanceMinor: 500_00,
    availableMinor: 4_500_00
  }))
  fakeBackend.on('customers:list-invoices', () => [])
  fakeBackend.on('customers:list-repayments', () => ({ total: 1, items: [REPAYMENT] }))
  fakeBackend.on('customers:get-statement', () => ({
    customerId: 2,
    customerName: 'Ravi Kumar',
    from: null,
    to: '2026-10-19',
    broughtForwardMinor: 0,
    entries: [],
    totals: { soldMinor: 0, refundedMinor: 0, repaidMinor: 0, otherMinor: 0 },
    closingBalanceMinor: 0
  }))
  fakeBackend.on('customers:print-repayment-receipt', () => RECEIPT_RESULT)
  fakeBackend.on('customers:print-repayment-receipt-a4', () => A4_RESULT)
}

async function openAccount(): Promise<HTMLElement> {
  renderApp('/customers')
  await userEvent.click(await screen.findByRole('button', { name: 'Account for Ravi Kumar' }))
  const dialog = await screen.findByRole('dialog', { name: 'Account for Ravi Kumar' })
  await within(dialog).findByRole('button', { name: 'Print receipt RCP000004' })
  return dialog
}

describe('A4 repayment receipt on the account window', () => {
  it('shows no A4 button while A4 is off in a store without Electronics (A4-18)', async () => {
    serve({ electronics: false })
    const dialog = await openAccount()
    await waitFor(() => expect(fakeBackend.callsTo('printers:get-invoice-config')).toHaveLength(1))
    expect(within(dialog).queryByRole('button', { name: /A4/ })).toBeNull()
  })

  it('shows the A4 receipt button in a store without Electronics once A4 is on (A4-18)', async () => {
    serve({ electronics: false, invoice: A4 })
    const dialog = await openAccount()
    expect(
      await within(dialog).findByRole('button', { name: 'Print A4 receipt RCP000004' })
    ).toBeTruthy()
  })

  it('prints a receipt on A4 beside the receipt-printer button, and says when it fails', async () => {
    serve({ electronics: true, invoice: A4 })
    let fails = true
    fakeBackend.on('customers:print-repayment-receipt-a4', () => {
      if (fails) throw new AppError('NOT_FOUND', 'Printer “HP LaserJet” is not available')
      return A4_RESULT
    })
    const dialog = await openAccount()

    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Print A4 receipt RCP000004' })
    )
    expect(
      await screen.findByText('Could not print: Printer “HP LaserJet” is not available')
    ).toBeTruthy()
    fails = false
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Print A4 receipt RCP000004' })
    )
    expect(await screen.findByText('Receipt RCP000004 sent to the A4 printer.')).toBeTruthy()
    expect(fakeBackend.callsTo('customers:print-repayment-receipt-a4').at(-1)).toEqual({
      customerReceiptId: 4
    })
    expect(fakeBackend.callsTo('customers:print-repayment-receipt')).toHaveLength(0)
  })

  it('saves a receipt as a PDF, and says nothing when the save window is closed (A4-14)', async () => {
    serve({ electronics: true, invoice: A4 })
    let closed = true
    fakeBackend.on('customers:print-repayment-receipt-a4', () =>
      closed
        ? { printed: false, printerName: 'Save as PDF', paperSize: 'A4', savedTo: null }
        : { printed: true, printerName: 'Save as PDF', paperSize: 'A4', savedTo: '/x/r.pdf' }
    )
    const dialog = await openAccount()
    const button = await within(dialog).findByRole('button', {
      name: 'Save receipt RCP000004 as PDF'
    })

    await userEvent.click(button)
    await waitFor(() =>
      expect(fakeBackend.callsTo('customers:print-repayment-receipt-a4')).toEqual([
        { customerReceiptId: 4, pdf: true }
      ])
    )
    expect(screen.queryByText(/saved as a PDF/)).toBeNull()
    closed = false
    await userEvent.click(button)
    expect(await screen.findByText('Receipt RCP000004 saved as a PDF.')).toBeTruthy()
  })

  it('has one receipt button, on A4, when A4 is the only printer', async () => {
    serve({ electronics: true, invoice: A4_ONLY })
    const dialog = await openAccount()
    const button = await within(dialog).findByRole('button', { name: 'Print receipt RCP000004' })
    expect(within(dialog).queryByRole('button', { name: /A4/ })).toBeNull()

    await userEvent.click(button)
    await waitFor(() =>
      expect(fakeBackend.callsTo('customers:print-repayment-receipt-a4')).toHaveLength(1)
    )
    expect(fakeBackend.callsTo('customers:print-repayment-receipt')).toHaveLength(0)
  })
})

describe('A4 receipt after collecting a payment', () => {
  async function collect(invoice: InvoicePrinterConfig): Promise<void> {
    serve({ electronics: true, invoice })
    fakeBackend.on('customers:record-repayment', (input) => ({
      receipt: {
        ...REPAYMENT,
        customerReceiptId: 5,
        receiptNumber: 'RCP000005',
        amountMinor: input.amountMinor,
        allocations: [],
        reversal: null
      } satisfies CustomerReceiptDetail,
      balanceMinor: 0
    }))
    renderApp('/customers')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Collect payment from Ravi Kumar' })
    )
    const dialog = await screen.findByRole('dialog', { name: 'Collect payment from Ravi Kumar' })
    await userEvent.type(await within(dialog).findByLabelText(/Amount received/), '100')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record repayment' }))
    await screen.findByText(/Repayment RCP000005 of ₹100.00/)
  }

  it('prints the receipt on the receipt printer when A4 is not the only printer', async () => {
    await collect(A4)
    await waitFor(() =>
      expect(fakeBackend.callsTo('customers:print-repayment-receipt')).toHaveLength(1)
    )
    expect(fakeBackend.callsTo('customers:print-repayment-receipt-a4')).toHaveLength(0)
  })

  it('prints the receipt on A4 when A4 is the only printer', async () => {
    await collect(A4_ONLY)
    await waitFor(() =>
      expect(fakeBackend.callsTo('customers:print-repayment-receipt-a4')).toEqual([
        { customerReceiptId: 5 }
      ])
    )
    expect(fakeBackend.callsTo('customers:print-repayment-receipt')).toHaveLength(0)
  })
})
