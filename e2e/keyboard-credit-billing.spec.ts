import type { Page } from '@playwright/test'
import { expect, invokeIpc, test } from './fixtures'

/**
 * M30-12: the Release 1.1 counter jobs with the keyboard alone: a credit sale to a
 * customer with their own price list, a repayment, and an exchange. Same rule as
 * M30-06: a tripwire records any real mouse or touch input, and the test fails if
 * one happens, so a step that quietly needed a click cannot slip in.
 */

const TEA_BARCODE = '8901052001012'

interface Seeded {
  teaId: number
  dalId: number
  customerId: number
}

async function seed(ui: Page): Promise<Seeded> {
  const classes = await invokeIpc<{ taxClassId: number; name: string }[]>(ui, 'tax:list-classes')
  const gst5 = classes.find((c) => c.name === 'GST 5%')
  if (!gst5) throw new Error('GST 5% is not seeded')
  const taxClassId = gst5.taxClassId
  const make = async (name: string, priceMinor: number, barcodes: string[]): Promise<number> => {
    const product = await invokeIpc<{ variants: { variantId: number }[] }>(ui, 'products:create', {
      name,
      categoryId: null,
      taxClassId,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        {
          variantName: '1 pc',
          sku: null,
          unitCode: 'pcs',
          sellingPriceMinor: priceMinor,
          mrpMinor: null,
          costPriceMinor: null,
          reorderLevelMilli: null,
          barcodes
        }
      ]
    })
    const variantId = product.variants[0]?.variantId ?? 0
    await invokeIpc(ui, 'inventory:adjust', {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId, quantityDeltaMilli: 20_000 }]
    })
    return variantId
  }
  const teaId = await make('Tata Tea Gold', 150_00, [TEA_BARCODE])
  const dalId = await make('Toor Dal', 90_00, [])

  // Meena has her own price list and may buy on credit.
  const list = await invokeIpc<{ priceListId: number }>(ui, 'price-lists:create', {
    name: 'Wholesale'
  })
  await invokeIpc(ui, 'price-lists:add-item', {
    priceListId: list.priceListId,
    variantId: teaId,
    priceMinor: 120_00,
    minQuantityMilli: 0,
    validFrom: null,
    validTo: null
  })
  const meena = await invokeIpc<{ customerId: number }>(ui, 'customers:create', {
    name: 'Meena Stores',
    phone: null,
    email: null,
    address: null,
    taxRegistrationNumber: null
  })
  await invokeIpc(ui, 'customers:set-credit', {
    customerId: meena.customerId,
    allowCredit: true,
    creditLimitMinor: 50_000_00
  })
  await invokeIpc(ui, 'price-lists:assign', {
    customerId: meena.customerId,
    priceListId: list.priceListId
  })
  return { teaId, dalId, customerId: meena.customerId }
}

async function watchForMouse(ui: Page): Promise<void> {
  await ui.evaluate(() => {
    const seen: string[] = []
    ;(window as unknown as { pointerInput: string[] }).pointerInput = seen
    for (const type of ['mousedown', 'mouseup', 'pointerdown', 'touchstart', 'dblclick']) {
      window.addEventListener(type, () => seen.push(type), true)
    }
    window.addEventListener(
      'click',
      (event) => {
        if (event.detail > 0) seen.push('click')
      },
      true
    )
  })
}

const pointerInput = (ui: Page): Promise<string[]> =>
  ui.evaluate(() => (window as unknown as { pointerInput: string[] }).pointerInput)

/** Press Tab until the target has focus, as a person would, failing if it never gets there. */
async function tabTo(ui: Page, target: ReturnType<Page['getByRole']>, max = 80): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return
    await ui.keyboard.press('Tab')
  }
  await expect(target).toBeFocused()
}

/** Open a page from the side menu with Tab and Enter. */
async function goTo(ui: Page, name: RegExp): Promise<void> {
  await tabTo(ui, ui.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }))
  await ui.keyboard.press('Enter')
}

interface SaleSummary {
  saleId: number
  invoiceNumber: string
  grandTotalMinor: number
  lines: { unitPriceMinor: number }[]
}

test.describe('keyboard-only credit billing (M30-12)', () => {
  test('a credit sale at the customer’s own prices, then their repayment, then an exchange', async ({
    ui
  }) => {
    const { customerId, dalId } = await seed(ui)
    const scan = ui.getByLabel('Scan barcode or enter SKU')
    await expect(scan).toBeFocused()
    await watchForMouse(ui)

    // ---- A credit sale to Meena at her list price -------------------------------------
    await ui.keyboard.type(TEA_BARCODE)
    await ui.keyboard.press('Enter')
    await ui.keyboard.type(TEA_BARCODE)
    await ui.keyboard.press('Enter')
    await expect(ui.getByRole('textbox', { name: 'Quantity of Tata Tea Gold 1 pc' })).toHaveValue(
      '2'
    )

    await tabTo(ui, ui.getByRole('button', { name: 'Add customer' }))
    await ui.keyboard.press('Enter')
    const picker = ui.getByRole('dialog', { name: 'Choose a customer' })
    await expect(picker.getByLabel('Search customers')).toBeFocused()
    await ui.keyboard.type('Meena')
    await expect(picker.getByRole('button', { name: /Meena Stores/ })).toBeVisible()
    await ui.keyboard.press('Enter')
    await expect(picker).toBeHidden()
    await expect(ui.getByText('Wholesale prices')).toBeVisible()

    await scan.focus()
    await ui.keyboard.press('F12')
    const pay = ui.getByRole('dialog', { name: 'Take payment' })
    await expect(pay).toBeVisible()
    // Choose "On account" from the list of payment methods with the keyboard.
    const method = pay.getByLabel('Payment method')
    await tabTo(ui, method)
    await ui.keyboard.type('On')
    await expect(pay.getByRole('note')).toContainText('goes on Meena Stores’s account')
    await tabTo(ui, pay.getByRole('button', { name: /Complete sale/ }))
    await ui.keyboard.press('Enter')

    const done = ui.getByRole('dialog', { name: /Sale completed · INV000001/ })
    await expect(done).toBeVisible()
    await expect(done.getByRole('button', { name: 'Start next bill' })).toBeFocused()
    await ui.keyboard.press('Enter')
    await expect(done).toBeHidden()

    const sale = await invokeIpc<SaleSummary>(ui, 'sales:get', { saleId: 1 })
    expect(sale.lines.map((l) => l.unitPriceMinor)).toEqual([120_00])
    const owed = await invokeIpc<{ balanceMinor: number }>(ui, 'customers:get-credit-status', {
      customerId
    })
    expect(owed.balanceMinor).toBe(sale.grandTotalMinor)

    // ---- Meena pays the invoice back in full ---------------------------------------------------
    await goTo(ui, /Customers/)
    await tabTo(ui, ui.getByRole('button', { name: 'Collect payment from Meena Stores' }))
    await ui.keyboard.press('Enter')
    const collect = ui.getByRole('dialog', { name: 'Collect payment from Meena Stores' })
    await expect(collect).toBeVisible()
    // Tick the invoice with Space: the amount received fills in to what it still owes.
    await tabTo(ui, collect.getByRole('checkbox', { name: /INV000001/ }))
    await ui.keyboard.press('Space')
    await tabTo(ui, collect.getByLabel(/Amount received/))
    await expect(collect.getByLabel(/Amount received/)).toHaveValue(
      (sale.grandTotalMinor / 100).toFixed(2)
    )
    await ui.keyboard.press('Enter') // Enter in a field saves the form
    await expect(collect).toBeHidden()
    await expect(
      ui.getByText(/Repayment RCP000001 of .* from Meena Stores was recorded/)
    ).toBeVisible()
    const after = await invokeIpc<{ balanceMinor: number }>(ui, 'customers:get-credit-status', {
      customerId
    })
    expect(after.balanceMinor).toBe(0)

    // ---- An exchange: one tea comes back, a dal goes out ------------------------------
    await goTo(ui, /Sales/)
    await tabTo(ui, ui.getByRole('button', { name: 'Returns' }))
    await ui.keyboard.press('Enter')
    const returns = ui.getByRole('dialog', { name: /Returns/ })
    await tabTo(ui, returns.getByRole('button', { name: 'Exchange goods' }))
    await ui.keyboard.press('Enter')
    const exchange = ui.getByRole('dialog', { name: 'Exchange goods' })
    await expect(exchange.getByLabel('Invoice number')).toBeFocused()
    await ui.keyboard.type('INV000001')
    await ui.keyboard.press('Enter')
    const back = exchange.getByRole('textbox', {
      name: 'Quantity of Tata Tea Gold 1 pc coming back'
    })
    await tabTo(ui, back)
    await ui.keyboard.type('1')
    await tabTo(ui, exchange.getByLabel('Why Tata Tea Gold 1 pc is coming back'))
    await ui.keyboard.type('Wrong')
    await tabTo(ui, exchange.getByRole('button', { name: 'Add an item' }))
    await ui.keyboard.press('Enter')
    const search = ui.getByRole('dialog', { name: 'Find product' })
    await expect(search.getByLabel('Search item')).toBeFocused()
    await ui.keyboard.type('Toor')
    const add = search.getByRole('button', { name: /^Add Toor Dal .* to bill$/ })
    await expect(add).toBeVisible()
    await tabTo(ui, add)
    await ui.keyboard.press('Enter')
    await expect(search).toBeHidden()
    // Goods back ₹120.00 (her price) against a ₹90.00 dal: she is refunded the difference.
    // The invoice is paid, so the refund is real money and Cash is already chosen.
    await expect(exchange.getByRole('status')).toContainText('Refund to the customer')
    await tabTo(ui, exchange.getByRole('button', { name: 'Record exchange' }))
    await ui.keyboard.press('Enter')
    await expect(ui.getByRole('dialog', { name: 'Exchange recorded' })).toBeVisible()

    const exchanged = await invokeIpc<{ returnNumber: string; invoiceNumber: string } | null>(
      ui,
      'exchanges:find',
      { saleId: 2 }
    )
    expect(exchanged).toMatchObject({ returnNumber: 'CN000001', invoiceNumber: 'INV000002' })
    const dal = await invokeIpc<{ onHandMilli: number }>(ui, 'inventory:movements', {
      variantId: dalId
    })
    expect(dal.onHandMilli).toBe(19_000)

    expect(await pointerInput(ui)).toEqual([])
  })
})
