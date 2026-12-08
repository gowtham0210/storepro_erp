import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { AppError } from '@shared/ipc/errors'
import type { SerialLookupDevice } from '@shared/ipc/contract'
import { fakeBackend, STORE } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const SOLD: SerialLookupDevice = {
  serialUnitId: 7,
  productName: 'Phone X',
  variantName: null,
  sku: 'PHONE-X',
  serialPrimary: '490154203237518',
  serialSecondary: '490154203237526',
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
  history: [
    {
      serialEventId: 1,
      eventType: 'RECEIVED',
      occurredAt: Date.UTC(2026, 11, 1, 6, 0),
      byUserName: 'Ravi Kumar',
      approvedByUserName: null,
      document: { type: 'goods_receipt', number: 'GRN000001' },
      returnCondition: null,
      newSerialPrimary: null,
      newSerialSecondary: null,
      reason: null
    },
    {
      serialEventId: 2,
      eventType: 'SOLD',
      occurredAt: Date.UTC(2026, 11, 7, 6, 0),
      byUserName: 'Ravi Kumar',
      approvedByUserName: null,
      document: { type: 'sale', number: 'INV000003' },
      returnCondition: null,
      newSerialPrimary: null,
      newSerialSecondary: null,
      reason: null
    }
  ]
}

function open(): void {
  fakeBackend.on('store:get-profile', () => ({
    ...STORE,
    enabledModules: ['grocery', 'electronics']
  }))
  renderApp('/serials')
}

describe('warranty lookup screen (M25-11)', () => {
  it('asks for something to search for before any search', async () => {
    open()
    expect(await screen.findByText('Search for a device')).toBeTruthy()
    expect(fakeBackend.callsTo('serials:lookup')).toEqual([])
  })

  it('shows the device, the buyer, and that it is in warranty', async () => {
    fakeBackend.on('serials:lookup', () => ({ devices: [SOLD], truncated: false }))
    open()
    await userEvent.type(await screen.findByLabelText(/Serial, IMEI, invoice/), '490154203237518')
    const card = await screen.findByTestId('device-card')
    expect(card.textContent).toContain('490154203237518 / 490154203237526')
    expect(within(card).getByText('In warranty')).toBeTruthy()
    expect(within(card).getByText('Sold')).toBeTruthy()
    expect(card.textContent).toContain('INV000003')
    expect(card.textContent).toContain('Meena Stores (+91 98765 43210)')
    expect(card.textContent).toMatch(/ends 7 Dec 2027/)
    expect(fakeBackend.callsTo('serials:lookup').at(-1)).toEqual({ query: '490154203237518' })
  })

  it('shows the history on request, in plain words', async () => {
    fakeBackend.on('serials:lookup', () => ({ devices: [SOLD], truncated: false }))
    open()
    await userEvent.type(await screen.findByLabelText(/Serial, IMEI, invoice/), 'SN')
    await userEvent.click(await screen.findByRole('button', { name: 'Show history' }))
    const history = await screen.findByRole('list', { name: 'Device history' })
    expect(history.textContent).toContain('Received from the supplier (Goods receipt GRN000001)')
    expect(history.textContent).toContain('Sold (Invoice INV000003)')
  })

  it('says Expired, and why a voided sale has no warranty', async () => {
    fakeBackend.on('serials:lookup', () => ({
      devices: [
        { ...SOLD, warranty: { state: 'expired', months: 12, endsOn: '2026-12-06', note: null } },
        {
          ...SOLD,
          serialUnitId: 8,
          serialPrimary: 'SN-2',
          serialSecondary: null,
          warranty: {
            state: 'ended',
            months: 12,
            endsOn: '2027-12-07',
            note: 'Invoice INV000003 was voided'
          }
        }
      ],
      truncated: false
    }))
    open()
    await userEvent.type(await screen.findByLabelText(/Serial, IMEI, invoice/), 'x')
    const cards = await screen.findAllByTestId('device-card')
    expect(within(cards[0]!).getByText('Expired')).toBeTruthy()
    expect(cards[0]!.textContent).toMatch(/ended 6 Dec 2026/)
    expect(within(cards[1]!).getByText('No active warranty')).toBeTruthy()
    expect(cards[1]!.textContent).toContain('Invoice INV000003 was voided')
  })

  it('says when nothing is found', async () => {
    fakeBackend.on('serials:lookup', () => ({ devices: [], truncated: false }))
    open()
    await userEvent.type(await screen.findByLabelText(/Serial, IMEI, invoice/), 'nope')
    expect(await screen.findByText('No device found')).toBeTruthy()
  })

  it('corrects a serial number with a reason and searches again', async () => {
    fakeBackend.on('serials:lookup', () => ({ devices: [SOLD], truncated: false }))
    fakeBackend.on('serials:correct', () => ({
      serialUnitId: 7,
      serialPrimary: 'SN-NEW',
      serialSecondary: null,
      wasPlaceholder: false
    }))
    open()
    await userEvent.type(await screen.findByLabelText(/Serial, IMEI, invoice/), 'x')
    await userEvent.click(await screen.findByRole('button', { name: 'Correct serial number' }))
    const dialog = await screen.findByRole('dialog', { name: 'Correct the serial number' })
    const primary = within(dialog).getByLabelText(/Serial number or IMEI/)
    await userEvent.clear(primary)
    await userEvent.type(primary, 'SN-NEW')
    await userEvent.clear(within(dialog).getByLabelText(/Second IMEI/))
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Typing mistake')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(fakeBackend.callsTo('serials:correct')).toHaveLength(1))
    expect(fakeBackend.callsTo('serials:correct')[0]).toEqual({
      serialUnitId: 7,
      serialPrimary: 'SN-NEW',
      serialSecondary: null,
      reason: 'Typing mistake'
    })
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Correct the serial number' })).toBeNull()
    )
  })

  it('shows what the main process refused next to the field', async () => {
    fakeBackend.on('serials:lookup', () => ({ devices: [SOLD], truncated: false }))
    fakeBackend.on('serials:correct', () => {
      throw new AppError('VALIDATION_FAILED', 'Check the serial number.', [
        { path: 'serialPrimary', message: 'SN-2 is already in StorePro: Phone X, in stock' }
      ])
    })
    open()
    await userEvent.type(await screen.findByLabelText(/Serial, IMEI, invoice/), 'x')
    await userEvent.click(await screen.findByRole('button', { name: 'Correct serial number' }))
    const dialog = await screen.findByRole('dialog', { name: 'Correct the serial number' })
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Typo')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText(/SN-2 is already in StorePro/)).toBeTruthy()
  })

  it('offers to fill in a placeholder, with no reason needed', async () => {
    fakeBackend.on('serials:lookup', () => ({
      devices: [
        {
          ...SOLD,
          serialPrimary: 'PENDING-SERIAL-9',
          serialSecondary: null,
          isPlaceholder: true,
          status: 'IN_STOCK',
          sale: null,
          warranty: null
        }
      ],
      truncated: false
    }))
    open()
    await userEvent.type(await screen.findByLabelText(/Serial, IMEI, invoice/), 'x')
    expect(await screen.findByText('Serial number missing')).toBeTruthy()
    await userEvent.click(await screen.findByRole('button', { name: 'Fill in serial number' }))
    const dialog = await screen.findByRole('dialog', { name: 'Fill in the serial number' })
    expect((within(dialog).getByLabelText(/Serial number or IMEI/) as HTMLInputElement).value).toBe(
      ''
    )
  })
})
