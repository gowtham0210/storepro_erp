import type { Page } from '@playwright/test'
import { expect, invokeIpc, test, type StoreProApp } from './fixtures'

/**
 * The Billing screen at the window sizes shops really use. A pilot screenshot (Windows, a
 * 1242-pixel-wide window) showed "Bill discount" broken over two lines next to its F6 key,
 * because the payment panel is a third of the page. Every button label on the screen must stay
 * on one line and inside its panel, with an empty bill and with items on it.
 */

const BARCODE = '8901052001012'

/** Window content sizes: a small laptop, the pilot screenshot, a common laptop, a full HD screen. */
const SIZES = [
  { width: 1024, height: 700 },
  { width: 1226, height: 628 },
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 }
]

const BUTTONS = [
  /Find item/,
  /Held bills/,
  /Cancel bill/,
  /Take payment/,
  /Bill discount/,
  /Hold bill/
]

async function resize(
  { app, window: ui }: StoreProApp,
  width: number,
  height: number
): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0]
      win?.unmaximize()
      win?.setContentSize(size.width, size.height)
    },
    { width, height }
  )
  await ui.waitForFunction((w) => window.innerWidth === w, width)
  await ui.evaluate(() => document.fonts.ready.then(() => undefined))
}

async function seedTea(ui: Page): Promise<void> {
  const classes = await invokeIpc<{ taxClassId: number; name: string }[]>(ui, 'tax:list-classes')
  const gst5 = classes.find((c) => c.name === 'GST 5%')
  if (!gst5) throw new Error('GST 5% is not seeded')
  const product = await invokeIpc<{ variants: { variantId: number }[] }>(ui, 'products:create', {
    name: 'Tata Tea Gold',
    categoryId: null,
    taxClassId: gst5.taxClassId,
    hsnCode: null,
    tracksInventory: true,
    variants: [
      {
        variantName: '250 g',
        sku: null,
        unitCode: 'pcs',
        sellingPriceMinor: 15_000,
        mrpMinor: null,
        costPriceMinor: null,
        reorderLevelMilli: null,
        barcodes: [BARCODE]
      }
    ]
  })
  await invokeIpc(ui, 'inventory:adjust', {
    reasonCode: 'opening_stock',
    notes: null,
    items: [{ variantId: product.variants[0]?.variantId ?? 0, quantityDeltaMilli: 10_000 }]
  })
}

/** The label lines of a button, and whether it sticks out of its panel. */
async function layoutOf(ui: Page, name: RegExp) {
  const button = ui.getByRole('button', { name }).first()
  await expect(button).toBeVisible()
  return button.evaluate((el) => {
    const label = el.firstElementChild?.nextElementSibling ?? el.firstElementChild
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight)
    const panel = el.closest('[class*="rounded"]:not(button)') ?? document.body
    const box = el.getBoundingClientRect()
    const panelBox = panel.getBoundingClientRect()
    return {
      lines: Math.round((label?.getBoundingClientRect().height ?? 0) / lineHeight),
      overflows: el.scrollWidth > el.clientWidth + 1 || box.right > panelBox.right + 1
    }
  })
}

test('every Billing button label stays on one line at shop window sizes', async ({
  storepro,
  ui
}) => {
  await seedTea(ui)
  for (const size of SIZES) {
    await resize(storepro, size.width, size.height)
    for (const filled of [false, true]) {
      if (filled) {
        const scan = ui.getByLabel('Scan barcode or enter SKU')
        await scan.fill(BARCODE)
        await scan.press('Enter')
        await expect(ui.getByRole('textbox', { name: /Quantity of Tata Tea Gold/ })).toBeVisible()
      }
      if (process.env['LAYOUT_SHOTS'])
        await ui.screenshot({
          path: `${process.env['LAYOUT_SHOTS']}/billing-${size.width}-${filled ? 'items' : 'empty'}.png`
        })
      if (process.env['LAYOUT_SHOTS'])
        await ui
          .getByRole('region', { name: 'Total payable' })
          .locator('xpath=..')
          .screenshot({
            path: `${process.env['LAYOUT_SHOTS']}/panel-${size.width}-${filled ? 'items' : 'empty'}.png`
          })
      for (const name of BUTTONS) {
        const where = `${name.source} at ${size.width}x${size.height}, ${filled ? 'with an item' : 'empty bill'}`
        expect.soft(await layoutOf(ui, name), where).toEqual({ lines: 1, overflows: false })
      }
      if (filled) {
        // A large electronics-size bill: 999 x 150.00 = 1,49,850.00. The total must fit its panel.
        const quantity = ui.getByRole('textbox', { name: /Quantity of Tata Tea Gold/ })
        await quantity.fill('999')
        await quantity.press('Tab')
        const total = ui.getByRole('region', { name: 'Total payable' })
        await expect(total).toContainText('1,49,850.00')
        const fits = await total.evaluate((el) => {
          const amount = el.lastElementChild?.lastElementChild
          const box = el.getBoundingClientRect()
          const amountBox = amount?.getBoundingClientRect()
          return (
            el.scrollWidth <= el.clientWidth + 1 &&
            amountBox !== undefined &&
            amountBox.right <= box.right + 1 &&
            amountBox.height < 2 * parseFloat(getComputedStyle(amount as Element).fontSize)
          )
        })
        expect.soft(fits, `the total at ${size.width}x${size.height}`).toBe(true)

        // Empty the bill again for the next size.
        await ui.keyboard.press('F2')
        await ui
          .getByRole('dialog', { name: 'Cancel this bill?' })
          .getByRole('button', { name: 'Clear bill' })
          .click()
        await expect(ui.getByText('No items on this bill yet')).toBeVisible()
      }
    }
  }
})
