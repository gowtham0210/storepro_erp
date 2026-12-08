import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type {
  ExchangeInput,
  ItemLookup,
  ReturnableSale,
  ReturnDetail,
  SaleDetail,
  SaleSerialMatch
} from '@shared/ipc/contract'
import { fakeBackend, STORE } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const TABLET: ItemLookup = {
  variantId: 12,
  productId: 3,
  name: 'Tablet Y',
  sku: 'TAB-Y',
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: 15_000_00,
  mrpMinor: null,
  taxClassId: 1,
  tracksInventory: true,
  onHandMilli: 4000
}

const DEVICES = [
  {
    serialUnitId: 1,
    serialPrimary: 'SN-1',
    serialSecondary: null,
    returnable: true,
    problem: null
  },
  { serialUnitId: 2, serialPrimary: 'SN-2', serialSecondary: null, returnable: true, problem: null }
]

const INVOICE: ReturnableSale = {
  saleId: 101,
  invoiceNumber: 'INV000001',
  completedAt: Date.UTC(2026, 11, 7, 6, 0),
  customerId: null,
  customerName: null,
  pricesIncludeTax: true,
  isVoided: false,
  window: { windowDays: 7, daysSinceSale: 1, expired: false, canOverride: true },
  onAccountOwedMinor: 0,
  lines: [
    {
      saleItemId: 1,
      lineNumber: 1,
      variantId: 11,
      description: 'Phone X',
      sku: 'PHONE-X',
      unitCode: 'pcs',
      allowsFraction: false,
      returnable: true,
      soldMilli: 2000,
      returnedMilli: 0,
      returnableMilli: 2000,
      unitPriceMinor: 10_000_00,
      netMinor: 20_000_00,
      taxes: [],
      serials: DEVICES
    }
  ],
  payments: [{ paymentMethodId: 1, methodName: 'Cash', kind: 'cash', amountMinor: 20_000_00 }],
  returns: []
}

const found = (extra: Partial<SaleSerialMatch>): SaleSerialMatch => ({
  serialUnitId: 9,
  variantId: 12,
  name: 'Tablet Y',
  sku: 'TAB-Y',
  serialPrimary: 'TAB-1',
  serialSecondary: null,
  isPlaceholder: false,
  sellable: true,
  problem: null,
  ...extra
})

describe('exchanging devices (M25-14)', () => {
  beforeEach(() => {
    fakeBackend.on('store:get-profile', () => ({
      ...STORE,
      enabledModules: ['grocery', 'electronics']
    }))
    fakeBackend.on('returns:list', () => ({ items: [], total: 0 }))
    fakeBackend.on('returns:list-no-invoice', () => ({ items: [], total: 0 }))
    fakeBackend.on('returns:find-sale', () => INVOICE)
    fakeBackend.on('products:search', () => [TABLET])
    fakeBackend.on('serials:tracked-variants', ({ variantIds }) =>
      variantIds.filter((id) => id === 12)
    )
    fakeBackend.on('serials:find-for-sale', ({ text }) => {
      if (text === 'TAB-1') return [found({})]
      if (text === 'TAB-SOLD') {
        return [
          found({
            serialUnitId: 10,
            serialPrimary: 'TAB-SOLD',
            sellable: false,
            problem: 'not in stock: sold'
          })
        ]
      }
      return []
    })
    fakeBackend.on('products:find-by-barcode', ({ barcode }) =>
      barcode === 'TAB-Y' ? { ...TABLET, scannedQuantityMilli: 1000 } : null
    )
  })

  async function openExchange(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
    renderApp('/sales')
    await user.click(await screen.findByRole('button', { name: 'Returns' }))
    const list = await screen.findByRole('dialog', { name: 'Returns' })
    await user.click(within(list).getByRole('button', { name: 'Exchange goods' }))
    const dialog = await screen.findByRole('dialog', { name: 'Exchange goods' })
    await user.type(within(dialog).getByLabelText('Invoice number'), 'INV000001')
    await user.click(within(dialog).getByRole('button', { name: 'Find invoice' }))
    await within(dialog).findByRole('heading', { name: 'Goods coming back' })
    return dialog
  }

  async function addTablet(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
    await user.click(within(dialog).getByRole('button', { name: 'Add an item' }))
    const search = await screen.findByRole('dialog', { name: 'Find product' })
    await user.type(within(search).getByLabelText('Search item'), 'tab')
    await user.click(await within(search).findByRole('button', { name: 'Add Tablet Y to bill' }))
  }

  it('asks which device comes back, with no quantity box, and a serial for the new device', async () => {
    const user = userEvent.setup()
    const dialog = await openExchange(user)
    expect(within(dialog).getByText('SN-1')).toBeTruthy()
    expect(within(dialog).getByText('SN-2')).toBeTruthy()
    expect(within(dialog).queryByLabelText(/Quantity of Phone X/)).toBeNull()

    await addTablet(user, dialog)
    expect(await within(dialog).findByText('1 of 1 still needed')).toBeTruthy()
  })

  it('cannot be recorded until the new device has its serial number', async () => {
    const user = userEvent.setup()
    const dialog = await openExchange(user)
    await user.selectOptions(within(dialog).getByLabelText('What happens to SN-1'), 'sealed')
    await addTablet(user, dialog)
    await within(dialog).findByText('1 of 1 still needed')
    const record = within(dialog).getByRole('button', { name: 'Record exchange' })
    expect((record as HTMLButtonElement).disabled).toBe(true)

    await user.type(within(dialog).getByLabelText('Serial number for Tablet Y'), 'TAB-1{Enter}')
    await waitFor(() => expect((record as HTMLButtonElement).disabled).toBe(false))
  })

  it('refuses a new device that is not in stock', async () => {
    const user = userEvent.setup()
    const dialog = await openExchange(user)
    await addTablet(user, dialog)
    await user.type(within(dialog).getByLabelText('Serial number for Tablet Y'), 'TAB-SOLD{Enter}')
    expect(await within(dialog).findByText('TAB-SOLD is not in stock: sold.')).toBeTruthy()
  })

  it('sends the returned device with its condition and the new device on the bill', async () => {
    const user = userEvent.setup()
    fakeBackend.on('exchanges:create', (input: ExchangeInput) => ({
      exchangeId: 1,
      createdAt: Date.UTC(2026, 11, 8, 6, 0),
      returned: {
        saleReturnId: 7,
        returnNumber: 'CN000001',
        saleId: input.saleId
      } as unknown as ReturnDetail,
      sale: { saleId: 102, invoiceNumber: 'INV000002' } as SaleDetail,
      differenceMinor: 5_000_00
    }))
    const dialog = await openExchange(user)
    await user.selectOptions(within(dialog).getByLabelText('What happens to SN-1'), 'faulty')
    for (const select of within(dialog).queryAllByRole('combobox', {
      name: /^Why .* is coming back$/
    })) {
      await user.selectOptions(select, 'damaged')
    }
    await addTablet(user, dialog)
    await user.type(within(dialog).getByLabelText('Serial number for Tablet Y'), 'TAB-1{Enter}')
    // ₹10,000.00 for one phone back, ₹15,000.00 for the tablet: the customer pays ₹5,000.00.
    expect(await within(dialog).findByText(/Customer pays/)).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Record exchange' }))

    await waitFor(() => expect(fakeBackend.callsTo('exchanges:create')).toHaveLength(1))
    expect(fakeBackend.callsTo('exchanges:create')[0]).toMatchObject({
      saleId: 101,
      returnLines: [
        {
          saleItemId: 1,
          quantityMilli: 1000,
          disposition: 'quarantine',
          serials: [{ serialUnitId: 1, condition: 'faulty' }]
        }
      ],
      replacementLines: [{ variantId: 12, quantityMilli: 1000, serialUnitIds: [9] }]
    })
  })
})
