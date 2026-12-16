import type { Page } from '@playwright/test'
import type { GoodsReceiptDetail, ProductDetail, SupplierSummary } from '../src/shared/ipc/contract'
import { expect, goTo, invokeIpc, test } from './fixtures'

/** Set PACK_SHOTS to a folder to keep pictures of each screen. */
async function shot(ui: Page, name: string): Promise<void> {
  const dir = process.env['PACK_SHOTS']
  if (!dir) return
  await ui.waitForTimeout(600)
  await ui.screenshot({ path: `${dir}/${name}.png`, scale: 'css' })
}

test.describe('linked pack sizes (inventory Phase 3)', () => {
  test('buys in boxes, sells a box and loose pieces from one stock, and gives it back on a void', async ({
    ui
  }) => {
    const taxClasses = await invokeIpc<{ taxClassId: number; name: string }[]>(
      ui,
      'tax:list-classes'
    )
    const variant = { sku: null, reorderLevelMilli: null, barcodes: [] }
    const product = await invokeIpc<ProductDetail>(ui, 'products:create', {
      name: 'Marie Biscuits',
      categoryId: null,
      taxClassId: taxClasses.find((t) => t.name === 'GST 5%')?.taxClassId,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        {
          ...variant,
          variantName: 'Piece',
          unitCode: 'pcs',
          sellingPriceMinor: 1000,
          mrpMinor: 1000,
          costPriceMinor: null,
          reorderLevelMilli: 50_000,
          barcodes: ['8901000000017']
        },
        {
          ...variant,
          variantName: 'Box',
          unitCode: 'box',
          sellingPriceMinor: 11_000,
          mrpMinor: 12_000,
          costPriceMinor: null,
          barcodes: ['8901000000024']
        }
      ]
    })
    const idOf = (name: string): number =>
      product.variants.find((v) => v.variantName === name)?.variantId ?? 0
    await invokeIpc(ui, 'inventory:adjust', {
      reasonCode: 'opening_stock',
      notes: null,
      items: [
        { variantId: idOf('Piece'), quantityDeltaMilli: 7000 },
        { variantId: idOf('Box'), quantityDeltaMilli: 1000 }
      ]
    })

    // Link them: the box in stock becomes 12 pieces.
    await goTo(ui, '/products')
    await ui.getByText('Marie Biscuits').first().click()
    const editor = ui.getByRole('dialog', { name: 'Marie Biscuits' })
    await editor.getByRole('button', { name: 'Link Box' }).click()
    const link = ui.getByRole('dialog', { name: 'Link Box' })
    await link.getByLabel('How many').fill('12')
    await expect(link).toContainText('1 box becomes 12 pcs. Piece goes from 7 to 19 pcs.')
    await shot(ui, 'pack-link')
    await link.getByRole('button', { name: 'Link packs' }).click()
    await expect(editor).toContainText('1 box = 12 pcs · shares stock with Piece')
    await expect(editor).toContainText('1 box + 7 pcs')
    await shot(ui, 'pack-product')

    // Receive 5 boxes: 60 pieces more, and the piece cost follows the box cost.
    const supplier = await invokeIpc<SupplierSummary>(ui, 'suppliers:create', {
      name: 'Anand Wholesale',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    })
    const receipt = await invokeIpc<GoodsReceiptDetail>(ui, 'purchases:save-receipt', {
      supplierId: supplier.supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      lines: [{ variantId: idOf('Box'), quantityMilli: 5000, unitCostMinor: 9600 }],
      post: false
    })
    await invokeIpc(ui, 'purchases:post-receipt', {
      goodsReceiptId: receipt.goodsReceiptId,
      updateCosts: true
    })
    const pieces = async (): Promise<number | null | undefined> =>
      (
        await invokeIpc<ProductDetail>(ui, 'products:get', { productId: product.productId })
      ).variants.find((v) => v.variantName === 'Piece')?.onHandMilli
    expect(await pieces()).toBe(79_000)
    const after = await invokeIpc<ProductDetail>(ui, 'products:get', {
      productId: product.productId
    })
    expect(after.variants.find((v) => v.variantName === 'Piece')?.costPriceMinor).toBe(800)

    // Sell 1 box and 3 pieces.
    await goTo(ui, '/billing')
    const scan = ui.getByLabel('Find items')
    for (const code of ['8901000000024', '8901000000017', '8901000000017', '8901000000017']) {
      await scan.fill(code)
      await scan.press('Enter')
    }
    const bill = ui.getByRole('table', { name: 'Current bill items' })
    await expect(ui.getByRole('textbox', { name: 'Quantity of Marie Biscuits Piece' })).toHaveValue(
      '3'
    )
    await expect(bill).toContainText('Stock: 6 box + 7 pcs')
    await ui.getByRole('textbox', { name: 'Quantity of Marie Biscuits Box' }).fill('3')
    await ui.getByRole('textbox', { name: 'Quantity of Marie Biscuits Box' }).press('Enter')
    await expect(bill).toContainText('Low: 40 pcs left')
    await shot(ui, 'pack-billing')
    await ui.getByRole('textbox', { name: 'Quantity of Marie Biscuits Box' }).fill('7')
    await ui.getByRole('textbox', { name: 'Quantity of Marie Biscuits Box' }).press('Enter')
    await ui.getByRole('button', { name: /Take payment/ }).click()
    const pay = ui.getByRole('dialog', { name: 'Take payment' })
    await pay.getByLabel('Cash tendered').fill('1000')
    await pay.getByRole('button', { name: 'Complete sale' }).click()
    await expect(pay).toContainText('1 Marie Biscuits Box needs 12 pcs')
    await shot(ui, 'pack-short')
    await pay.getByRole('button', { name: 'Close' }).first().click()
    await ui.getByRole('textbox', { name: 'Quantity of Marie Biscuits Box' }).fill('1')
    await ui.getByRole('textbox', { name: 'Quantity of Marie Biscuits Box' }).press('Enter')
    await ui.getByRole('button', { name: /Take payment/ }).click()
    await pay.getByLabel('Cash tendered').fill('140')
    await pay.getByRole('button', { name: 'Complete sale' }).click()
    await ui
      .getByRole('dialog', { name: /Sale completed/ })
      .getByRole('button', { name: 'Start next bill' })
      .click()
    expect(await pieces()).toBe(64_000)

    // Cancelling the bill gives back exactly what it took.
    const sales = await invokeIpc<{ items: { saleId: number }[] }>(ui, 'sales:list', {})
    await invokeIpc(ui, 'sales:void', { saleId: sales.items[0]?.saleId, reason: 'Wrong customer' })
    expect(await pieces()).toBe(79_000)

    // The stock list shows one row, also when the box is searched, with the stock in boxes too.
    await goTo(ui, '/inventory')
    await ui
      .getByRole('search', { name: 'Find stock' })
      .getByRole('searchbox')
      .or(ui.getByRole('search', { name: 'Find stock' }).getByRole('textbox'))
      .first()
      .fill('8901000000024')
    const stock = ui.getByRole('table', { name: 'Inventory' })
    await expect(stock).toContainText('6 box + 7 pcs')
    await expect(stock).toContainText('Also sold as Box (12 pcs)')
    await shot(ui, 'pack-stock')
    await ui.getByRole('button', { name: 'Movements for Marie Biscuits Piece' }).click()
    const history = ui.getByRole('dialog', { name: /Stock movements/ })
    await expect(history).toContainText('5 box')
    await shot(ui, 'pack-history')
    await history.getByRole('button', { name: 'Close' }).first().click()
    await ui.getByRole('button', { name: 'Count stock' }).click()
    const sheet = ui.getByRole('dialog', { name: 'Count stock' })
    await sheet.getByLabel('Find on sheet').fill('8901000000024')
    await expect(sheet).toContainText('Box found. Count in pcs: 1 Box = 12 pcs.')
    await shot(ui, 'pack-count')
    await sheet.getByRole('button', { name: 'Close' }).first().click()

    // A purchase line says how many pieces the boxes are.
    await goTo(ui, '/purchases?tab=receipts')
    await ui.getByRole('button', { name: 'Receive without order' }).first().click()
    const goods = ui.getByRole('dialog').last()
    await goods.getByLabel('Add an item').fill('Marie')
    await goods.getByRole('button', { name: /Marie Biscuits Box/ }).click()
    await goods.getByLabel('Quantity (box)').fill('5')
    await expect(goods).toContainText('= 60 pcs')
    await goods.getByLabel('Add an item').fill('Marie')
    await goods.getByRole('button', { name: /Marie Biscuits Piece/ }).click()
    await shot(ui, 'pack-purchase')
  })
})
