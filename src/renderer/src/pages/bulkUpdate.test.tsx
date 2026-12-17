import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { BulkItemListFilter, BulkItemRow, CategorySummary } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { fakeBackend, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const CATEGORIES: CategorySummary[] = [
  { categoryId: 1, name: 'Staples', active: true, productCount: 60 },
  { categoryId: 2, name: 'Snacks', active: true, productCount: 60 }
]

function makeBulkItems(): BulkItemRow[] {
  const items: BulkItemRow[] = [
    {
      variantId: 1,
      productId: 1,
      name: 'Basmati Rice 1 kg',
      sku: 'ITEM-0001',
      unitCode: 'kg',
      allowsFraction: true,
      categoryId: 1,
      categoryName: 'Staples',
      packSizeCount: 2,
      sellingPriceMinor: 12000,
      mrpMinor: 15000,
      costPriceMinor: 9500,
      reorderLevelMilli: 5000,
      location: 'A1',
      tracksInventory: true
    },
    {
      variantId: 2,
      productId: 1,
      name: 'Basmati Rice 5 kg',
      sku: 'ITEM-0002',
      unitCode: 'kg',
      allowsFraction: true,
      categoryId: 1,
      categoryName: 'Staples',
      packSizeCount: 2,
      sellingPriceMinor: 55000,
      mrpMinor: 65000,
      costPriceMinor: 45000,
      reorderLevelMilli: 2000,
      location: 'A2',
      tracksInventory: true
    }
  ]
  for (let i = 3; i <= 120; i++) {
    const categoryId = i % 2 === 0 ? 2 : 1
    items.push({
      variantId: i,
      productId: i,
      name: `Product ${i}`,
      sku: `ITEM-${String(i).padStart(4, '0')}`,
      unitCode: 'pcs',
      allowsFraction: false,
      categoryId,
      categoryName: categoryId === 1 ? 'Staples' : 'Snacks',
      packSizeCount: 1,
      sellingPriceMinor: 4500,
      mrpMinor: 5000,
      costPriceMinor: 3000,
      reorderLevelMilli: 10000,
      location: null,
      tracksInventory: true
    })
  }
  return items
}

function setupBulkBackend(items = makeBulkItems()): void {
  fakeBackend.on('catalog:list-categories', () => CATEGORIES)
  fakeBackend.on('products:bulk-list', (filter: BulkItemListFilter) => {
    const q = (filter.search ?? '').trim().toLowerCase()
    const filtered = items.filter((item) => {
      if (filter.categoryId !== undefined && item.categoryId !== filter.categoryId) return false
      if (q && !item.name.toLowerCase().includes(q) && !item.sku.toLowerCase().includes(q)) {
        return false
      }
      return true
    })
    const offset = filter.offset ?? 0
    const limit = filter.limit ?? 50
    return {
      items: filtered.slice(offset, offset + limit),
      total: filtered.length
    }
  })
  fakeBackend.on('products:bulk-update', ({ items: changes }) => ({
    updatedItems: changes.length
  }))
}

describe('BulkUpdatePage', () => {
  beforeEach(() => {
    setupBulkBackend()
  })

  it('saves edits from two different pages after confirming the summary', async () => {
    const user = userEvent.setup()
    renderApp('/products/bulk')

    const priceInput = (await screen.findByLabelText(
      'Selling price of Product 3'
    )) as HTMLInputElement
    await user.clear(priceInput)
    await user.type(priceInput, '48')

    await user.click(screen.getByRole('button', { name: 'Next' }))
    const locationInput = (await screen.findByLabelText(
      'Location of Product 51'
    )) as HTMLInputElement
    await user.type(locationInput, 'Rack B')

    expect(screen.getByText('2 items changed')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Change 2 items?')).toBeTruthy()
    expect(dialog.textContent).toContain('1 selling price, 1 location')

    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }))

    await screen.findByText('2 items were changed.')
    expect(fakeBackend.callsTo('products:bulk-update')).toEqual([
      {
        items: [
          { variantId: 3, sellingPriceMinor: 4800 },
          { variantId: 51, location: 'Rack B' }
        ]
      }
    ])
    expect(screen.getByText('0 items changed')).toBeTruthy()
  })

  it('shows the old value on a changed cell and clears it when retyped', async () => {
    const user = userEvent.setup()
    renderApp('/products/bulk')

    const priceInput = (await screen.findByLabelText(
      'Selling price of Product 3'
    )) as HTMLInputElement
    await user.clear(priceInput)
    await user.type(priceInput, '49')

    expect(screen.getByText('was ₹45.00')).toBeTruthy()
    expect(screen.getByText('1 item changed')).toBeTruthy()

    await user.clear(priceInput)
    await user.type(priceInput, '45.00')

    expect(screen.queryByText('was ₹45.00')).toBeNull()
    expect(screen.getByText('0 items changed')).toBeTruthy()
  })

  it('blocks save with an alert and field message when selling price exceeds MRP', async () => {
    const user = userEvent.setup()
    renderApp('/products/bulk')

    const priceInput = (await screen.findByLabelText(
      'Selling price of Product 3'
    )) as HTMLInputElement
    await user.clear(priceInput)
    await user.type(priceInput, '60')

    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await screen.findByText('Check the marked items. Nothing was saved.')
    expect(screen.getByText("The selling price can't be more than the MRP")).toBeTruthy()
    expect(screen.getByLabelText('Selling price of Product 3').getAttribute('aria-invalid')).toBe(
      'true'
    )
    expect(fakeBackend.callsTo('products:bulk-update')).toHaveLength(0)
  })

  it('marks the item from a server validation error and keeps all edits', async () => {
    fakeBackend.on('products:bulk-update', () => {
      throw new AppError('VALIDATION_FAILED', '1 item has a problem. Nothing was saved.', [
        { path: 'items.1.categoryId', message: 'The category “Old” is archived' }
      ])
    })

    const user = userEvent.setup()
    renderApp('/products/bulk')

    const priceInput = (await screen.findByLabelText(
      'Selling price of Product 3'
    )) as HTMLInputElement
    await user.clear(priceInput)
    await user.type(priceInput, '48')

    const categorySelect = screen.getByLabelText('Category of Product 4') as HTMLSelectElement
    await user.selectOptions(categorySelect, '1')

    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }))

    await screen.findByText('1 item has a problem. Nothing was saved.')
    expect(screen.getByText('The category “Old” is archived')).toBeTruthy()
    expect(screen.getByLabelText('Category of Product 4').getAttribute('aria-invalid')).toBe('true')
    expect((screen.getByLabelText('Selling price of Product 3') as HTMLInputElement).value).toBe(
      '48'
    )
    expect((screen.getByLabelText('Category of Product 4') as HTMLSelectElement).value).toBe('1')
  })

  it('moves vertically within the same column on Enter, ArrowDown and ArrowUp', async () => {
    const user = userEvent.setup()
    renderApp('/products/bulk')

    const row0 = await screen.findByLabelText('Selling price of Basmati Rice 1 kg')
    const row1 = screen.getByLabelText('Selling price of Basmati Rice 5 kg')
    const row2 = screen.getByLabelText('Selling price of Product 3')

    await user.click(row0)
    await waitFor(() => expect(document.activeElement).toBe(row0))

    await user.keyboard('{Enter}')
    await waitFor(() => expect(document.activeElement).toBe(row1))

    await user.keyboard('{ArrowDown}')
    await waitFor(() => expect(document.activeElement).toBe(row2))

    await user.keyboard('{ArrowUp}')
    await waitFor(() => expect(document.activeElement).toBe(row1))
  })

  it('applies a category change to all pack sizes on screen and sends it once', async () => {
    const user = userEvent.setup()
    renderApp('/products/bulk')

    const cat1 = (await screen.findByLabelText(
      'Category of Basmati Rice 1 kg'
    )) as HTMLSelectElement
    const cat2 = screen.getByLabelText('Category of Basmati Rice 5 kg') as HTMLSelectElement

    await user.selectOptions(cat1, '2')

    expect(cat1.value).toBe('2')
    expect(cat2.value).toBe('2')
    expect(screen.getAllByText('Changes all 2 pack sizes')).toHaveLength(2)

    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }))

    await screen.findByText('2 items were changed.')
    expect(fakeBackend.callsTo('products:bulk-update')).toEqual([
      { items: [{ variantId: 1, categoryId: 2 }] }
    ])
  })

  it('asks before leaving with unsaved changes and skips prompt when clean', async () => {
    const user = userEvent.setup()
    const { router } = renderApp('/products/bulk')

    const priceInput = (await screen.findByLabelText(
      'Selling price of Product 3'
    )) as HTMLInputElement
    await user.clear(priceInput)
    await user.type(priceInput, '48')

    await user.click(screen.getByRole('button', { name: 'Back to products' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Leave without saving?')).toBeTruthy()

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(router.state.location.pathname).toBe('/products/bulk')
    expect((screen.getByLabelText('Selling price of Product 3') as HTMLInputElement).value).toBe(
      '48'
    )

    await user.click(screen.getByRole('button', { name: 'Back to products' }))
    const confirmLeave = await screen.findByRole('dialog')
    await user.click(within(confirmLeave).getByRole('button', { name: 'Leave' }))

    await screen.findByRole('heading', { name: 'Products' })
    expect(router.state.location.pathname).toBe('/products')

    await user.click(screen.getByRole('button', { name: 'Bulk update' }))
    await screen.findByRole('heading', { name: 'Bulk update' })
    await user.click(screen.getByRole('button', { name: 'Back to products' }))

    await screen.findByRole('heading', { name: 'Products' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('asks before undoing all changes and clears them when confirmed', async () => {
    const user = userEvent.setup()
    renderApp('/products/bulk')

    const priceInput = (await screen.findByLabelText(
      'Selling price of Product 3'
    )) as HTMLInputElement
    await user.clear(priceInput)
    await user.type(priceInput, '48')

    await user.click(screen.getByRole('button', { name: 'Undo all changes' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Undo all changes?')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Undo all changes' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((screen.getByLabelText('Selling price of Product 3') as HTMLInputElement).value).toBe(
      '45.00'
    )
    expect(screen.getByText('0 items changed')).toBeTruthy()
    const undoBtn = screen.getByRole('button', { name: 'Undo all changes' }) as HTMLButtonElement
    const saveBtn = screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement
    expect(undoBtn.disabled).toBe(true)
    expect(saveBtn.disabled).toBe(true)
  })

  it('hides the Bulk update button and denies access without product.manage', async () => {
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    renderApp('/products')

    await screen.findByRole('heading', { name: 'Products' })
    expect(screen.queryByRole('button', { name: 'Bulk update' })).toBeNull()

    cleanup()
    renderApp('/products/bulk')
    await screen.findByText("You don't have access to Bulk update")
  })

  it('lists changed items remembered across pages when Only changed items is checked', async () => {
    const user = userEvent.setup()
    renderApp('/products/bulk')

    const priceInput = (await screen.findByLabelText(
      'Selling price of Product 3'
    )) as HTMLInputElement
    await user.clear(priceInput)
    await user.type(priceInput, '48')

    await user.click(screen.getByRole('button', { name: 'Next' }))
    const locationInput = (await screen.findByLabelText(
      'Location of Product 51'
    )) as HTMLInputElement
    await user.type(locationInput, 'Rack B')

    const checkbox = screen.getByRole('checkbox', { name: 'Only changed items (2)' })
    await user.click(checkbox)

    expect(screen.getByLabelText('Selling price of Product 3')).toBeTruthy()
    expect(screen.getByLabelText('Location of Product 51')).toBeTruthy()
    expect(screen.queryByLabelText('Location of Product 52')).toBeNull()
  })
})
