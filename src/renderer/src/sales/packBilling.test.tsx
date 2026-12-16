import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { ItemLookup } from '@shared/ipc/contract'
import { billItem } from '../test/billingEntry'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const BISCUITS_BOX: ItemLookup = {
  variantId: 20,
  productId: 2,
  name: 'Biscuits Box',
  sku: 'BISC-BOX',
  unitCode: 'box',
  allowsFraction: false,
  sellingPriceMinor: 11_000,
  mrpMinor: 12_000,
  taxClassId: 2,
  tracksInventory: true,
  onHandMilli: 3000,
  reorderLevelMilli: null,
  packStock: {
    stockVariantId: 19,
    stockName: 'Piece',
    stockUnitCode: 'pcs',
    factorMilli: 12_000,
    stockOnHandMilli: 45_000,
    stockReorderLevelMilli: 10_000
  }
}

describe('Billing with linked packs (Task 3.6)', () => {
  it('shows combined pack stock and the smaller-pack low-stock badge', async () => {
    const user = userEvent.setup()
    fakeBackend.on('products:search', () => [BISCUITS_BOX])

    renderApp('/billing')
    await screen.findByRole('heading', { level: 1, name: 'Billing' })

    await user.type(await screen.findByLabelText('Find items'), 'bisc')
    const results = await screen.findByRole('region', { name: 'Search results' })
    expect(within(results).getByText('3 box + 9 pcs')).toBeTruthy()

    await user.click(within(results).getByRole('button', { name: 'Add Biscuits Box to bill' }))
    const row = (await billItem('Biscuits Box')).closest('tr')
    expect(row).not.toBeNull()
    expect(within(row!).getByText('Stock: 3 box + 9 pcs')).toBeTruthy()
    expect(within(row!).queryByText(/^Low:/)).toBeNull()

    // 3 boxes = 36 pcs of 45 pcs -> 9 pcs left (<= 10 pcs reorder level).
    const increase = within(row!).getByRole('button', { name: 'Increase quantity of Biscuits Box' })
    await user.click(increase)
    await user.click(increase)

    expect(await within(row!).findByText('Low: 9 pcs left')).toBeTruthy()
    expect(within(row!).getByText('Stock: 3 box + 9 pcs')).toBeTruthy()
  })
})
