import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { describe, expect, it } from 'vitest'
import type { ItemLookup } from '@shared/ipc/contract'
import { billItem, findAndAdd, openScan, scanAttempt, scanItem } from '../test/billingEntry'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const item = (variantId: number, name: string, sku: string, price = 12_000): ItemLookup => ({
  variantId,
  productId: variantId,
  name,
  sku,
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: price,
  mrpMinor: null,
  taxClassId: 2,
  tracksInventory: true,
  onHandMilli: 50_000
})

const TEA = item(10, 'Tata Tea Gold 250 g', 'TEA-250', 14_000)
const SOAP = item(11, 'Neem Soap', 'SOAP-1', 3_500)

const open = async (): Promise<ReturnType<typeof userEvent.setup>> => {
  const user = userEvent.setup()
  renderApp('/billing')
  await screen.findByRole('heading', { level: 1, name: 'Billing' })
  return user
}

describe('Billing counter: Find items bar', () => {
  it('has the search bar ready to type in when the screen opens', async () => {
    await open()
    const find = await screen.findByLabelText('Find items')
    expect(document.activeElement).toBe(find)
    // The old scan field is not on the page any more; it is in the Scan barcode window.
    expect(screen.queryByLabelText('Scan barcode or enter SKU')).toBeNull()
  })

  it('lists matches under the bar as you type, and Add puts the item on the bill', async () => {
    fakeBackend.on('products:search', () => [TEA, SOAP])
    const user = await open()
    await user.type(await screen.findByLabelText('Find items'), 'ta')
    const results = await screen.findByRole('region', { name: 'Search results' })
    expect(within(results).getByText('Tata Tea Gold 250 g')).toBeTruthy()
    expect(within(results).getByText('TEA-250')).toBeTruthy()
    await user.click(
      within(results).getByRole('button', { name: 'Add Tata Tea Gold 250 g to bill' })
    )
    expect(await billItem('Tata Tea Gold 250 g')).toBeTruthy()
    // The bar is empty and ready for the next item.
    await waitFor(() =>
      expect((screen.getByLabelText('Find items') as HTMLInputElement).value).toBe('')
    )
    expect(screen.queryByRole('region', { name: 'Search results' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByLabelText('Find items'))
  })

  it('says when nothing matches', async () => {
    fakeBackend.on('products:search', () => [])
    const user = await open()
    await user.type(await screen.findByLabelText('Find items'), 'zzz')
    expect(await screen.findByText('Nothing matched “zzz”.')).toBeTruthy()
  })

  it('Enter adds an exact barcode or SKU at once, so a scanner typing in the bar works', async () => {
    fakeBackend.on('products:find-by-barcode', ({ barcode }) =>
      barcode === '8901052001012' ? { ...TEA, scannedQuantityMilli: 1000 } : null
    )
    const user = await open()
    await user.type(await screen.findByLabelText('Find items'), '8901052001012{Enter}')
    expect(await billItem('Tata Tea Gold 250 g')).toBeTruthy()
    expect(fakeBackend.callsTo('products:find-by-barcode')).toContainEqual({
      barcode: '8901052001012'
    })
  })

  it('Enter adds the best match for words that are not a code', async () => {
    fakeBackend.on('products:search', () => [SOAP, TEA])
    const user = await open()
    await user.type(await screen.findByLabelText('Find items'), 'soap{Enter}')
    expect(await billItem('Neem Soap')).toBeTruthy()
    expect(screen.queryByText('Tata Tea Gold 250 g', { selector: 'td *' })).toBeNull()
  })

  it('Enter with nothing that matches shows a message and keeps what was typed', async () => {
    fakeBackend.on('products:search', () => [])
    const user = await open()
    await user.type(await screen.findByLabelText('Find items'), 'zzz{Enter}')
    expect(await screen.findByText('Nothing matches “zzz”.')).toBeTruthy()
    expect((screen.getByLabelText('Find items') as HTMLInputElement).value).toBe('zzz')
  })

  it('F4 brings the cursor back to the search bar', async () => {
    const user = await open()
    // Cursor somewhere else (on the page heading), then F4.
    await user.click(screen.getByRole('heading', { level: 1, name: 'Billing' }))
    expect(document.activeElement).not.toBe(screen.getByLabelText('Find items'))
    fireEvent.keyDown(window, { key: 'F4', code: 'F4' })
    expect(document.activeElement).toBe(screen.getByLabelText('Find items'))
  })

  it('Escape clears the search and closes the list', async () => {
    fakeBackend.on('products:search', () => [TEA])
    const user = await open()
    await user.type(await screen.findByLabelText('Find items'), 'tea')
    await screen.findByRole('region', { name: 'Search results' })
    await user.keyboard('{Escape}')
    expect((screen.getByLabelText('Find items') as HTMLInputElement).value).toBe('')
    expect(screen.queryByRole('region', { name: 'Search results' })).toBeNull()
  })

  it('has no accessibility problems with the results open', async () => {
    fakeBackend.on('products:search', () => [TEA, SOAP])
    const user = await open()
    await user.type(await screen.findByLabelText('Find items'), 'ta')
    await screen.findByRole('region', { name: 'Search results' })
    expect(await violations()).toEqual([])
  })
})

describe('Billing counter: Scan barcode window', () => {
  it('opens from the button and from F3, with the same scan field as before', async () => {
    const user = await open()
    const [button] = screen.getAllByRole('button', { name: /Scan barcode/ })
    await user.click(button!)
    const dialog = await screen.findByRole('dialog', { name: 'Scan barcode' })
    expect(document.activeElement).toBe(within(dialog).getByLabelText('Scan barcode or enter SKU'))
    expect(within(dialog).getByRole('button', { name: 'Add item' })).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog', { name: 'Scan barcode' })).toBeNull()

    fireEvent.keyDown(window, { key: 'F3', code: 'F3' })
    expect(await screen.findByRole('dialog', { name: 'Scan barcode' })).toBeTruthy()
  })

  it('adds the item, says which one, and stays open for the next scan', async () => {
    fakeBackend.on('products:find-by-barcode', ({ barcode }) =>
      barcode === 'TEA-250' ? TEA : barcode === 'SOAP-1' ? SOAP : null
    )
    const user = await open()
    const dialog = await scanAttempt(user, 'TEA-250')
    expect(await within(dialog).findByText('Added to the bill: Tata Tea Gold 250 g')).toBeTruthy()
    await scanAttempt(user, 'SOAP-1')
    expect(await within(dialog).findByText('Added to the bill: Neem Soap')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(await billItem('Tata Tea Gold 250 g')).toBeTruthy()
    expect(await billItem('Neem Soap')).toBeTruthy()
    // After Done the cursor is back in the search bar.
    expect(document.activeElement).toBe(screen.getByLabelText('Find items'))
  })

  it('shows an unknown code as an error and keeps it to correct', async () => {
    fakeBackend.on('products:find-by-barcode', () => null)
    const user = await open()
    const dialog = await scanAttempt(user, '12345')
    expect(
      await within(dialog).findByText('No product matches barcode or SKU “12345”.')
    ).toBeTruthy()
    await waitFor(() =>
      expect(
        (within(dialog).getByLabelText('Scan barcode or enter SKU') as HTMLInputElement).value
      ).toBe('12345')
    )
  })

  it('does not block the shortcuts once it is closed', async () => {
    fakeBackend.on('products:find-by-barcode', () => TEA)
    const user = await open()
    await scanItem(user, 'TEA-250')
    fireEvent.keyDown(window, { key: 'F12', code: 'F12' })
    expect(await screen.findByRole('dialog', { name: 'Take payment' })).toBeTruthy()
  })

  it('has no accessibility problems', async () => {
    const user = await open()
    await openScan(user)
    expect(await violations()).toEqual([])
  })
})

describe('Billing counter: bill preview', () => {
  it('shows the store and invites you to add items when the bill is empty', async () => {
    await open()
    const preview = await screen.findByRole('region', { name: 'Bill preview' })
    expect(within(preview).getByText('Sharma General Stores')).toBeTruthy()
    expect(within(preview).getByText(/12 Station Road/)).toBeTruthy()
    expect(within(preview).getByText('GSTIN: 27AAPFU0939F1ZV')).toBeTruthy()
    expect(within(preview).getByText('Customer: Walk-in customer')).toBeTruthy()
    expect(within(preview).getByText(/Items you add will show here/)).toBeTruthy()
    expect(within(preview).getByText('Thank you! Visit again.')).toBeTruthy()
  })

  it('builds up as items are added: names, quantities, prices, totals', async () => {
    fakeBackend.on('products:search', () => [TEA, SOAP])
    const user = await open()
    await findAndAdd(user, 'ta', 'Tata Tea Gold 250 g')
    await findAndAdd(user, 'so', 'Neem Soap')
    const preview = await screen.findByRole('region', { name: 'Bill preview' })
    const lines = within(within(preview).getByRole('list', { name: 'Items on the bill preview' }))
    expect(lines.getByText('Tata Tea Gold 250 g')).toBeTruthy()
    expect(lines.getByText('Neem Soap')).toBeTruthy()
    expect(lines.getAllByText(/1 pcs ×/)).toHaveLength(2)
    // 140.00 + 35.00 = 175.00 payable, in the preview as it is in the big total.
    expect(within(preview).getByText('Total payable').nextElementSibling?.textContent).toContain(
      '175.00'
    )
  })

  it('follows a change of quantity', async () => {
    fakeBackend.on('products:search', () => [TEA])
    const user = await open()
    await findAndAdd(user, 'ta', 'Tata Tea Gold 250 g')
    await user.click(
      screen.getByRole('button', { name: 'Increase quantity of Tata Tea Gold 250 g' })
    )
    const preview = await screen.findByRole('region', { name: 'Bill preview' })
    await waitFor(() => expect(within(preview).getByText(/2 pcs ×/)).toBeTruthy())
    expect(within(preview).getByText('Total payable').nextElementSibling?.textContent).toContain(
      '280.00'
    )
  })

  it('goes back to empty after the bill is cancelled', async () => {
    fakeBackend.on('products:search', () => [TEA])
    const user = await open()
    await findAndAdd(user, 'ta', 'Tata Tea Gold 250 g')
    fireEvent.keyDown(window, { key: 'F2', code: 'F2' })
    await user.click(await screen.findByRole('button', { name: 'Clear bill' }))
    const preview = await screen.findByRole('region', { name: 'Bill preview' })
    await waitFor(() =>
      expect(within(preview).getByText(/Items you add will show here/)).toBeTruthy()
    )
  })

  it('has no accessibility problems with items on the bill', async () => {
    fakeBackend.on('products:search', () => [TEA])
    const user = await open()
    await findAndAdd(user, 'ta', 'Tata Tea Gold 250 g')
    await billItem('Tata Tea Gold 250 g')
    expect(await violations()).toEqual([])
  })
})

async function violations(): Promise<string[]> {
  const results = await axe.run(document.body, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']
    },
    rules: { 'color-contrast': { enabled: false } }
  })
  return results.violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`
  )
}
