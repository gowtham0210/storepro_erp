import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type {
  NewProduct,
  ProductDetail,
  ProductFieldInfo,
  ProductListItem,
  ProductUpdate
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { fakeBackend, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const RICE: ProductListItem = {
  variantId: 11,
  productId: 1,
  productName: 'Sona Masoori Rice',
  variantName: '5 kg',
  sku: 'RICE-5',
  barcodes: [],
  unitCode: 'pcs',
  categoryName: 'Staples',
  sellingPriceMinor: 32000,
  mrpMinor: 34000,
  tracksInventory: true,
  onHandMilli: 12_000,
  active: true
}

function detailOf(
  input: NewProduct,
  productId = 7,
  fields: readonly ProductFieldInfo[] = []
): ProductDetail {
  const byId = new Map(fields.map((f) => [f.productFieldId, f]))
  const customValues = (input.customValues ?? [])
    .filter((entry): entry is { productFieldId: number; value: string } => entry.value !== null)
    .map((entry) => ({
      productFieldId: entry.productFieldId,
      name: byId.get(entry.productFieldId)?.name ?? '',
      value: entry.value
    }))
  return {
    productId,
    name: input.name,
    categoryId: input.categoryId,
    taxClassId: input.taxClassId,
    hsnCode: input.hsnCode,
    tracksInventory: input.tracksInventory,
    returnable: input.returnable ?? true,
    active: true,
    createdAt: 0,
    updatedAt: 0,
    variants: input.variants.map((variant, index) => ({
      ...variant,
      variantId: 100 + index,
      sku: variant.sku ?? `ITEM-0010${index}`,
      location: variant.location ?? null,
      active: true,
      onHandMilli: 0,
      hasHistory: false
    })),
    customValues
  }
}

function sortedFields(fields: readonly ProductFieldInfo[]): ProductFieldInfo[] {
  return [...fields].sort(
    (a, b) => Number(b.active) - Number(a.active) || a.productFieldId - b.productFieldId
  )
}

describe('custom product fields (Task 2.5)', () => {
  it('adds, renames, switches off and switches on fields in the dialog', async () => {
    const user = userEvent.setup()
    let nextId = 1
    let fields: ProductFieldInfo[] = []

    fakeBackend.on('catalog:list-fields', () => sortedFields(fields))
    fakeBackend.on('catalog:create-field', ({ name }) => {
      const created: ProductFieldInfo = { productFieldId: nextId++, name, active: true }
      fields = [...fields, created]
      return created
    })
    fakeBackend.on('catalog:rename-field', ({ productFieldId, name }) => {
      fields = fields.map((f) => (f.productFieldId === productFieldId ? { ...f, name } : f))
      return fields.find((f) => f.productFieldId === productFieldId)!
    })
    fakeBackend.on('catalog:set-field-active', ({ productFieldId, active }) => {
      fields = fields.map((f) => (f.productFieldId === productFieldId ? { ...f, active } : f))
      return fields.find((f) => f.productFieldId === productFieldId)!
    })

    renderApp('/products')
    await user.click(await screen.findByRole('button', { name: 'Fields' }))
    const dialog = await screen.findByRole('dialog', { name: 'Your own fields' })
    expect(
      within(dialog).getByText(
        'Up to 6 details of your own for each product, such as Brand or Colour. They also work in item search.'
      )
    ).toBeTruthy()

    await user.type(within(dialog).getByLabelText('New field'), 'Brand')
    await user.click(within(dialog).getByRole('button', { name: 'Add' }))
    expect(await within(dialog).findByText('Brand')).toBeTruthy()
    expect(fakeBackend.callsTo('catalog:create-field')).toEqual([{ name: 'Brand' }])

    await user.click(within(dialog).getByRole('button', { name: 'Rename Brand' }))
    const renameInput = within(dialog).getByLabelText('New name for Brand')
    await user.clear(renameInput)
    await user.type(renameInput, 'Make')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText('Make')).toBeTruthy()
    expect(fakeBackend.callsTo('catalog:rename-field')).toEqual([
      { productFieldId: 1, name: 'Make' }
    ])

    await user.click(within(dialog).getByRole('button', { name: 'Switch off Make' }))
    expect(await within(dialog).findByText('Switched off')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Switch on Make' })).toBeTruthy()
    expect(fakeBackend.callsTo('catalog:set-field-active')).toContainEqual({
      productFieldId: 1,
      active: false
    })

    await user.click(within(dialog).getByRole('button', { name: 'Switch on Make' }))
    await waitFor(() => expect(within(dialog).queryByText('Switched off')).toBeNull())
    expect(within(dialog).getByRole('button', { name: 'Switch off Make' })).toBeTruthy()
    expect(fakeBackend.callsTo('catalog:set-field-active')).toContainEqual({
      productFieldId: 1,
      active: true
    })
  })

  it('replaces the add form with the limit text at 6 active fields', async () => {
    const user = userEvent.setup()
    let fields: ProductFieldInfo[] = [
      'Brand',
      'Colour',
      'Material',
      'Size',
      'Origin',
      'Season'
    ].map((name, index) => ({
      productFieldId: index + 1,
      name,
      active: true
    }))
    fakeBackend.on('catalog:list-fields', () => sortedFields(fields))
    fakeBackend.on('catalog:set-field-active', ({ productFieldId, active }) => {
      fields = fields.map((f) => (f.productFieldId === productFieldId ? { ...f, active } : f))
      return fields.find((f) => f.productFieldId === productFieldId)!
    })

    renderApp('/products')
    await user.click(await screen.findByRole('button', { name: 'Fields' }))
    const dialog = await screen.findByRole('dialog', { name: 'Your own fields' })

    expect(
      await within(dialog).findByText(
        'You have 6 fields, the most a shop can have. Switch one off to add another.'
      )
    ).toBeTruthy()
    expect(within(dialog).queryByLabelText('New field')).toBeNull()

    await user.click(within(dialog).getByRole('button', { name: 'Switch off Season' }))
    expect(await within(dialog).findByLabelText('New field')).toBeTruthy()
    expect(within(dialog).queryByText(/You have 6 fields/)).toBeNull()
  })

  it('lets a user without product.manage view fields without editing controls', async () => {
    const user = userEvent.setup()
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    fakeBackend.on('catalog:list-fields', () => [
      { productFieldId: 1, name: 'Brand', active: true },
      { productFieldId: 2, name: 'Colour', active: false }
    ])

    renderApp('/products')
    await user.click(await screen.findByRole('button', { name: 'Fields' }))
    const dialog = await screen.findByRole('dialog', { name: 'Your own fields' })
    expect(await within(dialog).findByText('Brand')).toBeTruthy()
    expect(within(dialog).getByText('Colour')).toBeTruthy()
    expect(within(dialog).getByText('Switched off')).toBeTruthy()
    expect(within(dialog).queryByLabelText('New field')).toBeNull()
    expect(within(dialog).queryByRole('button', { name: /Rename/ })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: /Switch/ })).toBeNull()
  })

  it('shows active fields on a new product in order and sends only filled values', async () => {
    const user = userEvent.setup()
    const fields: ProductFieldInfo[] = [
      { productFieldId: 1, name: 'Brand', active: true },
      { productFieldId: 2, name: 'Colour', active: true },
      { productFieldId: 3, name: 'Old tag', active: false }
    ]
    let created: NewProduct | undefined
    fakeBackend.on('catalog:list-fields', () => fields)
    fakeBackend.on('products:create', (input) => {
      created = input
      return detailOf(input, 7, fields)
    })
    fakeBackend.on('products:get', () => detailOf(created!, 7, fields))

    renderApp('/products')
    await user.click(await screen.findByRole('button', { name: 'Add product' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add product' })

    expect(await within(dialog).findByText('Your own fields')).toBeTruthy()
    const brandInput = within(dialog).getByLabelText('Brand') as HTMLInputElement
    const colourInput = within(dialog).getByLabelText('Colour') as HTMLInputElement
    expect(brandInput.maxLength).toBe(80)
    expect(within(dialog).queryByLabelText('Old tag')).toBeNull()
    expect(
      Boolean(brandInput.compareDocumentPosition(colourInput) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)

    await user.type(within(dialog).getByLabelText(/^Product name/), 'Cotton Shirt')
    await user.type(within(dialog).getByLabelText(/^Selling price/), '499')
    await user.type(brandInput, '  Linen Club  ')
    await user.click(within(dialog).getByRole('button', { name: 'Add product' }))

    await waitFor(() => expect(created).toBeDefined())
    expect(created?.customValues).toEqual([{ productFieldId: 1, value: 'Linen Club' }])
  })

  it('shows saved custom values when editing, sends changes, and sends null when cleared', async () => {
    const user = userEvent.setup()
    const fields: ProductFieldInfo[] = [
      { productFieldId: 1, name: 'Brand', active: true },
      { productFieldId: 2, name: 'Colour', active: true }
    ]
    let product = detailOf(
      {
        name: 'Sona Masoori Rice',
        categoryId: null,
        taxClassId: 2,
        hsnCode: '1006',
        tracksInventory: true,
        customValues: [{ productFieldId: 1, value: 'Tata' }],
        variants: [
          {
            variantName: '5 kg',
            sku: 'RICE-5',
            unitCode: 'pcs',
            sellingPriceMinor: 32000,
            mrpMinor: 34000,
            costPriceMinor: null,
            reorderLevelMilli: null,
            barcodes: []
          }
        ]
      },
      1,
      fields
    )
    const updates: ProductUpdate[] = []

    fakeBackend.on('catalog:list-fields', () => fields)
    fakeBackend.on('products:list', () => ({ items: [RICE], total: 1 }))
    fakeBackend.on('products:get', () => product)
    fakeBackend.on('products:update', (input) => {
      updates.push(input)
      const byId = new Map(fields.map((f) => [f.productFieldId, f]))
      product = {
        ...product,
        name: input.name,
        customValues: (input.customValues ?? [])
          .filter(
            (entry): entry is { productFieldId: number; value: string } => entry.value !== null
          )
          .map((entry) => ({
            productFieldId: entry.productFieldId,
            name: byId.get(entry.productFieldId)?.name ?? '',
            value: entry.value
          }))
      }
      return product
    })

    renderApp('/products')
    await user.click(await screen.findByText('Sona Masoori Rice'))
    const dialog = await screen.findByRole('dialog', { name: 'Sona Masoori Rice' })

    const brandInput = (await within(dialog).findByLabelText('Brand')) as HTMLInputElement
    const colourInput = within(dialog).getByLabelText('Colour') as HTMLInputElement
    const saveButton = within(dialog).getByRole('button', { name: 'Save product' })
    expect(brandInput.value).toBe('Tata')
    expect(colourInput.value).toBe('')
    expect(saveButton.matches(':disabled')).toBe(true)

    await user.clear(brandInput)
    await user.type(brandInput, 'Aashirvaad')
    await user.type(colourInput, 'White')
    expect(within(dialog).getByText('Unsaved changes')).toBeTruthy()
    expect(saveButton.matches(':disabled')).toBe(false)

    await user.click(saveButton)
    await waitFor(() => expect(updates.length).toBe(1))
    expect(updates[0]?.customValues).toEqual([
      { productFieldId: 1, value: 'Aashirvaad' },
      { productFieldId: 2, value: 'White' }
    ])
    await waitFor(() => expect(within(dialog).queryByText('Unsaved changes')).toBeNull())

    await user.clear(brandInput)
    await user.click(within(dialog).getByRole('button', { name: 'Save product' }))
    await waitFor(() => expect(updates.length).toBe(2))
    expect(updates[1]?.customValues).toEqual([
      { productFieldId: 1, value: null },
      { productFieldId: 2, value: 'White' }
    ])
  })

  it('hides the custom fields heading and sends no customValues when there are no active fields', async () => {
    const user = userEvent.setup()
    let created: NewProduct | undefined
    let updated: ProductUpdate | undefined
    const product = detailOf(
      {
        name: 'Sona Masoori Rice',
        categoryId: null,
        taxClassId: 2,
        hsnCode: null,
        tracksInventory: true,
        variants: [
          {
            variantName: '5 kg',
            sku: 'RICE-5',
            unitCode: 'pcs',
            sellingPriceMinor: 32000,
            mrpMinor: null,
            costPriceMinor: null,
            reorderLevelMilli: null,
            barcodes: []
          }
        ]
      },
      1
    )

    fakeBackend.on('catalog:list-fields', () => [])
    fakeBackend.on('products:list', () => ({ items: [RICE], total: 1 }))
    fakeBackend.on('products:get', ({ productId }) =>
      productId === 7 && created ? detailOf(created, 7) : product
    )
    fakeBackend.on('products:create', (input) => {
      created = input
      return detailOf(input, 7)
    })
    fakeBackend.on('products:update', (input) => {
      updated = input
      return { ...product, name: input.name }
    })

    renderApp('/products')
    await user.click(await screen.findByRole('button', { name: 'Add product' }))
    const addDialog = await screen.findByRole('dialog', { name: 'Add product' })
    expect(within(addDialog).queryByText('Your own fields')).toBeNull()

    await user.type(within(addDialog).getByLabelText(/^Product name/), 'Plain Salt')
    await user.type(within(addDialog).getByLabelText(/^Selling price/), '20')
    await user.click(within(addDialog).getByRole('button', { name: 'Add product' }))
    await waitFor(() => expect(created).toBeDefined())
    expect('customValues' in created!).toBe(false)

    const createdDialog = await screen.findByRole('dialog', { name: 'Plain Salt' })
    await user.click(within(createdDialog).getAllByRole('button', { name: 'Close' })[0]!)
    await user.click(await screen.findByText('Sona Masoori Rice'))
    const editDialog = await screen.findByRole('dialog', { name: 'Sona Masoori Rice' })
    expect(within(editDialog).queryByText('Your own fields')).toBeNull()

    const nameInput = within(editDialog).getByLabelText(/^Product name/)
    await user.clear(nameInput)
    await user.type(nameInput, 'Idli Rice')
    await user.click(within(editDialog).getByRole('button', { name: 'Save product' }))
    await waitFor(() => expect(updated).toBeDefined())
    expect('customValues' in updated!).toBe(false)
  })

  it('shows Brand and its value read-only for a user without product.manage', async () => {
    const user = userEvent.setup()
    const fields: ProductFieldInfo[] = [{ productFieldId: 1, name: 'Brand', active: true }]
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    fakeBackend.on('catalog:list-fields', () => fields)
    fakeBackend.on('products:list', () => ({ items: [RICE], total: 1 }))
    fakeBackend.on('products:get', () =>
      detailOf(
        {
          name: 'Sona Masoori Rice',
          categoryId: null,
          taxClassId: 2,
          hsnCode: null,
          tracksInventory: true,
          customValues: [{ productFieldId: 1, value: 'Tata' }],
          variants: [
            {
              variantName: '5 kg',
              sku: 'RICE-5',
              unitCode: 'pcs',
              sellingPriceMinor: 32000,
              mrpMinor: null,
              costPriceMinor: null,
              reorderLevelMilli: null,
              barcodes: []
            }
          ]
        },
        1,
        fields
      )
    )

    renderApp('/products')
    await user.click(await screen.findByText('Sona Masoori Rice'))
    const dialog = await screen.findByRole('dialog', { name: 'Sona Masoori Rice' })
    const brandInput = (await within(dialog).findByLabelText('Brand')) as HTMLInputElement
    expect(brandInput.value).toBe('Tata')
    expect(brandInput.matches(':disabled')).toBe(true)
  })

  it('shows main-process customValues errors near the fields', async () => {
    const user = userEvent.setup()
    const fields: ProductFieldInfo[] = [{ productFieldId: 1, name: 'Brand', active: true }]
    fakeBackend.on('catalog:list-fields', () => fields)
    fakeBackend.on('products:create', () => {
      const message = 'Choose one of the shop’s fields'
      throw new AppError('VALIDATION_FAILED', message, [{ path: 'customValues', message }])
    })

    renderApp('/products')
    await user.click(await screen.findByRole('button', { name: 'Add product' }))
    const addDialog = await screen.findByRole('dialog', { name: 'Add product' })
    await user.type(within(addDialog).getByLabelText(/^Product name/), 'Soap')
    await user.type(within(addDialog).getByLabelText(/^Selling price/), '30')
    await user.type(within(addDialog).getByLabelText('Brand'), 'Lux')
    await user.click(within(addDialog).getByRole('button', { name: 'Add product' }))
    expect(await within(addDialog).findByText('Choose one of the shop’s fields')).toBeTruthy()
  })

  it('avoids sending customValues if loading the shop fields fails', async () => {
    const user = userEvent.setup()
    const fields: ProductFieldInfo[] = [{ productFieldId: 1, name: 'Brand', active: true }]
    let updated: ProductUpdate | undefined
    const product = detailOf(
      {
        name: 'Sona Masoori Rice',
        categoryId: null,
        taxClassId: 2,
        hsnCode: null,
        tracksInventory: true,
        customValues: [{ productFieldId: 1, value: 'Tata' }],
        variants: [
          {
            variantName: '5 kg',
            sku: 'RICE-5',
            unitCode: 'pcs',
            sellingPriceMinor: 32000,
            mrpMinor: null,
            costPriceMinor: null,
            reorderLevelMilli: null,
            barcodes: []
          }
        ]
      },
      1,
      fields
    )
    fakeBackend.on('catalog:list-fields', () => {
      throw new AppError('INTERNAL', 'Failed to load fields')
    })
    fakeBackend.on('products:list', () => ({ items: [RICE], total: 1 }))
    fakeBackend.on('products:get', () => product)
    fakeBackend.on('products:update', (input) => {
      updated = input
      return { ...product, name: input.name }
    })

    renderApp('/products')
    await user.click(await screen.findByText('Sona Masoori Rice'))
    const editDialog = await screen.findByRole('dialog', { name: 'Sona Masoori Rice' })
    expect(within(editDialog).queryByText('Your own fields')).toBeNull()
    const nameInput = within(editDialog).getByLabelText(/^Product name/)
    await user.clear(nameInput)
    await user.type(nameInput, 'Basmati Rice')
    await user.click(within(editDialog).getByRole('button', { name: 'Save product' }))
    await waitFor(() => expect(updated).toBeDefined())
    expect('customValues' in updated!).toBe(false)
  })
})
