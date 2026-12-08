import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { ReturnableSale, ReturnDetail, ReturnInput } from '@shared/ipc/contract'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'
import { groupDeviceChoices } from './returnDevices'

const DEVICES = [
  {
    serialUnitId: 1,
    serialPrimary: 'SN-1',
    serialSecondary: null,
    returnable: true,
    problem: null
  },
  {
    serialUnitId: 2,
    serialPrimary: 'SN-2',
    serialSecondary: null,
    returnable: true,
    problem: null
  },
  {
    serialUnitId: 3,
    serialPrimary: 'SN-3',
    serialSecondary: null,
    returnable: false,
    problem: 'Already returned'
  }
]

const INVOICE: ReturnableSale = {
  saleId: 101,
  invoiceNumber: 'INV000001',
  completedAt: Date.UTC(2026, 11, 7, 6, 0),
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
      description: 'Phone X',
      sku: 'PHONE-X',
      unitCode: 'pcs',
      allowsFraction: false,
      returnable: true,
      soldMilli: 3000,
      returnedMilli: 1000,
      returnableMilli: 2000,
      unitPriceMinor: 10_000_00,
      netMinor: 30_000_00,
      taxes: [],
      serials: DEVICES
    }
  ],
  payments: [{ paymentMethodId: 1, methodName: 'Cash', kind: 'cash', amountMinor: 30_000_00 }],
  returns: []
}

function detailOf(input: ReturnInput): ReturnDetail {
  return {
    saleReturnId: 7,
    returnNumber: 'CN000001',
    saleId: input.saleId,
    invoiceNumber: 'INV000001',
    returnedAt: Date.UTC(2026, 11, 8, 6, 0),
    processedByName: 'Ravi Kumar',
    reason: input.reason,
    customerName: 'Meena Sundar',
    pricesIncludeTax: true,
    lines: [],
    refunds: [],
    refundDueMinor: 0,
    refundedMinor: 0
  } as unknown as ReturnDetail
}

describe('choosing devices to return (M25-13)', () => {
  it('groups the devices by what happens to them, and skips the rest', () => {
    const groups = groupDeviceChoices(DEVICES, {
      1: 'sealed',
      2: 'faulty',
      3: 'sealed'
    })
    expect(groups).toEqual([
      { disposition: 'restock', serials: [{ serialUnitId: 1, condition: 'sealed' }] },
      { disposition: 'quarantine', serials: [{ serialUnitId: 2, condition: 'faulty' }] }
    ])
    expect(groupDeviceChoices(DEVICES, {})).toEqual([])
    expect(groupDeviceChoices(DEVICES, { 1: 'write_off' })).toEqual([
      { disposition: 'write_off', serials: [{ serialUnitId: 1, condition: 'faulty' }] }
    ])
  })

  async function open(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
    fakeBackend.on('returns:find-sale', () => INVOICE)
    fakeBackend.on('returns:list', () => ({ items: [], total: 0 }))
    renderApp('/sales')
    await user.click(await screen.findByRole('button', { name: 'Returns' }))
    const list = await screen.findByRole('dialog', { name: 'Returns' })
    await user.click(within(list).getByRole('button', { name: 'Take a return' }))
    const dialog = await screen.findByRole('dialog', { name: 'Take a return' })
    await user.type(within(dialog).getByLabelText('Invoice number'), 'INV000001')
    await user.click(within(dialog).getByRole('button', { name: 'Find invoice' }))
    return dialog
  }

  it('shows the devices, says which cannot come back, and has no quantity box', async () => {
    const user = userEvent.setup()
    const dialog = await open(user)
    expect(await within(dialog).findByText('Choose the devices coming back')).toBeTruthy()
    expect(within(dialog).getByText('SN-1')).toBeTruthy()
    expect(within(dialog).getByText('SN-3')).toBeTruthy()
    expect(within(dialog).getByText('Cannot come back: Already returned')).toBeTruthy()
    expect(within(dialog).queryByLabelText(/Quantity of Phone X/)).toBeNull()
    expect(within(dialog).queryByRole('button', { name: /Split/ })).toBeNull()
  })

  it('works out the refund from the chosen devices and sends them with their condition', async () => {
    const user = userEvent.setup()
    fakeBackend.on('returns:create', (input) => detailOf(input))
    fakeBackend.on('returns:get', () =>
      detailOf({ saleId: 101, reason: null, lines: [], refunds: [] })
    )
    const dialog = await open(user)
    await user.selectOptions(await within(dialog).findByLabelText('What happens to SN-1'), 'sealed')
    await user.selectOptions(within(dialog).getByLabelText('What happens to SN-2'), 'faulty')
    // 2 phones of 3 on a ₹30,000.00 line.
    expect(await within(dialog).findByLabelText('Refund amount 1')).toHaveProperty(
      'value',
      '20000.00'
    )
    for (const select of within(dialog).queryAllByRole('combobox', {
      name: /^Why .* is coming back$/
    })) {
      await user.selectOptions(select, 'damaged')
    }
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))
    await waitFor(() => expect(fakeBackend.callsTo('returns:create')).toHaveLength(1))
    const sent = fakeBackend.callsTo('returns:create')[0] as ReturnInput
    expect(sent.lines).toEqual([
      {
        saleItemId: 1,
        quantityMilli: 1000,
        disposition: 'restock',
        returnReasonCode: 'damaged',
        serials: [{ serialUnitId: 1, condition: 'sealed' }]
      },
      {
        saleItemId: 1,
        quantityMilli: 1000,
        disposition: 'quarantine',
        returnReasonCode: 'damaged',
        serials: [{ serialUnitId: 2, condition: 'faulty' }]
      }
    ])
  })
})
