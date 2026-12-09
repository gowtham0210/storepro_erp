import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { SerialLookupDevice, WarrantyClaim, WarrantyClaimSummary } from '@shared/ipc/contract'
import { fakeBackend, STORE } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const DAY_MS = 24 * 60 * 60 * 1000

const SOLD: SerialLookupDevice = {
  serialUnitId: 7,
  productName: 'Phone X',
  variantName: null,
  sku: 'PHONE-X',
  serialPrimary: '490154203237518',
  serialSecondary: null,
  isPlaceholder: false,
  status: 'SOLD',
  statusAt: Date.UTC(2026, 11, 7, 6, 0),
  sale: {
    saleId: 3,
    invoiceNumber: 'INV000003',
    soldAt: Date.UTC(2026, 11, 7, 6, 0),
    customerName: 'Meena Stores',
    customerPhone: '+91 98765 43210'
  },
  warranty: { state: 'in_warranty', months: 12, endsOn: '2027-12-07', note: null },
  history: []
}

function claim(overrides: Partial<WarrantyClaim> = {}): WarrantyClaim {
  return {
    claimId: 11,
    claimNumber: 'WCL000001',
    status: 'OPEN',
    statusAt: Date.now() - 3 * DAY_MS,
    serialUnitId: 7,
    productName: 'Phone X',
    variantName: null,
    serialPrimary: '490154203237518',
    serialSecondary: null,
    saleId: 3,
    invoiceNumber: 'INV000003',
    customerName: 'Meena Stores',
    customerPhone: '+91 98765 43210',
    problem: 'Does not charge',
    outOfWarranty: false,
    reason: null,
    openedAt: Date.now() - 3 * DAY_MS,
    openedByUserName: 'Ravi Kumar',
    approvedByUserName: null,
    steps: [],
    ...overrides
  }
}

function summary(c: WarrantyClaim): WarrantyClaimSummary {
  const { steps: _steps, ...rest } = c
  return rest
}

function open(path = '/serials'): void {
  fakeBackend.on('store:get-profile', () => ({
    ...STORE,
    enabledModules: ['grocery', 'electronics']
  }))
  renderApp(path)
}

async function findDevice(): Promise<HTMLElement> {
  await userEvent.type(await screen.findByLabelText(/Serial, IMEI, invoice/), '490154203237518')
  return screen.findByTestId('device-card')
}

describe('warranty claim screens (M25-15)', () => {
  it('opens a claim from the device card, then shows it', async () => {
    fakeBackend.on('serials:lookup', () => ({ devices: [SOLD], truncated: false }))
    fakeBackend.on('warranty:open', () => claim())
    fakeBackend.on('warranty:get', () => claim())
    open()
    const card = await findDevice()
    await userEvent.click(within(card).getByRole('button', { name: 'Open warranty claim' }))
    const dialog = await screen.findByRole('dialog', { name: 'Open a warranty claim' })
    // In warranty: no reason is asked for.
    expect(within(dialog).queryByLabelText(/Reason/)).toBeNull()
    await userEvent.type(within(dialog).getByLabelText(/Problem/), 'Does not charge')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Open claim' }))

    await waitFor(() => expect(fakeBackend.callsTo('warranty:open')).toHaveLength(1))
    expect(fakeBackend.callsTo('warranty:open')[0]).toEqual({
      serialUnitId: 7,
      problem: 'Does not charge',
      requestKey: expect.any(String)
    })
    const details = await screen.findByRole('dialog', { name: 'Warranty claim WCL000001' })
    expect(details.textContent).toContain('Does not charge')
    expect(details.textContent).toContain('Open for 3 days')
    expect(within(details).getByRole('button', { name: 'Send to service centre' })).toBeTruthy()
  })

  it('asks for a reason on a device out of warranty', async () => {
    fakeBackend.on('serials:lookup', () => ({
      devices: [
        { ...SOLD, warranty: { state: 'expired', months: 12, endsOn: '2026-01-01', note: null } }
      ],
      truncated: false
    }))
    fakeBackend.on('warranty:open', () => claim({ outOfWarranty: true, reason: 'Good customer' }))
    fakeBackend.on('warranty:get', () => claim({ outOfWarranty: true, reason: 'Good customer' }))
    open()
    const card = await findDevice()
    await userEvent.click(within(card).getByRole('button', { name: 'Open warranty claim' }))
    const dialog = await screen.findByRole('dialog', { name: 'Open a warranty claim' })
    expect(dialog.textContent).toContain('The warranty on this device has ended')
    await userEvent.type(within(dialog).getByLabelText(/Problem/), 'Screen cracked')
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Good customer')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Open claim' }))
    await waitFor(() => expect(fakeBackend.callsTo('warranty:open')).toHaveLength(1))
    expect(fakeBackend.callsTo('warranty:open')[0]).toEqual(
      expect.objectContaining({ problem: 'Screen cracked', reason: 'Good customer' })
    )
    const details = await screen.findByRole('dialog', { name: 'Warranty claim WCL000001' })
    expect(within(details).getByText('Out of warranty')).toBeTruthy()
  })

  it('shows the claims of a device on its card, and no second claim while one is open', async () => {
    fakeBackend.on('serials:lookup', () => ({ devices: [SOLD], truncated: false }))
    fakeBackend.on('warranty:list', () => ({ items: [summary(claim())], total: 1 }))
    open()
    const card = await findDevice()
    const list = await within(card).findByRole('list', { name: 'Warranty claims for this device' })
    expect(list.textContent).toContain('WCL000001')
    expect(list.textContent).toContain('Open')
    expect(within(card).queryByRole('button', { name: 'Open warranty claim' })).toBeNull()
    expect(fakeBackend.callsTo('warranty:list')).toContainEqual({ serialUnitId: 7, limit: 20 })
  })

  it('says which device a replacement came in place of', async () => {
    const replacement: SerialLookupDevice = {
      ...SOLD,
      serialUnitId: 9,
      serialPrimary: '356938035643809'
    }
    fakeBackend.on('serials:lookup', () => ({ devices: [replacement], truncated: false }))
    fakeBackend.on('warranty:list', () => ({
      items: [summary(claim({ status: 'HANDED_BACK' }))],
      total: 1
    }))
    open()
    const card = await findDevice()
    const list = await within(card).findByRole('list', { name: 'Warranty claims for this device' })
    expect(list.textContent).toContain('This device replaced 490154203237518')
    // The replacement is the customer's now and may have its own claim.
    expect(within(card).getByRole('button', { name: 'Open warranty claim' })).toBeTruthy()
  })

  it('lists the claims not finished, filters by status, and opens one', async () => {
    fakeBackend.on('warranty:list', () => ({ items: [summary(claim())], total: 1 }))
    fakeBackend.on('warranty:get', () => claim())
    open('/serials?tab=claims')
    const table = await screen.findByRole('table', { name: 'Warranty claims' })
    await within(table).findByText('WCL000001')
    expect(table.textContent).toContain('Meena Stores')
    expect(table.textContent).toContain('3 days')
    expect(fakeBackend.callsTo('warranty:list')[0]).toEqual({
      status: 'unfinished',
      offset: 0,
      limit: 50
    })

    await userEvent.selectOptions(screen.getByLabelText('Show'), 'With the service centre')
    await waitFor(() =>
      expect(fakeBackend.callsTo('warranty:list').at(-1)).toEqual({
        status: 'SENT',
        offset: 0,
        limit: 50
      })
    )

    await userEvent.click(await within(table).findByText('WCL000001'))
    expect(await screen.findByRole('dialog', { name: 'Warranty claim WCL000001' })).toBeTruthy()
  })

  it('sends a claim to the service centre, with its name required', async () => {
    fakeBackend.on('warranty:get', () => claim())
    fakeBackend.on('warranty:list', () => ({ items: [summary(claim())], total: 1 }))
    fakeBackend.on('warranty:send', () => claim({ status: 'SENT' }))
    open('/serials?tab=claims')
    await userEvent.click(await screen.findByText('WCL000001'))
    const dialog = await screen.findByRole('dialog', { name: 'Warranty claim WCL000001' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send to service centre' }))
    const form = within(dialog).getByRole('form', { name: 'Send to service centre' })
    await userEvent.type(within(form).getByLabelText(/Service centre/), 'Brand care, MG Road')
    await userEvent.click(within(form).getByRole('button', { name: 'Send to service centre' }))
    await waitFor(() => expect(fakeBackend.callsTo('warranty:send')).toHaveLength(1))
    expect(fakeBackend.callsTo('warranty:send')[0]).toEqual({
      claimId: 11,
      serviceCentre: 'Brand care, MG Road'
    })
  })

  it('records a new device from the service centre, keeping the old end date unless one is typed', async () => {
    const sent = claim({
      status: 'SENT',
      steps: [
        {
          stepId: 1,
          type: 'SENT',
          occurredAt: Date.now() - DAY_MS,
          byUserName: 'Ravi Kumar',
          approvedByUserName: null,
          serviceCentre: 'Brand care',
          replacementSerialUnitId: null,
          replacementSerial: null,
          warrantyEndsOn: null,
          note: null
        }
      ]
    })
    fakeBackend.on('warranty:get', () => sent)
    fakeBackend.on('warranty:list', () => ({ items: [summary(sent)], total: 1 }))
    fakeBackend.on('warranty:replace', () => ({ ...sent, status: 'REPLACED' }))
    open('/serials?tab=claims')
    await userEvent.click(await screen.findByText('WCL000001'))
    const dialog = await screen.findByRole('dialog', { name: 'Warranty claim WCL000001' })
    expect(dialog.textContent).toContain('Sent to the service centre (Brand care)')
    expect(within(dialog).queryByRole('button', { name: 'Send to service centre' })).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record a new device' }))
    const form = within(dialog).getByRole('form', { name: 'Record a new device' })
    await userEvent.type(within(form).getByLabelText(/New serial number/), '356938035643809')
    await userEvent.click(within(form).getByRole('button', { name: 'Record a new device' }))
    await waitFor(() => expect(fakeBackend.callsTo('warranty:replace')).toHaveLength(1))
    expect(fakeBackend.callsTo('warranty:replace')[0]).toEqual({
      claimId: 11,
      serialPrimary: '356938035643809',
      serialSecondary: null
    })
  })

  it('needs a reason to reject, shown next to the field', async () => {
    fakeBackend.on('warranty:get', () => claim())
    fakeBackend.on('warranty:list', () => ({ items: [summary(claim())], total: 1 }))
    open('/serials?tab=claims')
    await userEvent.click(await screen.findByText('WCL000001'))
    const dialog = await screen.findByRole('dialog', { name: 'Warranty claim WCL000001' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reject claim' }))
    const form = within(dialog).getByRole('form', { name: 'Reject claim' })
    expect(within(form).getByLabelText(/Why is it rejected/)).toHaveProperty('required', false)
    expect(
      within(form)
        .getByLabelText(/Why is it rejected/)
        .getAttribute('aria-required')
    ).toBe('true')
  })

  it('can be used with the keyboard alone: open a claim from the card', async () => {
    fakeBackend.on('serials:lookup', () => ({ devices: [SOLD], truncated: false }))
    fakeBackend.on('warranty:open', () => claim())
    fakeBackend.on('warranty:get', () => claim())
    open()
    await findDevice()
    const button = screen.getByRole('button', { name: 'Open warranty claim' })
    for (let i = 0; i < 20 && document.activeElement !== button; i++) await userEvent.tab()
    expect(document.activeElement).toBe(button)
    await userEvent.keyboard('{Enter}')
    const dialog = await screen.findByRole('dialog', { name: 'Open a warranty claim' })
    expect(document.activeElement).toBe(within(dialog).getByLabelText(/Problem/))
    await userEvent.keyboard('Battery swells')
    await userEvent.tab()
    await userEvent.tab()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(fakeBackend.callsTo('warranty:open')).toHaveLength(1))
    expect(await screen.findByRole('dialog', { name: 'Warranty claim WCL000001' })).toBeTruthy()
  })

  it('prints the claim slip on the receipt printer, or on A4 when that is the only printer', async () => {
    fakeBackend.on('warranty:get', () => claim())
    fakeBackend.on('warranty:list', () => ({ items: [summary(claim())], total: 1 }))
    fakeBackend.on('warranty:print-slip', () => ({
      printed: true,
      printerName: 'Thermal',
      printMode: 'escpos',
      paperWidthMm: 80,
      escPosByteLength: 512
    }))
    open('/serials?tab=claims')
    await userEvent.click(await screen.findByText('WCL000001'))
    const dialog = await screen.findByRole('dialog', { name: 'Warranty claim WCL000001' })
    expect(within(dialog).queryByRole('button', { name: 'Print slip on A4' })).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Print claim slip' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('warranty:print-slip')).toEqual([{ claimId: 11 }])
    )
    expect(await screen.findByText('The claim slip was sent to the printer.')).toBeTruthy()
  })

  it('offers A4 next to the receipt printer when both are set up', async () => {
    fakeBackend.on('printers:get-invoice-config', () => ({
      enabled: true,
      printerName: 'HP LaserJet',
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    }))
    fakeBackend.on('warranty:get', () => claim())
    fakeBackend.on('warranty:list', () => ({ items: [summary(claim())], total: 1 }))
    fakeBackend.on('warranty:print-slip-a4', () => ({
      printed: true,
      printerName: 'HP LaserJet',
      paperSize: 'A4'
    }))
    open('/serials?tab=claims')
    await userEvent.click(await screen.findByText('WCL000001'))
    const dialog = await screen.findByRole('dialog', { name: 'Warranty claim WCL000001' })
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Print slip on A4' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('warranty:print-slip-a4')).toEqual([{ claimId: 11 }])
    )
  })
})
