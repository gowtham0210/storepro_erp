import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { CustomerListItem, InvoicePrinterConfig, StoreProfile } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { fakeBackend, STORE } from '../test/fakeBackend'
import { tabTo } from '../test/keyboard'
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
  fakeBackend.on('customers:list-repayments', () => ({ total: 0, items: [] }))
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
  fakeBackend.on('customers:print-statement', () => ({
    printed: true,
    printerName: null,
    printMode: 'driver',
    paperWidthMm: 80,
    escPosByteLength: null
  }))
}

async function openAccount(): Promise<HTMLElement> {
  renderApp('/customers')
  await userEvent.click(await screen.findByRole('button', { name: 'Account for Ravi Kumar' }))
  const dialog = await screen.findByRole('dialog', { name: 'Account for Ravi Kumar' })
  await within(dialog).findByRole('table', { name: 'Account statement for Ravi Kumar' })
  return dialog
}

describe('A4 customer statement on the account window (A4-09)', () => {
  it('shows no A4 button while A4 is off in a store without Electronics (A4-18)', async () => {
    serve({ electronics: false })
    const dialog = await openAccount()

    await waitFor(() => expect(fakeBackend.callsTo('printers:get-invoice-config')).toHaveLength(1))
    expect(within(dialog).getByRole('button', { name: 'Print statement' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /A4/ })).toBeNull()
  })

  it('shows the A4 button in a store without Electronics once A4 is switched on (A4-18)', async () => {
    serve({ electronics: false, invoice: A4 })
    const dialog = await openAccount()
    expect(await within(dialog).findByRole('button', { name: 'Print A4 statement' })).toBeTruthy()
  })

  it('shows no A4 button while A4 invoices are off', async () => {
    serve({ electronics: true, invoice: OFF })
    const dialog = await openAccount()

    await waitFor(() => expect(fakeBackend.callsTo('printers:get-invoice-config')).toHaveLength(1))
    expect(within(dialog).getByRole('button', { name: 'Print statement' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /A4/ })).toBeNull()
  })

  it('prints the statement on A4 for the dates on screen, beside the receipt-printer one', async () => {
    serve({ electronics: true, invoice: A4 })
    fakeBackend.on('customers:print-statement-a4', () => ({
      printed: true,
      printerName: 'HP LaserJet',
      paperSize: 'A4'
    }))
    const dialog = await openAccount()
    expect(within(dialog).getByRole('button', { name: 'Print statement' })).toBeTruthy()

    await userEvent.click(await within(dialog).findByRole('button', { name: 'Print A4 statement' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('customers:print-statement-a4')).toEqual([
        { customerId: 2, to: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }
      ])
    )
    expect(await screen.findByText('Statement sent to the A4 printer.')).toBeTruthy()
    expect(fakeBackend.callsTo('customers:print-statement')).toHaveLength(0)
  })

  it('saves the statement as a PDF for the dates on screen (A4-14)', async () => {
    serve({ electronics: true, invoice: A4 })
    fakeBackend.on('customers:print-statement-a4', () => ({
      printed: true,
      printerName: 'Save as PDF',
      paperSize: 'A4',
      savedTo: '/x/s.pdf'
    }))
    const dialog = await openAccount()
    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Save statement as PDF' })
    )
    await waitFor(() =>
      expect(fakeBackend.callsTo('customers:print-statement-a4')).toEqual([
        { customerId: 2, to: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), pdf: true }
      ])
    )
    expect(await screen.findByText('Statement saved as a PDF.')).toBeTruthy()
  })

  it('says so when the statement does not print, and leaves the button ready', async () => {
    serve({ electronics: true, invoice: A4 })
    fakeBackend.on('customers:print-statement-a4', () => {
      throw new AppError('NOT_FOUND', 'Printer “HP LaserJet” is not available on this computer')
    })
    const dialog = await openAccount()

    await userEvent.click(await within(dialog).findByRole('button', { name: 'Print A4 statement' }))

    expect(
      await screen.findByText(/Could not print: Printer “HP LaserJet” is not available/)
    ).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Print A4 statement' })).toBeTruthy()
  })

  it('has one Print statement button, on A4, when A4 is the only printer', async () => {
    serve({ electronics: true, invoice: A4_ONLY })
    fakeBackend.on('customers:print-statement-a4', () => ({
      printed: true,
      printerName: 'HP LaserJet',
      paperSize: 'A4'
    }))
    const dialog = await openAccount()

    const buttons = await within(dialog).findAllByRole('button', { name: 'Print statement' })
    expect(buttons).toHaveLength(1)
    expect(within(dialog).queryByRole('button', { name: 'Print A4 statement' })).toBeNull()

    await userEvent.click(buttons[0]!)
    await waitFor(() => expect(fakeBackend.callsTo('customers:print-statement-a4')).toHaveLength(1))
    expect(fakeBackend.callsTo('customers:print-statement')).toHaveLength(0)
  })

  it('prints with the keyboard alone', async () => {
    serve({ electronics: true, invoice: A4 })
    const user = userEvent.setup()
    const dialog = await openAccount()
    const button = await within(dialog).findByRole('button', { name: 'Print A4 statement' })

    await tabTo(user, button)
    await user.keyboard('{Enter}')

    await waitFor(() => expect(fakeBackend.callsTo('customers:print-statement-a4')).toHaveLength(1))
  })
})
