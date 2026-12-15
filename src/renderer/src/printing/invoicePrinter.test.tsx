import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { InvoicePrinterConfig } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { fakeBackend, STORE, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const OFF: InvoicePrinterConfig = {
  enabled: false,
  printerName: null,
  paperSize: 'A4',
  onlyPrinter: false,
  autoPrintAfterCheckout: 'none'
}

function serve(options: { electronics: boolean; config?: InvoicePrinterConfig }): void {
  if (options.electronics) {
    fakeBackend.on('store:get-profile', () => ({
      ...STORE,
      enabledModules: ['grocery', 'electronics']
    }))
  }
  fakeBackend.on('printers:list', () => [
    { name: 'HP LaserJet', displayName: 'HP LaserJet Pro', isDefault: false },
    { name: 'EPSON-TM-T82', displayName: 'Epson TM-T82 Thermal', isDefault: true }
  ])
  fakeBackend.on('printers:get-invoice-config', () => options.config ?? OFF)
  fakeBackend.on('printers:set-invoice-config', (input) => input)
}

/** Opens Settings and waits until the invoice printer form has loaded. */
async function openSettings(): Promise<void> {
  renderApp('/settings')
  await screen.findByRole('heading', { name: 'Invoice printer (A4)' })
  await screen.findByLabelText('Invoice printer')
}

describe('Invoice printer settings card (A4-02)', () => {
  it('is shown in a store without the Electronics module too (A4-18)', async () => {
    serve({ electronics: false })
    renderApp('/settings')

    expect(await screen.findByRole('heading', { name: 'Receipt printer' })).toBeTruthy()
    expect(await screen.findByRole('heading', { name: 'Invoice printer (A4)' })).toBeTruthy()
    await waitFor(() => expect(fakeBackend.callsTo('printers:get-invoice-config')).toHaveLength(1))
  })

  it('sits beside the receipt printer card and leaves it alone', async () => {
    serve({ electronics: true })
    await openSettings()
    await screen.findByRole('button', { name: 'Save printer settings' })
    // Both cards are on the page, each with its own save button and test print.
    expect(screen.getByRole('button', { name: 'Save printer settings' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Test print' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save invoice printer settings' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Test invoice print' })).toBeTruthy()
  })

  it('saves a chosen printer with A4 invoices switched on', async () => {
    serve({ electronics: true })
    await openSettings()

    await userEvent.selectOptions(screen.getByLabelText('Invoice printer'), 'HP LaserJet')
    await userEvent.click(screen.getByLabelText(/Print A4 invoices/i))
    await userEvent.click(screen.getByRole('button', { name: 'Save invoice printer settings' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('printers:set-invoice-config').at(-1)).toEqual({
        enabled: true,
        printerName: 'HP LaserJet',
        paperSize: 'A4',
        onlyPrinter: false,
        autoPrintAfterCheckout: 'none'
      })
    )
  })

  it('saves A5 sideways paper and the number of copies (A4-17)', async () => {
    serve({ electronics: true })
    await openSettings()

    await userEvent.selectOptions(screen.getByLabelText('Invoice printer'), 'HP LaserJet')
    await userEvent.click(screen.getByLabelText(/Print A4 invoices/i))
    await userEvent.selectOptions(screen.getByLabelText('Paper size'), 'A5')
    await userEvent.selectOptions(screen.getByLabelText('Copies of a new invoice'), '3')
    await userEvent.click(screen.getByRole('button', { name: 'Save invoice printer settings' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('printers:set-invoice-config').at(-1)).toEqual({
        enabled: true,
        printerName: 'HP LaserJet',
        paperSize: 'A5',
        copies: 3,
        onlyPrinter: false,
        autoPrintAfterCheckout: 'none'
      })
    )
  })

  it('shows one copy when none is saved, and the saved paper size', async () => {
    serve({
      electronics: true,
      config: { ...OFF, enabled: true, printerName: 'HP LaserJet', paperSize: 'A5', copies: 2 }
    })
    await openSettings()

    expect((screen.getByLabelText('Paper size') as HTMLSelectElement).value).toBe('A5')
    expect((screen.getByLabelText('Copies of a new invoice') as HTMLSelectElement).value).toBe('2')
  })

  it('will not switch on without a printer, and says why', async () => {
    serve({ electronics: true })
    await openSettings()

    await userEvent.click(screen.getByLabelText(/Print A4 invoices/i))
    await userEvent.click(screen.getByRole('button', { name: 'Save invoice printer settings' }))

    expect(
      await screen.findByText('Choose the invoice printer before you switch A4 invoices on')
    ).toBeTruthy()
    expect(fakeBackend.callsTo('printers:set-invoice-config')).toHaveLength(0)
  })

  it('makes checkout always print the invoice when it is the only printer', async () => {
    serve({
      electronics: true,
      config: { ...OFF, enabled: true, printerName: 'HP LaserJet' }
    })
    await openSettings()

    const auto = screen.getByLabelText(/Automatically print the invoice after checkout/i)
    expect((auto as HTMLInputElement).checked).toBe(false)

    await userEvent.click(screen.getByLabelText(/This is my only printer/i))

    expect((auto as HTMLInputElement).checked).toBe(true)
    expect((auto as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText(/the cash\s+drawer belongs to the receipt printer/i)).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Save invoice printer settings' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('printers:set-invoice-config').at(-1)).toMatchObject({
        onlyPrinter: true,
        autoPrintAfterCheckout: 'invoice'
      })
    )
  })

  it('switching A4 invoices off clears "only printer" and auto-print', async () => {
    serve({
      electronics: true,
      config: {
        enabled: true,
        printerName: 'HP LaserJet',
        paperSize: 'A4',
        onlyPrinter: true,
        autoPrintAfterCheckout: 'invoice'
      }
    })
    await openSettings()

    await userEvent.click(screen.getByLabelText(/Print A4 invoices/i))
    await userEvent.click(screen.getByRole('button', { name: 'Save invoice printer settings' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('printers:set-invoice-config').at(-1)).toEqual({
        enabled: false,
        printerName: 'HP LaserJet',
        paperSize: 'A4',
        onlyPrinter: false,
        autoPrintAfterCheckout: 'none'
      })
    )
  })

  it('sends a test page, and shows the reason when printing fails', async () => {
    serve({
      electronics: true,
      config: { ...OFF, enabled: true, printerName: 'HP LaserJet' }
    })
    await openSettings()

    await userEvent.click(screen.getByRole('button', { name: 'Test invoice print' }))
    await waitFor(() => expect(fakeBackend.callsTo('printers:test-invoice-print')).toHaveLength(1))

    fakeBackend.on('printers:test-invoice-print', () => {
      throw new AppError('NOT_FOUND', 'Printer “HP LaserJet” is not available on this computer')
    })
    await userEvent.click(screen.getByRole('button', { name: 'Test invoice print' }))
    expect(await screen.findByText(/Printer “HP LaserJet” is not available/)).toBeTruthy()
  })

  it('cannot test print until a printer has been saved', async () => {
    serve({ electronics: true })
    await openSettings()

    const test = screen.getByRole('button', { name: 'Test invoice print' }) as HTMLButtonElement
    expect(test.disabled).toBe(true)
  })

  it('shows the settings read-only to someone who cannot edit settings', async () => {
    serve({ electronics: true, config: { ...OFF, enabled: true, printerName: 'HP LaserJet' } })
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('manager') }
    await openSettings()
    expect(screen.queryByRole('button', { name: 'Save invoice printer settings' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Test invoice print' })).toBeNull()
    // The form is inside a disabled group, so the printer choice cannot be changed.
    expect(screen.getByLabelText('Invoice printer').matches(':disabled')).toBe(true)
  })

  describe('Terms and signature (A4-20)', () => {
    const EMPTY = {
      titles: { invoice: '', estimate: '', sale_order: '', delivery_challan: '' },
      terms: { invoice: '', estimate: '', sale_order: '', delivery_challan: '' },
      signatoryTitle: '',
      signatureImage: null,
      upiId: ''
    }

    it('saves the terms and the title the shop types', async () => {
      serve({ electronics: true })
      fakeBackend.on('printers:get-a4-extras', () => EMPTY)
      fakeBackend.on('printers:set-a4-extras', (input) => input)
      await openSettings()

      await userEvent.type(
        await screen.findByLabelText('Invoice terms'),
        'No returns after 7 days.'
      )
      await userEvent.type(screen.getByLabelText('Signatory title'), 'Manager')
      await userEvent.click(screen.getByRole('button', { name: /Save terms and signature/ }))

      await waitFor(() => expect(fakeBackend.callsTo('printers:set-a4-extras')).toHaveLength(1))
      expect(fakeBackend.callsTo('printers:set-a4-extras')[0]).toMatchObject({
        terms: { invoice: 'No returns after 7 days.' },
        signatoryTitle: 'Manager'
      })
    })

    it('refuses a signature file that is not a PNG or JPEG', async () => {
      serve({ electronics: true })
      fakeBackend.on('printers:get-a4-extras', () => EMPTY)
      await openSettings()
      await screen.findByLabelText('Invoice terms')

      await userEvent.upload(
        screen.getByLabelText('Choose a signature picture'),
        new File(['x'], 'sign.gif', { type: 'image/gif' }),
        { applyAccept: false }
      )

      expect(await screen.findByText('Choose a PNG or JPEG picture.')).toBeTruthy()
    })
  })

  describe('Store logo (A4-16)', () => {
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB'

    function pick(file: File): Promise<void> {
      return userEvent.upload(screen.getByLabelText('Choose a logo picture'), file, {
        applyAccept: false
      })
    }

    it('shows that there is no logo yet', async () => {
      serve({ electronics: true })
      fakeBackend.on('invoices:get-logo', () => ({ dataUrl: null }))
      await openSettings()

      expect(await screen.findByText('No logo yet.')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Remove logo' })).toBeNull()
    })

    it('saves a chosen PNG', async () => {
      serve({ electronics: true })
      fakeBackend.on('invoices:get-logo', () => ({ dataUrl: null }))
      fakeBackend.on('invoices:set-logo', (input) => input)
      await openSettings()
      await screen.findByText('No logo yet.')

      await pick(new File(['x'], 'logo.png', { type: 'image/png' }))

      await waitFor(() => expect(fakeBackend.callsTo('invoices:set-logo')).toHaveLength(1))
      expect(fakeBackend.callsTo('invoices:set-logo')[0]).toMatchObject({
        dataUrl: expect.stringMatching(/^data:image\/png;base64,/)
      })
      expect(await screen.findByAltText('Store logo')).toBeTruthy()
    })

    it('refuses a file that is not a PNG or JPEG, and a file that is too big', async () => {
      serve({ electronics: true })
      fakeBackend.on('invoices:get-logo', () => ({ dataUrl: null }))
      await openSettings()
      await screen.findByText('No logo yet.')

      await pick(new File(['x'], 'logo.gif', { type: 'image/gif' }))
      expect(await screen.findByText('Choose a PNG or JPEG picture.')).toBeTruthy()

      await pick(new File([new Uint8Array(200 * 1024)], 'big.png', { type: 'image/png' }))
      expect(await screen.findByText(/too big/)).toBeTruthy()
      expect(fakeBackend.callsTo('invoices:set-logo')).toHaveLength(0)
    })

    it('removes the saved logo', async () => {
      serve({ electronics: true })
      fakeBackend.on('invoices:get-logo', () => ({ dataUrl: PNG }))
      fakeBackend.on('invoices:set-logo', (input) => input)
      await openSettings()

      await userEvent.click(await screen.findByRole('button', { name: 'Remove logo' }))

      await waitFor(() =>
        expect(fakeBackend.callsTo('invoices:set-logo').at(-1)).toEqual({ dataUrl: null })
      )
      expect(await screen.findByText('No logo yet.')).toBeTruthy()
    })
  })
})
