import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type {
  ProductDetail,
  SerialImportPreview,
  SerialSettings,
  StockListItem
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { fakeBackend, STORE } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const PHONE: StockListItem = {
  variantId: 11,
  productId: 1,
  productName: 'Phone X',
  variantName: null,
  name: 'Phone X',
  sku: 'PHONE-X',
  barcodes: [],
  categoryName: null,
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: 10_000_00,
  costPriceMinor: 8_000_00,
  onHandMilli: 3000,
  reservedMilli: 0,
  reorderLevelMilli: null,
  isLowStock: false
}

function serve(electronics: boolean): void {
  if (electronics) {
    fakeBackend.on('store:get-profile', () => ({
      ...STORE,
      enabledModules: ['grocery', 'electronics']
    }))
  }
  fakeBackend.on('inventory:list', () => ({
    items: [PHONE],
    total: 1,
    lowStockCount: 0,
    outOfStockCount: 0
  }))
  fakeBackend.on('serials:tracked-variants', () => [PHONE.variantId])
  fakeBackend.on('inventory:adjust', (input) => ({
    stockAdjustmentId: 1,
    adjustmentNumber: 'ADJ000001',
    reasonCode: input.reasonCode,
    reasonName: 'Damaged',
    adjustedAt: Date.UTC(2026, 9, 19, 6, 0),
    adjustedByName: 'Ravi Kumar',
    notes: input.notes,
    items: []
  }))
}

async function openAdjust(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  renderApp('/inventory')
  await screen.findByText('Phone X')
  await user.click(screen.getByRole('button', { name: 'Adjust Phone X' }))
  return screen.findByRole('dialog', { name: 'Adjust stock' })
}

describe('serial numbers when adjusting stock (M25-05)', () => {
  it('asks for the devices that go out, and sends them with the adjustment', async () => {
    const user = userEvent.setup()
    serve(true)
    const dialog = await openAdjust(user)
    await user.selectOptions(within(dialog).getByLabelText('Reason'), 'damage')
    await user.type(within(dialog).getByLabelText('Quantity for Phone X'), '2')

    const box = await within(dialog).findByLabelText(/Phone X: 2 devices going out/)
    expect(within(dialog).getByText('0 of 2 entered')).toBeTruthy()
    await user.type(box, 'SN-001{Enter}SN-003')
    expect(within(dialog).getByText('2 of 2 entered ✓')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Record adjustment' }))

    await waitFor(() => expect(fakeBackend.callsTo('inventory:adjust')).toHaveLength(1))
    expect(fakeBackend.callsTo('inventory:adjust')[0]).toEqual({
      reasonCode: 'damage',
      notes: null,
      items: [{ variantId: 11, quantityDeltaMilli: -2000 }],
      serials: { lines: [{ variantId: 11, remove: ['SN-001', 'SN-003'] }] }
    })
  })

  it('asks for the new devices when adding stock, a Dual-SIM phone on one line', async () => {
    const user = userEvent.setup()
    serve(true)
    const dialog = await openAdjust(user)
    await user.type(within(dialog).getByLabelText('Quantity for Phone X'), '2')
    await user.type(
      await within(dialog).findByLabelText(/Phone X: 2 devices coming in/),
      '490154203237518,356938035643809{Enter}SN-9'
    )
    await user.click(within(dialog).getByRole('button', { name: 'Record adjustment' }))
    await waitFor(() => expect(fakeBackend.callsTo('inventory:adjust')).toHaveLength(1))
    expect(fakeBackend.callsTo('inventory:adjust')[0]).toMatchObject({
      serials: {
        lines: [
          {
            variantId: 11,
            add: [
              { serialPrimary: '490154203237518', serialSecondary: '356938035643809' },
              { serialPrimary: 'SN-9' }
            ]
          }
        ]
      }
    })
  })

  it('does not record when the count is wrong, and says what is missing', async () => {
    const user = userEvent.setup()
    serve(true)
    const dialog = await openAdjust(user)
    await user.type(within(dialog).getByLabelText('Quantity for Phone X'), '2')
    await user.type(await within(dialog).findByLabelText(/Phone X: 2 devices/), 'SN-1')
    await user.click(within(dialog).getByRole('button', { name: 'Record adjustment' }))
    expect(
      await within(dialog).findByText(
        /2 devices coming in need 2 serial numbers, but 1 was entered/
      )
    ).toBeTruthy()
    expect(fakeBackend.callsTo('inventory:adjust')).toHaveLength(0)
  })

  it('shows the main process error under the item', async () => {
    const user = userEvent.setup()
    serve(true)
    fakeBackend.on('inventory:adjust', () => {
      throw new AppError('VALIDATION_FAILED', 'Check the serial numbers.', [
        { path: 'serials.lines.11.remove.0', message: 'SN-1 is not in stock: written off' }
      ])
    })
    const dialog = await openAdjust(user)
    await user.selectOptions(within(dialog).getByLabelText('Reason'), 'damage')
    await user.type(within(dialog).getByLabelText('Quantity for Phone X'), '1')
    await user.type(await within(dialog).findByLabelText(/Phone X: 1 device going out/), 'SN-1')
    await user.click(within(dialog).getByRole('button', { name: 'Record adjustment' }))
    expect(await within(dialog).findByText('SN-1 is not in stock: written off')).toBeTruthy()
  })

  it('asks for nothing while the Electronics module is off', async () => {
    const user = userEvent.setup()
    serve(false)
    const dialog = await openAdjust(user)
    await user.type(within(dialog).getByLabelText('Quantity for Phone X'), '2')
    expect(within(dialog).queryByText('Serial numbers')).toBeNull()
    expect(fakeBackend.callsTo('serials:tracked-variants')).toEqual([])
    await user.click(within(dialog).getByRole('button', { name: 'Record adjustment' }))
    await waitFor(() => expect(fakeBackend.callsTo('inventory:adjust')).toHaveLength(1))
    expect(fakeBackend.callsTo('inventory:adjust')[0]).not.toHaveProperty('serials')
  })
})

describe('serial numbers when counting stock (M25-05)', () => {
  it('names the devices behind a lower count', async () => {
    const user = userEvent.setup()
    serve(true)
    fakeBackend.on('inventory:reconcile', () => null)
    renderApp('/inventory')
    await screen.findByText('Phone X')
    await user.click(screen.getByRole('button', { name: 'Count stock' }))
    const dialog = await screen.findByRole('dialog', { name: 'Count stock' })
    await user.type(within(dialog).getByLabelText('Counted quantity for Phone X'), '2')
    await user.type(await within(dialog).findByLabelText(/Phone X: 1 device going out/), 'SN-002')
    await user.click(within(dialog).getByRole('button', { name: 'Approve count' }))
    await waitFor(() => expect(fakeBackend.callsTo('inventory:reconcile')).toHaveLength(1))
    expect(fakeBackend.callsTo('inventory:reconcile')[0]).toEqual({
      notes: null,
      items: [{ variantId: 11, countedMilli: 2000 }],
      serials: { lines: [{ variantId: 11, remove: ['SN-002'] }] }
    })
  })
})

describe('Enable serial tracking on the product screen (M25-05)', () => {
  const OFF_WITH_STOCK: SerialSettings = {
    productId: 1,
    tracksSerials: false,
    warrantyMonths: 0,
    cannotEnableReason: 'Phone X has 3 in stock. Use “Enable serial tracking”.',
    needsEnableFlow: true
  }
  const DETAIL: ProductDetail = {
    productId: 1,
    name: 'Phone X',
    categoryId: null,
    taxClassId: 2,
    hsnCode: null,
    tracksInventory: true,
    returnable: true,
    active: true,
    createdAt: 0,
    updatedAt: 0,
    variants: [
      {
        variantId: 11,
        variantName: null,
        sku: 'PHONE-X',
        unitCode: 'pcs',
        sellingPriceMinor: 10_000_00,
        mrpMinor: null,
        costPriceMinor: null,
        reorderLevelMilli: null,
        barcodes: [],
        active: true,
        onHandMilli: 3000,
        hasHistory: true
      }
    ]
  }

  async function openFlow(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
    fakeBackend.on('store:get-profile', () => ({
      ...STORE,
      enabledModules: ['grocery', 'electronics']
    }))
    fakeBackend.on('serials:get-settings', () => OFF_WITH_STOCK)
    fakeBackend.on('products:list', () => ({
      items: [
        {
          variantId: 11,
          productId: 1,
          productName: 'Phone X',
          variantName: null,
          sku: 'PHONE-X',
          barcodes: [],
          unitCode: 'pcs',
          categoryName: null,
          sellingPriceMinor: 10_000_00,
          mrpMinor: null,
          tracksInventory: true,
          onHandMilli: 3000,
          reservedMilli: 0,
          active: true
        }
      ],
      total: 1
    }))
    fakeBackend.on('products:get', () => DETAIL)
    renderApp('/products')
    await user.click(await screen.findByText('Phone X'))
    const product = await screen.findByRole('dialog', { name: 'Phone X' })
    await user.click(await within(product).findByRole('button', { name: 'Enable serial tracking' }))
    return screen.findByRole('dialog', { name: 'Enable serial tracking' })
  }

  it('sends the serials of every device in stock with the warranty', async () => {
    const user = userEvent.setup()
    fakeBackend.on('serials:enable-tracking', (input) => ({
      ...OFF_WITH_STOCK,
      tracksSerials: true,
      warrantyMonths: input.warrantyMonths,
      cannotEnableReason: null,
      needsEnableFlow: false
    }))
    const flow = await openFlow(user)
    expect(within(flow).getByText('Phone X: 3 in stock')).toBeTruthy()
    await user.type(
      within(flow).getByLabelText(/Phone X: 3 in stock/),
      'SN-1{Enter}SN-2{Enter}SN-3'
    )
    await user.type(within(flow).getByLabelText(/^Warranty/), '12')
    await user.click(within(flow).getByRole('button', { name: 'Switch on and count in' }))
    await waitFor(() => expect(fakeBackend.callsTo('serials:enable-tracking')).toHaveLength(1))
    expect(fakeBackend.callsTo('serials:enable-tracking')[0]).toEqual({
      productId: 1,
      warrantyMonths: 12,
      lines: [
        {
          variantId: 11,
          entries: [{ serialPrimary: 'SN-1' }, { serialPrimary: 'SN-2' }, { serialPrimary: 'SN-3' }]
        }
      ]
    })
  })

  it('warns that fewer serials than stock is a count correction', async () => {
    const user = userEvent.setup()
    const flow = await openFlow(user)
    await user.type(within(flow).getByLabelText(/Phone X: 3 in stock/), 'SN-1{Enter}SN-2')
    expect(
      within(flow).getByText(
        'This is a count correction. Stock was 3; with 2 serial numbers it becomes 2.'
      )
    ).toBeTruthy()
  })

  it('does not send without serial numbers', async () => {
    const user = userEvent.setup()
    const flow = await openFlow(user)
    await user.click(within(flow).getByRole('button', { name: 'Switch on and count in' }))
    expect(
      await within(flow).findByText('Enter the serial number of each device in stock')
    ).toBeTruthy()
    expect(fakeBackend.callsTo('serials:enable-tracking')).toHaveLength(0)
  })
})

describe('Serial number import (M25-05)', () => {
  const GOOD: SerialImportPreview = {
    rowCount: 2,
    deviceCount: 2,
    products: [{ name: 'Phone X', count: 2 }],
    errors: [],
    warnings: [],
    canImport: true
  }

  async function openImport(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
    serve(true)
    renderApp('/inventory')
    await screen.findByText('Phone X')
    await user.click(screen.getByRole('button', { name: 'Import serial numbers' }))
    return screen.findByRole('dialog', { name: 'Import serial numbers from a file' })
  }

  it('checks the file, then imports it', async () => {
    const user = userEvent.setup()
    fakeBackend.on('serials:import-preview', () => GOOD)
    fakeBackend.on('serials:import-commit', () => ({
      adjustmentNumber: 'ADJ000002',
      deviceCount: 2
    }))
    const dialog = await openImport(user)
    const importButton = within(dialog).getByRole('button', { name: 'Import devices' })
    expect((importButton as HTMLButtonElement).disabled).toBe(true)

    await user.click(within(dialog).getByLabelText('CSV content'))
    await user.paste('sku,serial_primary\nPHONE-X,SN-1\nPHONE-X,SN-2')
    await user.click(within(dialog).getByRole('button', { name: 'Check the file' }))
    expect(await within(dialog).findByText('The file is good')).toBeTruthy()
    await user.click(await within(dialog).findByRole('button', { name: 'Import 2 devices' }))

    await waitFor(() => expect(fakeBackend.callsTo('serials:import-commit')).toHaveLength(1))
    expect(fakeBackend.callsTo('serials:import-commit')[0]).toEqual({
      csv: 'sku,serial_primary\nPHONE-X,SN-1\nPHONE-X,SN-2'
    })
  })

  it('lists every problem with its row and cannot import', async () => {
    const user = userEvent.setup()
    fakeBackend.on('serials:import-preview', () => ({
      rowCount: 3,
      deviceCount: 0,
      products: [],
      errors: [
        { rowNumber: 2, message: 'SN-1 is already in StorePro: Phone X, in stock' },
        { rowNumber: 4, message: 'No product has the SKU or barcode NOPE' }
      ],
      warnings: [],
      canImport: false
    }))
    const dialog = await openImport(user)
    await user.click(within(dialog).getByLabelText('CSV content'))
    await user.paste('sku,serial_primary\nPHONE-X,SN-1')
    await user.click(within(dialog).getByRole('button', { name: 'Check the file' }))
    expect(await within(dialog).findByText(/Fix these before importing/)).toBeTruthy()
    expect(within(dialog).getByText(/SN-1 is already in StorePro/)).toBeTruthy()
    expect(within(dialog).getByText(/No product has the SKU or barcode NOPE/)).toBeTruthy()
    expect(
      (within(dialog).getByRole('button', { name: 'Import devices' }) as HTMLButtonElement).disabled
    ).toBe(true)
  })
})
