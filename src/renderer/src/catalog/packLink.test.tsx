import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { ProductDetail, ProductListItem, UnitInfo, VariantDetail } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { fakeBackend, UNITS, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const UNITS_WITH_BOX: UnitInfo[] = [
  ...UNITS,
  { unitCode: 'box', name: 'Boxes', allowsFraction: false, inUse: false }
]

const BISCUITS_ROW: ProductListItem = {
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

function makeVariant(overrides: Partial<VariantDetail> & { variantId: number }): VariantDetail {
  return {
    variantName: 'Piece',
    sku: `SKU-${overrides.variantId}`,
    unitCode: 'pcs',
    sellingPriceMinor: 1000,
    mrpMinor: 1000,
    costPriceMinor: null,
    reorderLevelMilli: null,
    barcodes: [],
    active: true,
    onHandMilli: 0,
    hasHistory: false,
    packLink: null,
    ...overrides
  }
}

function makeProduct(overrides: Partial<ProductDetail> = {}): ProductDetail {
  return {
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
    variants: [
      makeVariant({ variantId: 1, variantName: 'Piece', unitCode: 'pcs', onHandMilli: 7000 }),
      makeVariant({
        variantId: 2,
        variantName: 'Box',
        unitCode: 'box',
        sellingPriceMinor: 11_000,
        mrpMinor: 12_000,
        onHandMilli: 5000
      })
    ],
    ...overrides
  }
}

/** A function is asked again on each request, so a test can change the product as it goes. */
async function openProduct(product: ProductDetail | (() => ProductDetail)) {
  cleanup()
  fakeBackend.on('catalog:list-units', () => UNITS_WITH_BOX)
  fakeBackend.on('products:list', () => ({ items: [BISCUITS_ROW], total: 1 }))
  fakeBackend.on('products:get', () => (typeof product === 'function' ? product() : product))
  const user = userEvent.setup()
  renderApp('/products')
  await user.click(await screen.findByText('Biscuits'))
  const dialog = await screen.findByRole('dialog', { name: 'Biscuits' })
  return { user, dialog }
}

describe('pack linking in ProductDialog', () => {
  it('shows Link / Change link buttons according to permissions, product state and links', async () => {
    const product = makeProduct({
      variants: [
        makeVariant({ variantId: 1, variantName: 'Piece', unitCode: 'pcs', onHandMilli: 45_000 }),
        makeVariant({
          variantId: 2,
          variantName: 'Box',
          unitCode: 'box',
          packLink: { stockVariantId: 1, factorMilli: 12_000 }
        }),
        makeVariant({ variantId: 3, variantName: 'Carton', unitCode: 'box', onHandMilli: 0 })
      ]
    })
    const { dialog } = await openProduct(() => product)
    expect(within(dialog).queryByRole('button', { name: 'Link Piece' })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Change link of Box' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Link Carton' })).toBeTruthy()
  })

  it('hides Link when product is archived, untracked, has one active pack, or user lacks permission', async () => {
    // Untracked product
    const untracked = makeProduct({
      tracksInventory: false,
      variants: [
        makeVariant({ variantId: 1, variantName: 'Piece', unitCode: 'pcs', onHandMilli: null }),
        makeVariant({ variantId: 2, variantName: 'Box', unitCode: 'box', onHandMilli: null })
      ]
    })
    const first = await openProduct(untracked)
    expect(within(first.dialog).queryByRole('button', { name: /Link/ })).toBeNull()

    // Archived product keeps Change link on already-linked pack, hides Link on unlinked pack
    fakeBackend.reset()
    const archivedWithLink = makeProduct({
      active: false,
      variants: [
        makeVariant({ variantId: 1, variantName: 'Piece', unitCode: 'pcs', onHandMilli: 12_000 }),
        makeVariant({
          variantId: 2,
          variantName: 'Box',
          unitCode: 'box',
          packLink: { stockVariantId: 1, factorMilli: 12_000 }
        }),
        makeVariant({ variantId: 3, variantName: 'Carton', unitCode: 'box', onHandMilli: 0 })
      ]
    })
    const second = await openProduct(archivedWithLink)
    expect(within(second.dialog).getByRole('button', { name: 'Change link of Box' })).toBeTruthy()
    expect(within(second.dialog).queryByRole('button', { name: 'Link Carton' })).toBeNull()

    // Only one active pack
    fakeBackend.reset()
    const oneActive = makeProduct({
      variants: [
        makeVariant({ variantId: 1, variantName: 'Piece', unitCode: 'pcs', active: false }),
        makeVariant({ variantId: 2, variantName: 'Box', unitCode: 'box', active: true })
      ]
    })
    const third = await openProduct(oneActive)
    expect(within(third.dialog).queryByRole('button', { name: /Link/ })).toBeNull()

    // Cashier cannot manage products
    fakeBackend.reset()
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    const linked = makeProduct({
      variants: [
        makeVariant({ variantId: 1, variantName: 'Piece', unitCode: 'pcs', onHandMilli: 12_000 }),
        makeVariant({
          variantId: 2,
          variantName: 'Box',
          unitCode: 'box',
          packLink: { stockVariantId: 1, factorMilli: 12_000 }
        })
      ]
    })
    const fourth = await openProduct(linked)
    expect(within(fourth.dialog).queryByRole('button', { name: /Change link|Link/ })).toBeNull()
  })

  it('shows linked rate text and combined stock in the product table', async () => {
    const linked = makeProduct({
      variants: [
        makeVariant({ variantId: 1, variantName: 'Piece', unitCode: 'pcs', onHandMilli: 45_000 }),
        makeVariant({
          variantId: 2,
          variantName: 'Box',
          unitCode: 'box',
          sku: 'BISC-BOX',
          onHandMilli: 0,
          packLink: { stockVariantId: 1, factorMilli: 12_000 }
        })
      ]
    })
    const { dialog } = await openProduct(linked)
    const table = within(dialog).getByRole('table', { name: 'Pack sizes of Biscuits' })
    const boxRow = within(table).getByText('Box').closest('tr')!
    expect(boxRow.textContent).toContain('1 box = 12 pcs · shares stock with Piece')
    expect(boxRow.textContent).toContain('3 box + 9 pcs')
    const pieceRow = within(table).getByText('Piece').closest('tr')!
    expect(pieceRow.textContent).toContain('45 pcs')
  })

  it('shows live stock preview, submits link payload, and updates the table', async () => {
    let product = makeProduct()
    fakeBackend.on('products:link-pack', (input) => {
      product = makeProduct({
        variants: [
          makeVariant({ variantId: 1, variantName: 'Piece', unitCode: 'pcs', onHandMilli: 67_000 }),
          makeVariant({
            variantId: 2,
            variantName: 'Box',
            unitCode: 'box',
            onHandMilli: 0,
            packLink: { stockVariantId: input.stockVariantId, factorMilli: input.factorMilli }
          })
        ]
      })
      return product
    })

    const { user, dialog } = await openProduct(() => product)
    await user.click(within(dialog).getByRole('button', { name: 'Link Box' }))
    const linkDialog = await screen.findByRole('dialog', { name: 'Link Box' })

    expect(
      within(linkDialog).getByText(
        'Buy in boxes and sell in pieces. Both use one stock, kept in the smaller pack.'
      )
    ).toBeTruthy()
    expect(within(linkDialog).queryByText('Stock after linking')).toBeNull()

    const qtyInput = within(linkDialog).getByLabelText('How many')
    await user.type(qtyInput, '1')
    expect(within(linkDialog).queryByText('Stock after linking')).toBeNull()

    await user.clear(qtyInput)
    await user.type(qtyInput, '12')
    expect(within(linkDialog).getByText('Stock after linking')).toBeTruthy()
    expect(
      within(linkDialog).getByText('5 box become 60 pcs. Piece goes from 7 to 67 pcs.')
    ).toBeTruthy()

    await user.click(within(linkDialog).getByRole('button', { name: 'Link packs' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('products:link-pack')).toEqual([
        { variantId: 2, stockVariantId: 1, factorMilli: 12_000 }
      ])
    )
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Link Box' })).toBeNull())
    expect(await screen.findByText('Box is now linked to Piece.')).toBeTruthy()
    expect(await within(dialog).findByText('1 box = 12 pcs · shares stock with Piece')).toBeTruthy()
  })

  it('shows no-stock message when the pack has zero stock and blocks fraction-unit larger packs', async () => {
    const product = makeProduct({
      variants: [
        makeVariant({ variantId: 1, variantName: 'Piece', unitCode: 'pcs', onHandMilli: 7000 }),
        makeVariant({ variantId: 2, variantName: 'Box', unitCode: 'box', onHandMilli: 0 }),
        makeVariant({ variantId: 3, variantName: 'Loose', unitCode: 'kg', onHandMilli: 0 })
      ]
    })
    const { user, dialog } = await openProduct(() => product)

    await user.click(within(dialog).getByRole('button', { name: 'Link Box' }))
    const boxDialog = await screen.findByRole('dialog', { name: 'Link Box' })
    expect(within(boxDialog).getByText('Box has no stock now, so nothing is moved.')).toBeTruthy()
    await user.click(within(boxDialog).getByRole('button', { name: 'Cancel' }))

    await user.click(within(dialog).getByRole('button', { name: 'Link Loose' }))
    const looseDialog = await screen.findByRole('dialog', { name: 'Link Loose' })
    expect(
      within(looseDialog).getByText(
        'Boxes are sold in whole numbers. Edit this pack size and choose a unit such as Box or Pack first.'
      )
    ).toBeTruthy()
    expect(within(looseDialog).queryByLabelText('How many')).toBeNull()
  })

  it('refuses 2.5 for pcs and allows 2.5 for kg', async () => {
    const product = makeProduct({
      variants: [
        makeVariant({ variantId: 1, variantName: 'Piece', unitCode: 'pcs', onHandMilli: 7000 }),
        makeVariant({ variantId: 2, variantName: 'Loose', unitCode: 'kg', onHandMilli: 5000 }),
        makeVariant({ variantId: 3, variantName: 'Box', unitCode: 'box', onHandMilli: 0 })
      ]
    })
    fakeBackend.on('products:link-pack', () => product)

    const { user, dialog } = await openProduct(() => product)
    await user.click(within(dialog).getByRole('button', { name: 'Link Box' }))
    const linkDialog = await screen.findByRole('dialog', { name: 'Link Box' })

    const qtyInput = within(linkDialog).getByLabelText('How many')
    await user.type(qtyInput, '2.5')
    await user.click(within(linkDialog).getByRole('button', { name: 'Link packs' }))

    expect(
      await within(linkDialog).findByText('This unit can only be sold in whole numbers')
    ).toBeTruthy()
    expect(qtyInput.getAttribute('aria-invalid')).toBe('true')
    expect(fakeBackend.callsTo('products:link-pack')).toEqual([])

    await user.selectOptions(within(linkDialog).getByLabelText('Smaller pack'), '2')
    await user.click(within(linkDialog).getByRole('button', { name: 'Link packs' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('products:link-pack')).toEqual([
        { variantId: 3, stockVariantId: 2, factorMilli: 2500 }
      ])
    )
  })

  it('keeps server errors visible inside the dialog', async () => {
    const product = makeProduct()
    fakeBackend.on('products:link-pack', () => {
      throw new AppError('CONFLICT', 'Items with serial numbers cannot be linked.', [
        { path: 'variantId', message: 'Items with serial numbers cannot be linked.' }
      ])
    })

    const { user, dialog } = await openProduct(() => product)
    await user.click(within(dialog).getByRole('button', { name: 'Link Box' }))
    const linkDialog = await screen.findByRole('dialog', { name: 'Link Box' })

    await user.type(within(linkDialog).getByLabelText('How many'), '12')
    await user.click(within(linkDialog).getByRole('button', { name: 'Link packs' }))

    expect(
      await within(linkDialog).findByText('Items with serial numbers cannot be linked.')
    ).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'Link Box' })).toBeTruthy()
  })

  it('supports changing the link rate and removing the link', async () => {
    let product = makeProduct({
      variants: [
        makeVariant({ variantId: 1, variantName: 'Piece', unitCode: 'pcs', onHandMilli: 48_000 }),
        makeVariant({
          variantId: 2,
          variantName: 'Box',
          unitCode: 'box',
          onHandMilli: 0,
          packLink: { stockVariantId: 1, factorMilli: 12_000 }
        })
      ]
    })
    fakeBackend.on('products:link-pack', (input) => {
      product = makeProduct({
        variants: [
          makeVariant({ variantId: 1, variantName: 'Piece', unitCode: 'pcs', onHandMilli: 48_000 }),
          makeVariant({
            variantId: 2,
            variantName: 'Box',
            unitCode: 'box',
            onHandMilli: 0,
            packLink: { stockVariantId: input.stockVariantId, factorMilli: input.factorMilli }
          })
        ]
      })
      return product
    })
    fakeBackend.on('products:unlink-pack', () => {
      product = makeProduct({
        variants: [
          makeVariant({ variantId: 1, variantName: 'Piece', unitCode: 'pcs', onHandMilli: 48_000 }),
          makeVariant({
            variantId: 2,
            variantName: 'Box',
            unitCode: 'box',
            onHandMilli: 0,
            packLink: null
          })
        ]
      })
      return product
    })

    const { user, dialog } = await openProduct(() => product)
    await user.click(within(dialog).getByRole('button', { name: 'Change link of Box' }))
    const editLinkDialog = await screen.findByRole('dialog', { name: 'Link Box' })

    const select = within(editLinkDialog).getByLabelText('Smaller pack') as HTMLSelectElement
    expect(select.disabled).toBe(true)
    expect(
      within(editLinkDialog).getByText(
        'New bills and purchases use the new number. Old bills keep the number they were made with. The pieces in stock do not change.'
      )
    ).toBeTruthy()

    const qtyInput = within(editLinkDialog).getByLabelText('How many') as HTMLInputElement
    expect(qtyInput.value).toBe('12')
    await user.clear(qtyInput)
    await user.type(qtyInput, '24')
    await user.click(within(editLinkDialog).getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('products:link-pack')).toEqual([
        { variantId: 2, stockVariantId: 1, factorMilli: 24_000 }
      ])
    )
    expect(await screen.findByText('Link changed.')).toBeTruthy()
    expect(await within(dialog).findByText('1 box = 24 pcs · shares stock with Piece')).toBeTruthy()

    await user.click(within(dialog).getByRole('button', { name: 'Change link of Box' }))
    const removeFromDialog = await screen.findByRole('dialog', { name: 'Link Box' })
    await user.click(within(removeFromDialog).getByRole('button', { name: 'Remove link' }))

    const confirmDialog = await screen.findByRole('dialog', { name: 'Remove the link?' })
    expect(
      within(confirmDialog).getByText(
        'The stock stays with Piece. Box starts again with no stock of its own.'
      )
    ).toBeTruthy()
    await user.click(within(confirmDialog).getByRole('button', { name: 'Remove link' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('products:unlink-pack')).toEqual([{ variantId: 2 }])
    )
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Link Box' })).toBeNull())
    expect(await screen.findByText('Link removed.')).toBeTruthy()
    expect(within(dialog).queryByText(/shares stock with/)).toBeNull()
  })
})
