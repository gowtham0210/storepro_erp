import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { _electron as electron, expect, test } from '@playwright/test'
import { fillCatalogue } from '../../e2e/demo/southIndianCatalogue'
import {
  closeStorePro,
  goTo,
  invokeIpc,
  APP_DIR,
  ELECTRON_PATH,
  EXTRA_ARGS,
  launchEnv,
  type StoreProApp,
  setNetwork,
  OWNER,
  TEST_STORE
} from '../../e2e/fixtures'

/**
 * Drives the built app (run `npx electron-vite build` first) in a throwaway data folder,
 * fills it with the South Indian demo store, rings up some sales, and saves screenshots
 * into launch-video/assets/screens for the launch film.
 */
const OUT = resolve(import.meta.dirname, '../assets/screens')

async function shot(ui: Page, name: string): Promise<void> {
  await ui.waitForTimeout(450)
  await ui.screenshot({ path: join(OUT, `${name}.png`) })
}

test('capture launch video screens', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'storepro-launch-'))
  // Render at 2x so the film can zoom into the screens and stay sharp.
  const app = await electron.launch({
    executablePath: ELECTRON_PATH,
    args: [...EXTRA_ARGS, '--force-device-scale-factor=2', APP_DIR],
    env: launchEnv(dir)
  })
  const ui = await app.firstWindow()
  await ui.getByRole('heading', { level: 1 }).waitFor()
  const sp: StoreProApp = { app, window: ui, userDataDir: dir }
  try {
    await sp.app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]!
      w.setContentSize(1440, 810)
      w.center()
    })

    // Store setup with a believable store.
    const store = {
      ...TEST_STORE,
      name: 'Sri Murugan Provisions',
      addressLine1: '48 Usman Road, T. Nagar',
      city: 'Chennai',
      regionCode: 'TN',
      postalCode: '600017',
      phone: '+91 44 2434 5678',
      taxRegistrationNumber: null,
      receiptFooter: 'Nandri! Please visit again.'
    }
    const res = await ui.evaluate(
      (input) => window.storepro.invoke('setup:complete', input),
      { store, administrator: OWNER }
    )
    if (!res.ok) throw new Error(`setup failed ${JSON.stringify(res.error)}`)
    await ui.reload()
    await ui.getByRole('heading', { level: 1, name: 'Billing' }).waitFor()

    console.log(await fillCatalogue(ui))

    // People and money.
    const customers = [
      ['Lakshmi Narayanan', '+919840011223'],
      ['Meenakshi Sundaram', '+919841022334'],
      ['Karthik Raja', '+919444033445'],
      ['Divya Prakash', '+919962044556'],
      ['Senthil Kumar', '+919003055667'],
      ['Anitha Balaji', '+919551066778']
    ]
    const customerIds: number[] = []
    for (const [name, phone] of customers) {
      const c = await invokeIpc<{ customerId: number }>(ui, 'customers:create', {
        name,
        phone,
        email: null,
        address: null,
        taxRegistrationNumber: null
      })
      customerIds.push(c.customerId)
    }
    for (const [name, phone] of [
      ['Aavin Dairy Depot', '+914428221100'],
      ['Sakthi Masala Distributors', '+914425551200'],
      ['Madurai Grain Traders', '+914522330044']
    ]) {
      await invokeIpc(ui, 'suppliers:create', {
        name,
        contactPerson: null,
        phone,
        email: null,
        address: null,
        taxRegistrationNumber: null,
        paymentTerms: null
      }).catch((e) => console.log('supplier create skipped:', String(e).slice(0, 120)))
    }

    const methods = await invokeIpc<{ paymentMethodId: number; kind: string }[]>(
      ui,
      'payments:list-methods'
    )
    const pm = (kind: string): number =>
      (methods.find((m) => m.kind === kind) ?? methods.find((m) => m.kind === 'cash')!).paymentMethodId

    // Ring up a busy day of sales through the real checkout.
    const baskets = [
      ['RICE-PONNI', 'DAL-TOOR', 'IDHAYAM-1L', 'AACHI-SAMBAR-100'],
      ['AAVINMILK-500', 'PARLEG-250', 'MARIE-250'],
      ['SONA-25KG', 'VVS-1L', 'TATASALT-1KG'],
      ['ATTA-5KG', 'DAL-MOONG', 'KADUGU-100', 'JEERAGAM-100'],
      ['MEDIMIX-125', 'COLGATE-200', 'HAMAM-150'],
      ['IDHAYAM-500', 'AAVINCURD-500', 'AAVINBUTTER-100', 'GOODDAY-75'],
      ['BASMATI-1KG', 'RIN-250', 'VIM-200'],
      ['DAL-URAD', 'RICE-IDLI', 'RAVA-500G', 'SEMIYA-180G'],
      ['KARPOORAM-50', 'DEEPAM-1L', 'MATCHES-10'],
      ['MURUKKU-200', 'APPALAM-200', 'MARIE-250']
    ]
    let n = 0
    for (let round = 0; round < 4; round++) {
      for (const basket of baskets) {
        const lines = []
        let total = 0
        for (const sku of basket) {
          const item = await invokeIpc<{
            variantId: number
            sellingPriceMinor: number
            allowsFraction: boolean
          } | null>(ui, 'products:find-by-barcode', { barcode: sku })
          if (!item) continue
          const qty = item.allowsFraction ? 500 + ((n * 250) % 1000) : 1000 * (1 + ((n + round) % 3))
          lines.push({
            variantId: item.variantId,
            quantityMilli: qty,
            unitPriceMinor: item.sellingPriceMinor
          })
          total += Math.round((item.sellingPriceMinor * qty) / 1000)
        }
        const mode = n % 3
        const payments =
          mode === 0
            ? [{ paymentMethodId: pm('cash'), amountMinor: total, tenderedMinor: Math.ceil(total / 10000) * 10000 }]
            : mode === 1
              ? [{ paymentMethodId: pm('upi'), amountMinor: total, reference: `UPI${1000 + n}` }]
              : [{ paymentMethodId: pm('card'), amountMinor: total }]
        await invokeIpc(ui, 'sales:checkout', {
          checkoutKey: `launch-${n}`,
          customerId: n % 4 === 0 ? customerIds[n % customerIds.length] : null,
          lines,
          payments
        }).catch((e) => console.log('checkout skipped:', String(e).slice(0, 160)))
        n++
      }
    }

    // Screens.
    await ui.reload()
    await ui.getByRole('heading', { level: 1, name: 'Billing' }).waitFor()
    await shot(ui, 'billing-empty')

    const scan = ui.getByLabel('Scan barcode or enter SKU')
    const steps = ['RICE-PONNI', 'AAVINMILK-500', 'GOLDWINNER-1L', 'DAL-TOOR', 'PARLEG-250', 'AACHI-SAMBAR-100']
    let i = 0
    for (const sku of steps) {
      await scan.fill(sku)
      await scan.press('Enter')
      i++
      await shot(ui, `billing-cart-${i}`)
    }
    await ui.getByRole('button', { name: /Take payment/ }).click()
    const pay = ui.getByRole('dialog', { name: 'Take payment' })
    await pay.getByLabel('Cash tendered').fill('1000')
    await shot(ui, 'billing-pay')
    await pay.getByRole('button', { name: 'Complete sale' }).click()
    const done = ui.getByRole('dialog', { name: /Sale completed/ })
    await done.waitFor()
    await shot(ui, 'billing-done')
    await done.getByRole('button', { name: 'Start next bill' }).click()

    for (const [path, name] of [
      ['/sales', 'sales'],
      ['/customers', 'customers'],
      ['/products', 'products'],
      ['/inventory', 'inventory'],
      ['/suppliers', 'suppliers'],
      ['/purchases', 'purchases'],
      ['/reports', 'reports'],
      ['/expenses', 'expenses'],
      ['/audit', 'audit'],
      ['/settings', 'settings']
    ] as const) {
      await goTo(ui, path)
      await shot(ui, name)
      if (name === 'settings') {
        await ui.getByRole('heading', { name: /backup/i }).first().scrollIntoViewIfNeeded()
        await shot(ui, 'settings-backup')
      }
      if (name === 'reports') {
        await ui.getByRole('tab', { name: 'Top items' }).click()
        await shot(ui, 'reports-top')
        await ui.getByRole('tab', { name: 'Sales', exact: true }).click()
        await shot(ui, 'reports-sales')
      }
    }

    // Offline: the app keeps working with the network cut.
    await goTo(ui, '/billing')
    await setNetwork(sp, false)
    await ui.waitForTimeout(6000)
    await shot(ui, 'offline-billing')
    // And it keeps billing with the network cut.
    const offlineScan = ui.getByLabel('Scan barcode or enter SKU')
    let k = 0
    for (const sku of ['AAVINMILK-500', 'RICE-IDLI', 'MEDIMIX-125']) {
      await offlineScan.fill(sku)
      await offlineScan.press('Enter')
      k++
      await shot(ui, `offline-cart-${k}`)
    }
    await ui.getByRole('button', { name: /Take payment/ }).click()
    const offlinePay = ui.getByRole('dialog', { name: 'Take payment' })
    await offlinePay.getByLabel('Cash tendered').fill('500')
    await offlinePay.getByRole('button', { name: 'Complete sale' }).click()
    await ui.getByRole('dialog', { name: /Sale completed/ }).waitFor()
    await shot(ui, 'offline-done')
    await expect(ui.getByRole('heading', { level: 1, name: 'Billing' })).toBeVisible()
  } finally {
    await closeStorePro(sp)
    rmSync(dir, { recursive: true, force: true })
  }
})
