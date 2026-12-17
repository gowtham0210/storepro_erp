import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { describe, expect, it } from 'vitest'
import type { InvoiceSeries } from '@shared/invoiceSeries'
import { AppError } from '@shared/ipc/errors'
import type { ItemLookup } from '@shared/ipc/contract'
import { findAndAdd } from '../test/billingEntry'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'
import { addItemToCart, createEmptyCart, toCheckoutInput } from './cart'

const STANDARD: InvoiceSeries = {
  seriesId: null,
  prefix: 'INV',
  isStandard: true,
  nextNumberText: 'INV000005',
  resetsYearly: false,
  active: true,
  tooLongForGst: false
}
const EXPORTS: InvoiceSeries = {
  seriesId: 2,
  prefix: 'EXP',
  isStandard: false,
  nextNumberText: 'EXP26-27-000001',
  resetsYearly: true,
  active: true,
  tooLongForGst: false
}

const RICE: ItemLookup = {
  variantId: 10,
  productId: 1,
  name: 'Ponni Rice 5 kg',
  sku: 'RICE-5KG',
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: 32_000,
  mrpMinor: 35_000,
  taxClassId: 3,
  tracksInventory: true,
  onHandMilli: 20_000
}

describe('Invoice number series on the bill screen (M13-07)', () => {
  it('shows no choice while there is only the standard series', async () => {
    fakeBackend.on('sales:list-series', () => [STANDARD])
    fakeBackend.on('products:search', () => [RICE])
    renderApp('/billing')
    await screen.findByRole('heading', { level: 1, name: 'Billing' })
    expect(screen.queryByLabelText('Number series')).toBeNull()
  })

  it('offers the series once another is added, and sends the one chosen', async () => {
    const user = userEvent.setup()
    fakeBackend.on('sales:list-series', () => [STANDARD, EXPORTS])
    fakeBackend.on('products:search', () => [RICE])
    renderApp('/billing')
    await screen.findByRole('heading', { level: 1, name: 'Billing' })
    fireEvent.keyDown(window, { key: 'F4', code: 'F4' })
    await findAndAdd(user, 'rice', 'Ponni Rice 5 kg')
    const picker = (await screen.findByLabelText('Number series')) as HTMLSelectElement
    expect(within(picker).getAllByRole('option')).toHaveLength(2)
    await user.selectOptions(picker, 'EXP (next EXP26-27-000001)')
    expect(picker.value).toBe('2')
  })

  it('sends the series to checkout only when one other than the standard is chosen', () => {
    const paid = [{ paymentMethodId: 1, amountMinor: 100 }]
    let cart = addItemToCart(createEmptyCart(), RICE)
    expect(toCheckoutInput(cart, paid)).not.toHaveProperty('seriesId')
    cart = { ...cart, seriesId: 2 }
    expect(toCheckoutInput(cart, paid).seriesId).toBe(2)
  })
})

describe('Invoice number series in Settings (M13-07)', () => {
  it('lists the series, adds one, and has no axe violations', async () => {
    const user = userEvent.setup()
    let list = [STANDARD]
    fakeBackend.on('sales:list-series', () => list)
    fakeBackend.on('sales:save-series', (input) => {
      list = [STANDARD, { ...EXPORTS, prefix: input.prefix, resetsYearly: input.resetsYearly }]
      return list
    })
    renderApp('/settings')
    const card = (await screen.findByText('Invoice number series')).closest('section, div')!
    expect(await screen.findByText(/Next: INV000005/)).toBeTruthy()

    await user.type(screen.getByLabelText(/New series prefix/), 'exp')
    await user.click(screen.getByLabelText('Start again each financial year'))
    await user.click(screen.getByRole('button', { name: 'Add series' }))

    expect(fakeBackend.callsTo('sales:save-series')[0]).toEqual({
      prefix: 'EXP',
      resetsYearly: true,
      active: true
    })
    expect(await screen.findByText(/Next: EXP26-27-000001/)).toBeTruthy()
    expect(card).toBeTruthy()
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } }
    })
    expect(results.violations).toEqual([])
  }, 20_000)

  it('warns only on active tooLongForGst series, updates the yearly hint, and shows row errors in the alert', async () => {
    const user = userEvent.setup()
    const tooLongActive: InvoiceSeries = {
      seriesId: 3,
      prefix: 'SALES',
      isStandard: false,
      nextNumberText: 'SALES26-27-000001',
      resetsYearly: true,
      active: true,
      tooLongForGst: true
    }
    const tooLongOff: InvoiceSeries = {
      seriesId: 4,
      prefix: 'OTHER',
      isStandard: false,
      nextNumberText: 'OTHER26-27-000001',
      resetsYearly: true,
      active: false,
      tooLongForGst: true
    }
    const rowError =
      'GST allows at most 16 characters in an invoice number, and OTHER26-27-000001 has 17. Use a prefix of at most 4 characters.'
    fakeBackend.on('sales:list-series', () => [STANDARD, tooLongActive, tooLongOff])
    fakeBackend.on('sales:save-series', () => {
      throw new AppError('VALIDATION_FAILED', rowError, [{ path: 'prefix', message: rowError }])
    })

    renderApp('/settings')
    expect(await screen.findByText(/Next: SALES26-27-000001/)).toBeTruthy()
    expect(screen.getAllByText(/longer than the 16 characters GST allows/)).toHaveLength(1)
    const activeRow = screen.getByText(/Next: SALES26-27-000001/).closest('li')!
    const offRow = screen.getByText(/Next: OTHER26-27-000001/).closest('li')!
    expect(within(activeRow).getByText(/longer than the 16 characters GST allows/)).toBeTruthy()
    expect(within(offRow).queryByText(/longer than the 16 characters GST allows/)).toBeNull()

    await user.click(screen.getByLabelText('Start again each financial year'))
    expect(screen.getByText(/up to 4 letters or numbers/)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Switch on OTHER' }))
    const message = await screen.findByText(rowError)
    expect(message.closest('[role="alert"]')).not.toBeNull()
    expect(message.closest('form')).toBeNull()
    expect(screen.getByLabelText(/New series prefix/).getAttribute('aria-invalid')).toBeNull()
    expect(screen.getAllByText(rowError)).toHaveLength(1)
  })
})
