import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type {
  InvoicePrinterConfig,
  StoreProfile,
  SupplierListItem,
  SupplierPaymentDetail,
  SupplierStatement
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { fakeBackend, STORE } from '../test/fakeBackend'
import { tabTo } from '../test/keyboard'
import { renderApp } from '../test/renderApp'

const ELECTRONICS_STORE: StoreProfile = { ...STORE, enabledModules: ['grocery', 'electronics'] }

const SUPPLIER: SupplierListItem = {
  supplierId: 1,
  name: 'Anand Wholesale',
  contactPerson: null,
  phone: null,
  email: null,
  address: null,
  taxRegistrationNumber: null,
  paymentTermsDays: null,
  active: true,
  documentCount: 0,
  balanceMinor: 1_000_00,
  overdueMinor: 0
}

const STATEMENT: SupplierStatement = {
  supplierId: 1,
  supplierName: 'Anand Wholesale',
  from: null,
  to: '2026-10-19',
  broughtForwardMinor: 0,
  entries: [
    {
      key: 'supplier_payments:1',
      kind: 'payment',
      of: 'payment',
      occurredAt: Date.UTC(2026, 9, 10, 6, 30),
      date: '2026-10-10',
      documentNumber: 'PV000001',
      goodsReceiptId: null,
      supplierPaymentId: 1,
      method: 'cheque',
      reference: '004512',
      note: null,
      reversed: false,
      amountMinor: -500_00,
      balanceMinor: -500_00
    }
  ],
  totals: { billedMinor: 0, paidMinor: 500_00, creditedMinor: 0, otherMinor: 0 },
  closingBalanceMinor: -500_00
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
  fakeBackend.on('suppliers:list', () => ({ items: [SUPPLIER], total: 1 }))
  fakeBackend.on('suppliers:get-statement', () => STATEMENT)
  fakeBackend.on('suppliers:print-statement', () => RECEIPT_RESULT)
  fakeBackend.on('suppliers:print-payment-voucher', () => RECEIPT_RESULT)
  fakeBackend.on('suppliers:print-statement-a4', () => A4_RESULT)
  fakeBackend.on('suppliers:print-payment-voucher-a4', () => A4_RESULT)
}

async function openStatement(): Promise<HTMLElement> {
  renderApp('/suppliers')
  await userEvent.click(
    await screen.findByRole('button', { name: 'Statement for Anand Wholesale' })
  )
  const dialog = await screen.findByRole('dialog', { name: 'Statement for Anand Wholesale' })
  await within(dialog).findByRole('table', { name: 'Statement for Anand Wholesale' })
  return dialog
}

describe('A4 supplier statement and voucher on the statement window (A4-10)', () => {
  it('shows no A4 button while A4 is off in a store without Electronics (A4-18)', async () => {
    serve({ electronics: false })
    const dialog = await openStatement()

    await waitFor(() => expect(fakeBackend.callsTo('printers:get-invoice-config')).toHaveLength(1))
    expect(within(dialog).getByRole('button', { name: 'Print statement' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Print voucher PV000001' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /A4/ })).toBeNull()
  })

  it('shows the A4 buttons in a store without Electronics once A4 is on (A4-18)', async () => {
    serve({ electronics: false, invoice: A4 })
    const dialog = await openStatement()
    expect(await within(dialog).findByRole('button', { name: 'Print A4 statement' })).toBeTruthy()
  })

  it('shows no A4 button while A4 invoices are off', async () => {
    serve({ electronics: true, invoice: OFF })
    const dialog = await openStatement()

    await waitFor(() => expect(fakeBackend.callsTo('printers:get-invoice-config')).toHaveLength(1))
    expect(within(dialog).queryByRole('button', { name: /A4/ })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Print statement' })).toBeTruthy()
  })

  it('prints the statement and a voucher on A4, beside the receipt buttons', async () => {
    serve({ electronics: true, invoice: A4 })
    const dialog = await openStatement()
    expect(within(dialog).getByRole('button', { name: 'Print statement' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Print voucher PV000001' })).toBeTruthy()

    await userEvent.click(await within(dialog).findByRole('button', { name: 'Print A4 statement' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('suppliers:print-statement-a4')).toEqual([
        { supplierId: 1, to: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }
      ])
    )
    expect(await screen.findByText('Statement sent to the A4 printer.')).toBeTruthy()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Print A4 voucher PV000001' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('suppliers:print-payment-voucher-a4')).toEqual([
        { supplierPaymentId: 1 }
      ])
    )
    expect(await screen.findByText('Voucher PV000001 sent to the A4 printer.')).toBeTruthy()
    expect(fakeBackend.callsTo('suppliers:print-statement')).toHaveLength(0)
    expect(fakeBackend.callsTo('suppliers:print-payment-voucher')).toHaveLength(0)
  })

  it('says so when the voucher does not print, and lets the user try again', async () => {
    serve({ electronics: true, invoice: A4 })
    let fails = true
    fakeBackend.on('suppliers:print-payment-voucher-a4', () => {
      if (fails) throw new AppError('NOT_FOUND', 'Printer “HP LaserJet” is not available')
      return A4_RESULT
    })
    const dialog = await openStatement()

    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Print A4 voucher PV000001' })
    )
    expect(
      await screen.findByText('Could not print: Printer “HP LaserJet” is not available')
    ).toBeTruthy()
    fails = false
    await userEvent.click(within(dialog).getByRole('button', { name: 'Print A4 voucher PV000001' }))
    expect(await screen.findByText('Voucher PV000001 sent to the A4 printer.')).toBeTruthy()
  })

  it('saves the statement and a voucher as PDFs (A4-14)', async () => {
    serve({ electronics: true, invoice: A4 })
    fakeBackend.on('suppliers:print-statement-a4', () => ({ ...A4_RESULT, savedTo: '/x/s.pdf' }))
    fakeBackend.on('suppliers:print-payment-voucher-a4', () => ({
      ...A4_RESULT,
      savedTo: '/x/v.pdf'
    }))
    const dialog = await openStatement()

    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Save statement as PDF' })
    )
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Save voucher PV000001 as PDF' })
    )
    await waitFor(() => {
      expect(fakeBackend.callsTo('suppliers:print-statement-a4')).toEqual([
        { supplierId: 1, to: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), pdf: true }
      ])
      expect(fakeBackend.callsTo('suppliers:print-payment-voucher-a4')).toEqual([
        { supplierPaymentId: 1, pdf: true }
      ])
    })
    expect(await screen.findByText('Statement saved as a PDF.')).toBeTruthy()
    expect(await screen.findByText('Voucher PV000001 saved as a PDF.')).toBeTruthy()
  })

  it('has one statement button and one voucher button, on A4, when A4 is the only printer', async () => {
    serve({ electronics: true, invoice: A4_ONLY })
    const dialog = await openStatement()

    const statement = await within(dialog).findAllByRole('button', { name: 'Print statement' })
    expect(statement).toHaveLength(1)
    const voucher = within(dialog).getAllByRole('button', { name: 'Print voucher PV000001' })
    expect(voucher).toHaveLength(1)
    expect(within(dialog).queryByRole('button', { name: /A4/ })).toBeNull()

    await userEvent.click(statement[0]!)
    await userEvent.click(voucher[0]!)
    await waitFor(() => {
      expect(fakeBackend.callsTo('suppliers:print-statement-a4')).toHaveLength(1)
      expect(fakeBackend.callsTo('suppliers:print-payment-voucher-a4')).toHaveLength(1)
    })
    expect(fakeBackend.callsTo('suppliers:print-statement')).toHaveLength(0)
    expect(fakeBackend.callsTo('suppliers:print-payment-voucher')).toHaveLength(0)
  })

  it('prints with the keyboard alone', async () => {
    serve({ electronics: true, invoice: A4 })
    const user = userEvent.setup()
    const dialog = await openStatement()
    const button = await within(dialog).findByRole('button', { name: 'Print A4 statement' })

    await tabTo(user, button)
    await user.keyboard('{Enter}')

    await waitFor(() => expect(fakeBackend.callsTo('suppliers:print-statement-a4')).toHaveLength(1))
  })
})

describe('A4 voucher after a payment (A4-10)', () => {
  async function pay(invoice: InvoicePrinterConfig): Promise<void> {
    serve({ electronics: true, invoice })
    fakeBackend.on('suppliers:list-bills', () => [])
    fakeBackend.on('suppliers:record-payment', () => ({
      payment: { supplierPaymentId: 4, paymentNumber: 'PV000004' } as SupplierPaymentDetail,
      balanceMinor: 0
    }))
    renderApp('/suppliers')
    await userEvent.click(await screen.findByRole('button', { name: 'Pay Anand Wholesale' }))
    const dialog = await screen.findByRole('dialog', { name: 'Pay Anand Wholesale' })
    await within(dialog).findByText(/No unpaid bills/)
    await userEvent.type(within(dialog).getByLabelText(/Amount paid/), '500')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record payment' }))
    await screen.findByText(/Payment PV000004 of ₹500.00/)
  }

  it('prints the voucher on the receipt printer when A4 is not the only printer', async () => {
    await pay(A4)
    await waitFor(() =>
      expect(fakeBackend.callsTo('suppliers:print-payment-voucher')).toHaveLength(1)
    )
    expect(fakeBackend.callsTo('suppliers:print-payment-voucher-a4')).toHaveLength(0)
  })

  it('prints the voucher on A4 when A4 is the only printer', async () => {
    await pay(A4_ONLY)
    await waitFor(() =>
      expect(fakeBackend.callsTo('suppliers:print-payment-voucher-a4')).toEqual([
        { supplierPaymentId: 4 }
      ])
    )
    expect(fakeBackend.callsTo('suppliers:print-payment-voucher')).toHaveLength(0)
  })
})
