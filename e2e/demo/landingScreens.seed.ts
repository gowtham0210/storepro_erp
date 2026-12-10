import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type Page } from '@playwright/test'
import { closeStorePro, goTo, invokeIpc, launchStorePro, OWNER } from '../fixtures'
import { fillCatalogue } from './southIndianCatalogue'

/**
 * Takes the real StorePro screenshots used on the landing page (landing/assets/screens). It runs
 * the built app in a throw-away data folder with made-up data, so nothing of a real shop is shown.
 * Not part of the test suite (the name ends in .seed.ts). Run:
 *
 *   npx electron-vite build
 *   npx playwright test --config e2e/demo/playwright.demo.config.ts landingScreens
 */

test.setTimeout(10 * 60_000)

/** Valid IMEI numbers: a 14-digit start, a counter, and the check digit the app tests for. */
function imeis(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => {
    const body = start.slice(0, 13) + String(i + 1)
    let sum = 0
    for (let k = 0; k < 14; k++) {
      let d = Number(body[13 - k])
      if (k % 2 === 0) {
        d *= 2
        if (d > 9) d -= 9
      }
      sum += d
    }
    return body + String((10 - (sum % 10)) % 10)
  })
}

const OUT = resolve(import.meta.dirname, '../../landing/assets/screens')

async function sku(ui: Page, code: string): Promise<{ variantId: number }> {
  const found = await invokeIpc<{ variantId: number } | null>(ui, 'products:find-by-barcode', {
    barcode: code
  })
  if (!found) throw new Error(`No product with SKU ${code}`)
  return found
}

test('capture the landing page screens', async () => {
  mkdirSync(OUT, { recursive: true })
  const store = await launchStorePro(mkdtempSync(join(tmpdir(), 'storepro-shots-')))
  const ui = store.window
  try {
    await store.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 900)
    })
    await ui.waitForTimeout(500)
    await fillCatalogue(ui)
    // Make the recovery key, so the reminder banner is not in the pictures.
    await invokeIpc(ui, 'auth:create-recovery-key', { currentPassword: OWNER.password }).catch(
      () => undefined
    )

    // Electronics: a few phones with serial numbers, one sold with a warranty.
    await invokeIpc(ui, 'modules:set-enabled', { code: 'electronics', enabled: true })
    const classes = await invokeIpc<{ taxClassId: number; name: string }[]>(ui, 'tax:list-classes')
    const gst18 = classes.find((c) => c.name === 'GST 18%')?.taxClassId ?? 0
    const phones = [
      ['Redmi 13C 128 GB', 'PH-REDMI13C', 10_999_00, imeis('35693803564380', 3)],
      ['Samsung Galaxy M14', 'PH-GALAXYM14', 13_499_00, imeis('35209900176148', 2)],
      ['Realme Narzo 60x', 'PH-NARZO60X', 12_999_00, imeis('86123456789012', 1)]
    ] as const
    const methods = await invokeIpc<{ paymentMethodId: number; methodCode: string }[]>(
      ui,
      'payments:list-methods'
    )
    const cash = methods.find((m) => m.methodCode === 'cash')?.paymentMethodId ?? 0
    const upi = methods.find((m) => m.methodCode === 'upi')?.paymentMethodId ?? cash
    let firstPhone = 0
    for (const [name, code, price, serials] of phones) {
      const product = await invokeIpc<{ productId: number; variants: { variantId: number }[] }>(
        ui,
        'products:create',
        {
          name,
          categoryId: null,
          taxClassId: gst18,
          hsnCode: '8517',
          tracksInventory: true,
          variants: [
            {
              variantName: null,
              sku: code,
              unitCode: 'pcs',
              sellingPriceMinor: price,
              mrpMinor: null,
              costPriceMinor: null,
              reorderLevelMilli: null,
              barcodes: []
            }
          ]
        }
      )
      const variantId = product.variants[0]?.variantId ?? 0
      if (!firstPhone) firstPhone = variantId
      await invokeIpc(ui, 'serials:set-tracking', {
        productId: product.productId,
        tracksSerials: true,
        warrantyMonths: 12
      })
      await invokeIpc(ui, 'inventory:adjust', {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId, quantityDeltaMilli: serials.length * 1000 }],
        serials: { lines: [{ variantId, add: serials.map((s) => ({ serialPrimary: s })) }] }
      })
    }
    const customer = await invokeIpc<{ customerId: number }>(ui, 'customers:create', {
      name: 'Ravi Kumar',
      phone: '9840012345',
      email: null,
      address: null,
      taxRegistrationNumber: null
    })
    const [device] = await invokeIpc<{ serialUnitId: number }[]>(ui, 'serials:find-for-sale', {
      text: imeis('35693803564380', 1)[0] ?? ''
    })
    await invokeIpc(ui, 'sales:checkout', {
      checkoutKey: 'shot-phone',
      customerId: customer.customerId,
      lines: [
        {
          variantId: firstPhone,
          quantityMilli: 1000,
          unitPriceMinor: 10_999_00,
          serialUnitIds: [device?.serialUnitId ?? 0]
        }
      ],
      payments: [{ paymentMethodId: upi, amountMinor: 10_999_00, tenderedMinor: 10_999_00 }]
    })
    // A few grocery sales so the reports and the sales list have something real to show.
    const price: Record<string, number> = {
      'RICE-PONNI': 58,
      'RICE-IDLI': 48,
      'RICE-SEERAGA': 120,
      'DAL-TOOR': 165,
      SUGAR: 46,
      'CHEKKU-GN': 220
    }
    const sales: [string, number][][] = [
      [
        ['RICE-PONNI', 5],
        ['DAL-TOOR', 2],
        ['SUGAR', 3],
        ['CHEKKU-GN', 1]
      ],
      [
        ['RICE-IDLI', 3],
        ['SUGAR', 2]
      ],
      [
        ['RICE-SEERAGA', 1],
        ['RICE-PONNI', 2]
      ]
    ]
    let n = 0
    for (const basket of sales) {
      const lines = []
      let total = 0
      for (const [code, qty] of basket) {
        const v = await sku(ui, code)
        const unit = (price[code] ?? 100) * 100
        lines.push({ variantId: v.variantId, quantityMilli: qty * 1000, unitPriceMinor: unit })
        total += unit * qty
      }
      await invokeIpc(ui, 'sales:checkout', {
        checkoutKey: `shot-sale-${n++}`,
        customerId: null,
        lines,
        payments: [{ paymentMethodId: cash, amountMinor: total, tenderedMinor: total }]
      })
    }

    // The printed bills: an 80 mm and a 58 mm receipt, and the A4 invoice with the phone's IMEI.
    const list = await invokeIpc<{ items: { saleId: number; invoiceNumber: string }[] }>(
      ui,
      'sales:list',
      {}
    )
    const grocerySale = list.items.find((i) => i.invoiceNumber === 'INV000002') ?? list.items[0]
    const phoneSale = list.items.find((i) => i.invoiceNumber === 'INV000001')
    const render = async (html: string, width: number, name: string): Promise<void> => {
      const png = await store.app.evaluate(
        async ({ BrowserWindow }, args) => {
          const win = new BrowserWindow({ show: false, width: args.width, height: 1400 })
          await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(args.html))
          await new Promise((r) => setTimeout(r, 400))
          const height = await win.webContents.executeJavaScript(
            'Math.ceil(document.documentElement.scrollHeight)'
          )
          win.setContentSize(args.width, Math.min(height, 2400))
          await new Promise((r) => setTimeout(r, 200))
          const image = await win.webContents.capturePage()
          win.destroy()
          return image.toPNG().toString('base64')
        },
        { html, width }
      )
      writeFileSync(join(OUT, `${name}.png`), Buffer.from(png, 'base64'))
    }
    if (grocerySale) {
      for (const mm of [80, 58] as const) {
        await invokeIpc(ui, 'printers:set-config', {
          printerName: null,
          paperWidthMm: mm,
          printMode: 'driver',
          autoPrintReceipt: false,
          openCashDrawer: false
        })
        const preview = await invokeIpc<{ html: string }>(ui, 'receipts:preview', {
          saleId: grocerySale.saleId
        })
        await render(preview.html, mm === 80 ? 420 : 320, `receipt-${mm}mm`)
      }
    }
    if (phoneSale) {
      const invoice = await invokeIpc<{ html: string }>(ui, 'invoices:preview', {
        saleId: phoneSale.saleId
      }).catch(() => null)
      if (invoice) await render(invoice.html, 794, 'invoice-a4')
    }

    await ui.reload()
    await ui.waitForTimeout(1500)

    const shot = async (path: string, name: string, ready?: () => Promise<void>): Promise<void> => {
      await goTo(ui, path)
      await ui.waitForTimeout(1200)
      if (ready) await ready()
      await ui.screenshot({ path: join(OUT, `${name}.png`) })
    }

    // Billing: a bill with several items in it.
    await goTo(ui, '/billing')
    await ui.waitForTimeout(800)
    const scan = ui.getByLabel('Scan barcode or enter SKU')
    for (const code of ['RICE-PONNI', 'RICE-PONNI', 'DAL-TOOR', 'SUGAR', 'SUGAR', 'CHEKKU-GN']) {
      await scan.fill(code)
      await scan.press('Enter')
      await ui.waitForTimeout(250)
    }
    await ui.waitForTimeout(500)
    await ui.screenshot({ path: join(OUT, 'billing.png') })
    // Only loose goods (no packed brand names) are shown in the pictures.
    const onlyLoose = async (): Promise<void> => {
      await ui
        .getByLabel(/Search/)
        .first()
        .fill('loose')
      await ui.waitForTimeout(1200)
    }
    await shot('/products', 'products', onlyLoose)
    await shot('/inventory', 'stock', onlyLoose)
    await shot('/customers', 'customers')
    await shot('/sales', 'sales')
    await shot('/reports', 'reports')
    await shot('/serials', 'devices', async () => {
      const box = ui.getByPlaceholder(/Serial, IMEI/)
      await box.fill(imeis('35693803564380', 1)[0] ?? '')
      await box.press('Enter')
      await ui.waitForTimeout(1500)
    })
  } finally {
    await closeStorePro(store)
  }
})
