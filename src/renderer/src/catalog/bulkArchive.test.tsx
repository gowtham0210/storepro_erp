import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { ProductDetail, ProductListItem } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { formatStoreTime } from '@shared/storeTime'
import { fakeBackend, STORE, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const NOW = Date.UTC(2026, 11, 16, 12, 0)
const DAY_MS = 86_400_000

interface MockItem extends ProductListItem {
  lastSoldAt: number | null
}

function makeItems(count: number, configure?: (items: MockItem[]) => void): MockItem[] {
  const items: MockItem[] = Array.from({ length: count }, (_, index) => {
    const id = index + 1
    return {
      variantId: id,
      productId: id,
      productName: `Item ${String(id).padStart(2, '0')}`,
      variantName: null,
      sku: `SKU-${String(id).padStart(3, '0')}`,
      barcodes: [],
      unitCode: 'pcs',
      categoryName: 'Staples',
      sellingPriceMinor: 1000,
      mrpMinor: null,
      tracksInventory: true,
      onHandMilli: 0,
      active: true,
      productActive: true,
      variantActive: true,
      lastSoldAt: null
    }
  })
  configure?.(items)
  return items
}

function setupCatalog(count = 60, configure?: (items: MockItem[]) => void): MockItem[] {
  const items = makeItems(count, configure)
  fakeBackend.on('products:list', (filter) => {
    const status = filter.status ?? 'active'
    const cutoff = filter.notSoldDays === undefined ? undefined : NOW - filter.notSoldDays * DAY_MS
    const matched = items.filter((item) => {
      if (status === 'active' && !item.active) return false
      if (status === 'archived' && item.active) return false
      if (cutoff !== undefined && item.lastSoldAt !== null && item.lastSoldAt >= cutoff) {
        return false
      }
      return true
    })
    const offset = filter.offset ?? 0
    const limit = filter.limit ?? 50
    const page = matched.slice(offset, offset + limit).map(({ lastSoldAt, ...rest }) => ({
      ...rest,
      ...(filter.notSoldDays === undefined ? {} : { lastSoldAt })
    }))
    return { items: page, total: matched.length }
  })
  fakeBackend.on('products:bulk-set-active', ({ variantIds, active }) => {
    const ids = new Set(variantIds)
    let changedItems = 0
    for (const item of items) {
      if (ids.has(item.variantId) && item.active !== active) {
        item.active = active
        item.productActive = active
        item.variantActive = active
        changedItems++
      }
    }
    return { changedItems }
  })
  return items
}

function detailFor(item: ProductListItem): ProductDetail {
  return {
    productId: item.productId,
    name: item.productName,
    categoryId: null,
    taxClassId: 1,
    hsnCode: null,
    tracksInventory: item.tracksInventory,
    returnable: true,
    active: item.active,
    createdAt: 0,
    updatedAt: 0,
    variants: [
      {
        variantId: item.variantId,
        variantName: item.variantName,
        sku: item.sku,
        unitCode: item.unitCode,
        sellingPriceMinor: item.sellingPriceMinor,
        mrpMinor: item.mrpMinor,
        costPriceMinor: null,
        reorderLevelMilli: null,
        barcodes: item.barcodes,
        active: item.active,
        onHandMilli: item.onHandMilli,
        hasHistory: false
      }
    ]
  }
}

describe('bulk archive from products screen', () => {
  it('selects across pages, confirms with stock count, archives, toasts and reloads', async () => {
    const user = userEvent.setup()
    setupCatalog(60, (items) => {
      if (items[0]) items[0].onHandMilli = 5000
      if (items[1]) items[1].onHandMilli = 0
      if (items[50]) items[50].onHandMilli = 3000
    })
    renderApp('/products')

    await screen.findByText('Item 01')
    await user.click(screen.getByLabelText('Select Item 01'))
    await user.click(screen.getByLabelText('Select Item 02'))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByText('Item 51')
    await user.click(screen.getByLabelText('Select Item 51'))

    expect(screen.getByText('3 selected')).not.toBeNull()
    await user.click(screen.getByRole('button', { name: 'Archive' }))

    const dialog = await screen.findByRole('dialog', { name: 'Archive 3 items?' })
    expect(within(dialog).getByText(/2 of them still have stock\./)).not.toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Archive' }))

    expect(fakeBackend.callsTo('products:bulk-set-active')).toEqual([
      { variantIds: [1, 2, 51], active: false }
    ])
    expect(await screen.findByText('3 items were archived.')).not.toBeNull()
    expect(screen.queryByText(/selected$/)).toBeNull()
    await waitFor(() => expect(screen.queryByText('Item 51')).toBeNull())
    expect(screen.getByText('Showing 51–57 of 57')).not.toBeNull()
  })

  it('keeps the product closed on checkbox click, and opens it on name click', async () => {
    const user = userEvent.setup()
    const items = setupCatalog(5)
    fakeBackend.on('products:get', ({ productId }) => {
      const found = items.find((item) => item.productId === productId)
      return detailFor(found ?? items[0]!)
    })
    renderApp('/products')

    await screen.findByText('Item 01')
    const checkbox = screen.getByLabelText('Select Item 01') as HTMLInputElement
    await user.click(checkbox)
    expect(checkbox.checked).toBe(true)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(fakeBackend.callsTo('products:get')).toEqual([])

    await user.click(screen.getByText('Item 01'))
    expect(await screen.findByRole('dialog', { name: 'Item 01' })).not.toBeNull()
  })

  it('selects all 50 on a page, turns indeterminate on untick, and re-selects all', async () => {
    const user = userEvent.setup()
    setupCatalog(60)
    renderApp('/products')

    await screen.findByText('Item 01')
    const selectAll = screen.getByLabelText('Select all on this page') as HTMLInputElement
    await user.click(selectAll)
    expect(screen.getByText('50 selected')).not.toBeNull()
    expect(selectAll.checked).toBe(true)
    expect(selectAll.indeterminate).toBe(false)

    await user.click(screen.getByLabelText('Select Item 01'))
    expect(screen.getByText('49 selected')).not.toBeNull()
    expect(selectAll.checked).toBe(false)
    expect(selectAll.indeterminate).toBe(true)

    await user.click(screen.getByLabelText('Select Item 01'))
    expect(screen.getByText('50 selected')).not.toBeNull()
    expect(selectAll.checked).toBe(true)
    expect(selectAll.indeterminate).toBe(false)
  })

  it('clears the selection when the Show filter changes', async () => {
    const user = userEvent.setup()
    setupCatalog(5)
    renderApp('/products')

    await screen.findByText('Item 01')
    await user.click(screen.getByLabelText('Select Item 01'))
    expect(screen.getByText('1 selected')).not.toBeNull()

    await user.selectOptions(screen.getByLabelText('Show'), 'all')
    await waitFor(() =>
      expect(fakeBackend.callsTo('products:list')).toContainEqual(
        expect.objectContaining({ status: 'all' })
      )
    )
    expect(screen.queryByText(/selected$/)).toBeNull()
    expect((screen.getByLabelText('Select Item 01') as HTMLInputElement).checked).toBe(false)
  })

  it('offers Restore instead of Archive on Archived view and sends active true', async () => {
    const user = userEvent.setup()
    setupCatalog(5, (items) => {
      if (items[0]) items[0].active = false
      if (items[1]) items[1].active = false
    })
    renderApp('/products')

    await screen.findByText('Item 03')
    await user.selectOptions(screen.getByLabelText('Show'), 'archived')
    await screen.findByText('Item 01')

    await user.click(screen.getByLabelText('Select Item 01'))
    await user.click(screen.getByLabelText('Select Item 02'))
    expect(screen.getByRole('button', { name: 'Restore' })).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Archive' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Restore' }))
    const dialog = await screen.findByRole('dialog', { name: 'Restore 2 items?' })
    await user.click(within(dialog).getByRole('button', { name: 'Restore' }))

    expect(fakeBackend.callsTo('products:bulk-set-active')).toEqual([
      { variantIds: [1, 2], active: true }
    ])
    expect(await screen.findByText('2 items were restored.')).not.toBeNull()
  })

  it('filters Not sold in 90 days and shows the Last sold column with a date or Never', async () => {
    const user = userEvent.setup()
    const oldSale = Date.UTC(2026, 5, 10, 10, 0)
    const recentSale = Date.UTC(2026, 11, 10, 10, 0)
    setupCatalog(5, (items) => {
      if (items[0]) items[0].lastSoldAt = oldSale
      if (items[1]) items[1].lastSoldAt = null
      for (const item of items.slice(2)) item.lastSoldAt = recentSale
    })
    renderApp('/products')

    await screen.findByText('Item 01')
    await user.selectOptions(screen.getByLabelText('Show'), 'unsold')
    await waitFor(() =>
      expect(fakeBackend.callsTo('products:list')).toContainEqual(
        expect.objectContaining({ status: 'active', notSoldDays: 90 })
      )
    )

    const table = screen.getByRole('table', { name: 'Products' })
    expect(within(table).getByRole('columnheader', { name: 'Last sold' })).not.toBeNull()
    expect(await within(table).findByText('Never')).not.toBeNull()
    await waitFor(() => expect(within(table).queryByText('Item 03')).toBeNull())
    const firstRow = within(table).getByText('Item 01').closest('tr')!
    const secondRow = within(table).getByText('Item 02').closest('tr')!
    expect(firstRow.textContent).toContain(formatStoreTime(oldSale, STORE.timeZone, 'date'))
    expect(secondRow.textContent).toContain('Never')
  })

  it('sends nothing on cancel, and shows item errors on failure keeping selection', async () => {
    const user = userEvent.setup()
    setupCatalog(5)
    fakeBackend.on('products:bulk-set-active', () => {
      throw new AppError('VALIDATION_FAILED', '2 items have a problem. Nothing was changed.', [
        { path: 'variantIds.0', message: 'Item 01: Problem one.' },
        { path: 'variantIds.1', message: 'Item 02: Problem two.' }
      ])
    })
    renderApp('/products')

    await screen.findByText('Item 01')
    await user.click(screen.getByLabelText('Select Item 01'))
    await user.click(screen.getByLabelText('Select Item 02'))

    await user.click(screen.getByRole('button', { name: 'Archive' }))
    const cancelDialog = await screen.findByRole('dialog', { name: 'Archive 2 items?' })
    await user.click(within(cancelDialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(fakeBackend.callsTo('products:bulk-set-active')).toEqual([])
    expect(screen.getByText('2 selected')).not.toBeNull()

    await user.click(screen.getByRole('button', { name: 'Archive' }))
    const confirmDialog = await screen.findByRole('dialog', { name: 'Archive 2 items?' })
    await user.click(within(confirmDialog).getByRole('button', { name: 'Archive' }))

    const alertMessage = await screen.findByText('2 items have a problem. Nothing was changed.')
    const alert = alertMessage.closest('[role="alert"]')!
    expect(alert.textContent).toContain('Item 01: Problem one.')
    expect(alert.textContent).toContain('Item 02: Problem two.')
    expect(screen.getByText('2 selected')).not.toBeNull()
    expect((screen.getByLabelText('Select Item 01') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Select Item 02') as HTMLInputElement).checked).toBe(true)
  })

  it('returns to page 1 after archiving every item on the last page', async () => {
    const user = userEvent.setup()
    setupCatalog(60)
    renderApp('/products')

    await screen.findByText('Item 01')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByText('Item 51')

    await user.click(screen.getByLabelText('Select all on this page'))
    expect(screen.getByText('10 selected')).not.toBeNull()

    await user.click(screen.getByRole('button', { name: 'Archive' }))
    const dialog = await screen.findByRole('dialog', { name: 'Archive 10 items?' })
    await user.click(within(dialog).getByRole('button', { name: 'Archive' }))

    expect(await screen.findByText('10 items were archived.')).not.toBeNull()
    expect(await screen.findByText('Item 01')).not.toBeNull()
    expect(await screen.findByText('Showing 1–50 of 50')).not.toBeNull()
  })

  it('hides checkboxes and the bulk bar for users without product.manage', async () => {
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    setupCatalog(5)
    renderApp('/products')

    await screen.findByText('Item 01')
    expect(screen.queryByRole('columnheader', { name: 'Select' })).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByText(/selected$/)).toBeNull()
  })

  it('shows combined pack stock in product list and marks it red when no whole pack left', async () => {
    setupCatalog(2, (items) => {
      if (items[0]) {
        items[0].productName = 'Biscuits'
        items[0].variantName = 'Box'
        items[0].unitCode = 'box'
        items[0].onHandMilli = 6000
        items[0].packStock = {
          stockVariantId: 10,
          stockName: 'Piece',
          stockUnitCode: 'pcs',
          factorMilli: 12_000,
          stockOnHandMilli: 79_000,
          stockReorderLevelMilli: null
        }
      }
      if (items[1]) {
        items[1].productName = 'Cookies'
        items[1].variantName = 'Box'
        items[1].unitCode = 'box'
        items[1].onHandMilli = 0
        items[1].packStock = {
          stockVariantId: 11,
          stockName: 'Piece',
          stockUnitCode: 'pcs',
          factorMilli: 12_000,
          stockOnHandMilli: 9000,
          stockReorderLevelMilli: null
        }
      }
    })
    renderApp('/products')

    const biscuits = await screen.findByText('Biscuits')
    const biscuitsRow = biscuits.closest('tr')!
    expect(biscuitsRow.textContent).toContain('6 box + 7 pcs')
    expect(within(biscuitsRow).getByText('6 box + 7 pcs').className).not.toContain('text-danger')

    const cookiesRow = screen.getByText('Cookies').closest('tr')!
    expect(cookiesRow.textContent).toContain('9 pcs')
    expect(within(cookiesRow).getByText('9 pcs').className).toContain('text-danger')
  })

  it('does not count linked packs in the bulk archive stock warning', async () => {
    const user = userEvent.setup()
    setupCatalog(3, (items) => {
      if (items[0]) items[0].onHandMilli = 5000
      if (items[1]) {
        items[1].unitCode = 'box'
        items[1].onHandMilli = 6000
        items[1].packStock = {
          stockVariantId: 1,
          stockName: 'Item 01',
          stockUnitCode: 'pcs',
          factorMilli: 12_000,
          stockOnHandMilli: 79_000,
          stockReorderLevelMilli: null
        }
      }
      if (items[2]) items[2].onHandMilli = 0
    })
    renderApp('/products')

    await screen.findByText('Item 01')
    await user.click(screen.getByLabelText('Select Item 01'))
    await user.click(screen.getByLabelText('Select Item 02'))
    await user.click(screen.getByRole('button', { name: 'Archive' }))

    const dialog = await screen.findByRole('dialog', { name: 'Archive 2 items?' })
    expect(within(dialog).getByText(/1 of them still has stock\./)).not.toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    await user.click(screen.getByLabelText('Select Item 01'))
    await user.click(screen.getByRole('button', { name: 'Archive' }))

    const packOnlyDialog = await screen.findByRole('dialog', { name: 'Archive 1 item?' })
    expect(within(packOnlyDialog).queryByText(/still has stock|still have stock/)).toBeNull()
  })
})
