import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type {
  MovementListPage,
  ProductDetail,
  ProductListItem,
  StockListItem,
  UnitInfo,
  VariantDetail,
  VariantUpdate
} from '@shared/ipc/contract'
import { fakeBackend, UNITS } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const UNITS_WITH_BOX: UnitInfo[] = [
  ...UNITS,
  { unitCode: 'box', name: 'Boxes', allowsFraction: false, inUse: false }
]

const BISCUITS_PIECE: StockListItem = {
  variantId: 10,
  productId: 1,
  productName: 'Biscuits',
  variantName: 'Piece',
  name: 'Biscuits Piece',
  sku: 'BISC-PC',
  barcodes: ['8901000000001'],
  categoryName: 'Snacks',
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: 1000,
  costPriceMinor: 800,
  onHandMilli: 79_000,
  reservedMilli: 0,
  reorderLevelMilli: 10_000,
  isLowStock: false,
  packs: [
    {
      variantId: 11,
      name: 'Box',
      sku: 'BISC-BOX',
      barcodes: ['8901000000099'],
      unitCode: 'box',
      factorMilli: 12_000
    }
  ]
}

const BISCUITS_MULTI_PACK: StockListItem = {
  ...BISCUITS_PIECE,
  variantId: 12,
  productId: 2,
  productName: 'Crackers',
  variantName: 'Piece',
  name: 'Crackers Piece',
  sku: 'CRACK-PC',
  barcodes: [],
  onHandMilli: 150_000,
  packs: [
    {
      variantId: 13,
      name: 'Carton',
      sku: 'CRACK-CTN',
      barcodes: ['8901000000144'],
      unitCode: 'box',
      factorMilli: 144_000
    },
    {
      variantId: 14,
      name: 'Box',
      sku: 'CRACK-BOX',
      barcodes: ['8901000000012'],
      unitCode: 'box',
      factorMilli: 12_000
    }
  ]
}

const PLAIN_SOAP: StockListItem = {
  variantId: 20,
  productId: 3,
  productName: 'Neem Soap',
  variantName: null,
  name: 'Neem Soap',
  sku: 'SOAP-100',
  barcodes: ['8901000000020'],
  categoryName: null,
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: 4500,
  costPriceMinor: 3200,
  onHandMilli: 15_000,
  reservedMilli: 0,
  reorderLevelMilli: 5000,
  isLowStock: false
}

function serveStock(items: StockListItem[]): void {
  fakeBackend.on('inventory:list', () => ({
    items,
    total: items.length,
    lowStockCount: items.filter((i) => i.isLowStock).length,
    outOfStockCount: items.filter((i) => i.onHandMilli <= 0).length
  }))
}

describe('Inventory and variant screens with linked packs (Task 3.8 step 2)', () => {
  it('shows combined pack stock and "Also sold as" lines on the inventory page', async () => {
    serveStock([
      BISCUITS_PIECE,
      BISCUITS_MULTI_PACK,
      {
        ...BISCUITS_PIECE,
        variantId: 15,
        productName: 'Small Stock',
        name: 'Small Stock Piece',
        onHandMilli: 7000
      },
      PLAIN_SOAP
    ])

    renderApp('/inventory')
    const table = await screen.findByRole('table', { name: 'Inventory' })

    const biscuitsRow = (await within(table).findByText('Biscuits')).closest('tr')!
    expect(biscuitsRow.textContent).toContain('79 pcs')
    expect(biscuitsRow.textContent).toContain('6 box + 7 pcs')
    expect(biscuitsRow.textContent).toContain('Also sold as Box (12 pcs)')

    const crackersRow = within(table).getByText('Crackers').closest('tr')!
    expect(crackersRow.textContent).toContain('150 pcs')
    expect(crackersRow.textContent).toContain('1 box + 6 pcs')
    expect(crackersRow.textContent).toContain('Also sold as Carton (144 pcs), Box (12 pcs)')

    // Below one whole pack: "Also sold as" still shows, pack stock line does not.
    const smallRow = within(table).getByText('Small Stock').closest('tr')!
    expect(smallRow.textContent).toContain('7 pcs')
    expect(smallRow.textContent).toContain('Also sold as Box (12 pcs)')
    expect(smallRow.textContent).not.toContain('box +')

    // Plain item without packs is unchanged.
    const soapRow = within(table).getByText('Neem Soap').closest('tr')!
    expect(soapRow.textContent).toContain('15 pcs')
    expect(soapRow.textContent).not.toContain('Also sold as')
  })

  it('shows pack breakdown on the count sheet and finds rows by linked box codes', async () => {
    const user = userEvent.setup()
    serveStock([BISCUITS_PIECE, PLAIN_SOAP])

    renderApp('/inventory')
    await screen.findByText('Biscuits')

    await user.click(screen.getByRole('button', { name: 'Count stock' }))
    const dialog = await screen.findByRole('dialog', { name: 'Count stock' })
    const table = await within(dialog).findByRole('table', { name: 'Stock count sheet' })

    const biscuitsRow = within(table).getByText('Biscuits Piece').closest('tr')!
    expect(biscuitsRow.textContent).toContain('79 pcs')
    expect(biscuitsRow.textContent).toContain('6 box + 7 pcs')

    const soapRow = within(table).getByText('Neem Soap').closest('tr')!
    expect(soapRow.textContent).toContain('15 pcs')
    expect(soapRow.textContent).not.toContain('box')

    // Type a count for Biscuits Piece first to confirm scanning/typing the box code never alters it.
    const pieceCountInput = within(dialog).getByLabelText(
      'Counted quantity for Biscuits Piece'
    ) as HTMLInputElement
    await user.type(pieceCountInput, '80')

    const findInput = within(dialog).getByLabelText(/^Find on sheet/)

    // Filter by box name.
    await user.type(findInput, 'Box')
    expect(within(table).getByText('Biscuits Piece')).toBeTruthy()
    expect(within(table).queryByText('Neem Soap')).toBeNull()
    expect(within(dialog).queryByText(/Box found\./)).toBeNull()

    // Case-insensitive box SKU shows the pack hint without altering the typed count.
    await user.clear(findInput)
    await user.type(findInput, 'bisc-box')
    expect(within(table).getByText('Biscuits Piece')).toBeTruthy()
    expect(within(dialog).getByText('Box found. Count in pcs: 1 Box = 12 pcs.')).toBeTruthy()
    expect(pieceCountInput.value).toBe('80')

    // Box barcode + Enter moves focus to the piece row's count input without changing the typed count.
    await user.clear(findInput)
    await user.type(findInput, '8901000000099{Enter}')
    expect(within(table).getByText('Biscuits Piece')).toBeTruthy()
    expect(within(dialog).getByText('Box found. Count in pcs: 1 Box = 12 pcs.')).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(pieceCountInput))
    expect(pieceCountInput.value).toBe('80')
  })

  it('shows pack conversion help in the stock adjustment dialog only for items with packs', async () => {
    const user = userEvent.setup()
    serveStock([BISCUITS_PIECE, BISCUITS_MULTI_PACK, PLAIN_SOAP])

    renderApp('/inventory')
    await screen.findByText('Biscuits')

    await user.click(screen.getByRole('button', { name: 'Adjust Biscuits Piece' }))
    const dialog = await screen.findByRole('dialog', { name: 'Adjust stock' })

    expect(await within(dialog).findByText('1 Box = 12 pcs')).toBeTruthy()

    // Add an item with multiple packs and an item without packs.
    await user.selectOptions(
      within(dialog).getByLabelText('Add another item'),
      String(BISCUITS_MULTI_PACK.variantId)
    )
    expect(within(dialog).getByText('1 Carton = 144 pcs, 1 Box = 12 pcs')).toBeTruthy()

    await user.selectOptions(
      within(dialog).getByLabelText('Add another item'),
      String(PLAIN_SOAP.variantId)
    )
    const soapLine = within(dialog).getByText('Neem Soap').parentElement!
    expect(soapLine.textContent).not.toContain('=')
  })

  it('shows pack quantities in stock movements and pack stock in header description', async () => {
    const user = userEvent.setup()
    serveStock([BISCUITS_PIECE, PLAIN_SOAP])

    fakeBackend.on('inventory:movements', ({ variantId }): MovementListPage => {
      if (variantId === PLAIN_SOAP.variantId) {
        return {
          variantId: PLAIN_SOAP.variantId,
          name: PLAIN_SOAP.name,
          sku: PLAIN_SOAP.sku,
          unitCode: 'pcs',
          allowsFraction: false,
          onHandMilli: 15_000,
          reorderLevelMilli: 5000,
          total: 1,
          items: [
            {
              movementType: 'sale',
              occurredAt: Date.UTC(2026, 9, 19, 6, 30),
              variantId: PLAIN_SOAP.variantId,
              quantityDeltaMilli: -2000,
              balanceAfterMilli: 15_000,
              sourceTable: 'sale_item',
              sourceId: 1,
              documentNumber: 'INV000001',
              reasonCode: null,
              reasonName: null,
              actorName: 'Ravi Kumar',
              notes: null
            }
          ]
        }
      }
      return {
        variantId: BISCUITS_PIECE.variantId,
        name: BISCUITS_PIECE.name,
        sku: BISCUITS_PIECE.sku,
        unitCode: 'pcs',
        allowsFraction: false,
        onHandMilli: 79_000,
        reorderLevelMilli: 10_000,
        total: 3,
        items: [
          {
            movementType: 'sale',
            occurredAt: Date.UTC(2026, 9, 19, 8, 0),
            variantId: BISCUITS_PIECE.variantId,
            quantityDeltaMilli: -12_000,
            balanceAfterMilli: 79_000,
            sourceTable: 'sale_item',
            sourceId: 10,
            documentNumber: 'INV000010',
            reasonCode: null,
            reasonName: null,
            actorName: 'Ravi Kumar',
            notes: null,
            pack: { name: 'Box', unitCode: 'box', quantityMilli: -1000 }
          },
          {
            movementType: 'goods_receipt',
            occurredAt: Date.UTC(2026, 9, 19, 7, 0),
            variantId: BISCUITS_PIECE.variantId,
            quantityDeltaMilli: 24_000,
            balanceAfterMilli: 91_000,
            sourceTable: 'goods_receipt_item',
            sourceId: 11,
            documentNumber: 'GRN000004',
            reasonCode: null,
            reasonName: null,
            actorName: 'Ravi Kumar',
            notes: null,
            pack: { name: 'Family Pack', unitCode: 'box', quantityMilli: 2000 }
          },
          {
            movementType: 'adjustment',
            occurredAt: Date.UTC(2026, 9, 19, 6, 0),
            variantId: BISCUITS_PIECE.variantId,
            quantityDeltaMilli: 67_000,
            balanceAfterMilli: 67_000,
            sourceTable: 'stock_adjustment_item',
            sourceId: 12,
            documentNumber: 'ADJ000001',
            reasonCode: 'opening_stock',
            reasonName: 'Opening stock',
            actorName: 'Ravi Kumar',
            notes: null
          }
        ]
      }
    })

    renderApp('/inventory')
    await screen.findByText('Biscuits')

    await user.click(screen.getByRole('button', { name: 'Movements for Biscuits Piece' }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Biscuits Piece — Stock movements'
    })
    expect(
      within(dialog).getByText(
        'BISC-PC · In stock: 79 pcs · 6 box + 7 pcs · Low-stock level: 10 pcs'
      )
    ).toBeTruthy()

    const table = await within(dialog).findByRole('table', {
      name: 'Stock movements for Biscuits Piece'
    })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows[0]?.textContent).toContain('-12 pcs')
    expect(rows[0]?.textContent).toContain('1 box')
    expect(rows[0]?.textContent).not.toContain('Box ·')
    expect(rows[0]?.textContent).not.toContain('-1 box')

    expect(rows[1]?.textContent).toContain('+24 pcs')
    expect(rows[1]?.textContent).toContain('Family Pack · 2 box')

    expect(rows[2]?.textContent).toContain('+67 pcs')
    expect(rows[2]?.textContent).not.toContain('box')

    await user.click(within(dialog).getByRole('button', { name: 'Close' }))

    // Item without packs has unchanged header description and movements.
    await user.click(screen.getByRole('button', { name: 'Movements for Neem Soap' }))
    const soapDialog = await screen.findByRole('dialog', {
      name: 'Neem Soap — Stock movements'
    })
    expect(
      within(soapDialog).getByText('SOAP-100 · In stock: 15 pcs · Low-stock level: 5 pcs')
    ).toBeTruthy()
  })

  it('hides low-stock level on a linked pack in VariantDialog and keeps saved value', async () => {
    const user = userEvent.setup()
    const pieceVariant: VariantDetail = {
      variantId: 1,
      variantName: 'Piece',
      sku: 'BISC-PC',
      unitCode: 'pcs',
      sellingPriceMinor: 1000,
      mrpMinor: 1000,
      costPriceMinor: 800,
      reorderLevelMilli: 10_000,
      barcodes: [],
      active: true,
      onHandMilli: 45_000,
      hasHistory: false,
      packLink: null
    }
    const boxVariant: VariantDetail = {
      variantId: 2,
      variantName: 'Box',
      sku: 'BISC-BOX',
      unitCode: 'box',
      sellingPriceMinor: 11_000,
      mrpMinor: 12_000,
      costPriceMinor: 9600,
      reorderLevelMilli: 3000,
      barcodes: [],
      active: true,
      onHandMilli: 0,
      hasHistory: false,
      packLink: { stockVariantId: 1, factorMilli: 12_000 }
    }
    const product: ProductDetail = {
      productId: 10,
      name: 'Biscuits',
      categoryId: null,
      taxClassId: 2,
      hsnCode: null,
      tracksInventory: true,
      returnable: true,
      active: true,
      createdAt: 0,
      updatedAt: 0,
      variants: [pieceVariant, boxVariant]
    }
    const listRow: ProductListItem = {
      variantId: 1,
      productId: 10,
      productName: 'Biscuits',
      variantName: 'Piece',
      sku: 'BISC-PC',
      barcodes: [],
      unitCode: 'pcs',
      categoryName: null,
      sellingPriceMinor: 1000,
      mrpMinor: 1000,
      tracksInventory: true,
      onHandMilli: 45_000,
      active: true
    }

    let savedUpdate: VariantUpdate | undefined
    fakeBackend.on('catalog:list-units', () => UNITS_WITH_BOX)
    fakeBackend.on('products:list', () => ({ items: [listRow], total: 1 }))
    fakeBackend.on('products:get', () => product)
    fakeBackend.on('products:update-variant', (input) => {
      savedUpdate = input
      return product
    })

    renderApp('/products')
    await user.click(await screen.findByText('Biscuits'))
    const productDialog = await screen.findByRole('dialog', { name: 'Biscuits' })

    // Unlinked pack keeps the Low-stock level field.
    await user.click(within(productDialog).getByRole('button', { name: 'Edit Piece' }))
    const pieceDialog = await screen.findByRole('dialog', { name: 'Edit Piece' })
    expect(within(pieceDialog).getByLabelText(/^Low-stock level/)).toBeTruthy()
    expect(within(pieceDialog).queryByText(/The low-stock level is set on/)).toBeNull()
    await user.click(within(pieceDialog).getByRole('button', { name: 'Cancel' }))

    // Linked pack hides the Low-stock level field and shows the Piece message instead.
    await user.click(within(productDialog).getByRole('button', { name: 'Edit Box' }))
    const boxDialog = await screen.findByRole('dialog', { name: 'Edit Box' })
    expect(within(boxDialog).queryByLabelText(/^Low-stock level/)).toBeNull()
    expect(within(boxDialog).queryByText('Low-stock level')).toBeNull()
    expect(within(boxDialog).getByText('The low-stock level is set on Piece.')).toBeTruthy()

    const priceInput = within(boxDialog).getByLabelText(/^Selling price/)
    await user.clear(priceInput)
    await user.type(priceInput, '115')
    await user.click(within(boxDialog).getByRole('button', { name: 'Save pack size' }))

    await waitFor(() => expect(savedUpdate).toBeDefined())
    expect(savedUpdate).toEqual({
      variantId: 2,
      variantName: 'Box',
      sku: 'BISC-BOX',
      unitCode: 'box',
      sellingPriceMinor: 11_500,
      mrpMinor: 12_000,
      costPriceMinor: 9600,
      reorderLevelMilli: 3000,
      location: null,
      barcodes: []
    })
  })
})
