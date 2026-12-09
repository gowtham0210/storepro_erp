import type { Page } from '@playwright/test'
import { expect, goTo, invokeIpc, test } from './fixtures'

/**
 * M25-15: a warranty claim from start to finish in the real app, with the keyboard alone: find
 * the sold phone, open a claim, send it to the service centre, record the new device it came
 * back as, and hand it over. Stock never moves (D1); lookup by either serial shows the story.
 */

const OLD_SERIAL = 'PHX-1001'
const NEW_IMEI = '356938035643809'

async function sellPhone(ui: Page): Promise<{ variantId: number; invoiceNumber: string }> {
  await invokeIpc(ui, 'modules:set-enabled', { code: 'electronics', enabled: true })
  const classes = await invokeIpc<{ taxClassId: number; name: string }[]>(ui, 'tax:list-classes')
  const gst18 = classes.find((c) => c.name === 'GST 18%')
  if (!gst18) throw new Error('GST 18% is not seeded')
  const product = await invokeIpc<{ productId: number; variants: { variantId: number }[] }>(
    ui,
    'products:create',
    {
      name: 'Phone X',
      categoryId: null,
      taxClassId: gst18.taxClassId,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        {
          variantName: null,
          sku: 'PHONE-X',
          unitCode: 'pcs',
          sellingPriceMinor: 15_000_00,
          mrpMinor: null,
          costPriceMinor: null,
          reorderLevelMilli: null,
          barcodes: []
        }
      ]
    }
  )
  const variantId = product.variants[0]?.variantId ?? 0
  await invokeIpc(ui, 'serials:set-tracking', {
    productId: product.productId,
    tracksSerials: true,
    warrantyMonths: 12
  })
  await invokeIpc(ui, 'inventory:adjust', {
    reasonCode: 'opening_stock',
    notes: null,
    items: [{ variantId, quantityDeltaMilli: 2000 }],
    serials: {
      lines: [{ variantId, add: [{ serialPrimary: OLD_SERIAL }, { serialPrimary: 'PHX-1002' }] }]
    }
  })
  const customer = await invokeIpc<{ customerId: number }>(ui, 'customers:create', {
    name: 'Meena',
    phone: '9840012345',
    email: null,
    address: null,
    taxRegistrationNumber: null
  })
  const [device] = await invokeIpc<{ serialUnitId: number }[]>(ui, 'serials:find-for-sale', {
    text: OLD_SERIAL
  })
  const methods = await invokeIpc<{ paymentMethodId: number; methodCode: string }[]>(
    ui,
    'payments:list-methods'
  )
  const cash = methods.find((m) => m.methodCode === 'cash')?.paymentMethodId ?? 0
  const sale = await invokeIpc<{ invoiceNumber: string }>(ui, 'sales:checkout', {
    checkoutKey: 'e2e-claim-sale',
    customerId: customer.customerId,
    lines: [
      {
        variantId,
        quantityMilli: 1000,
        unitPriceMinor: 15_000_00,
        serialUnitIds: [device?.serialUnitId ?? 0]
      }
    ],
    payments: [{ paymentMethodId: cash, amountMinor: 15_000_00, tenderedMinor: 15_000_00 }]
  })
  return { variantId, invoiceNumber: sale.invoiceNumber }
}

async function onHand(ui: Page, variantId: number): Promise<number> {
  const page = await invokeIpc<{ items: { variantId: number; onHandMilli: number }[] }>(
    ui,
    'inventory:list',
    { search: 'PHONE-X' }
  )
  return page.items.find((i) => i.variantId === variantId)?.onHandMilli ?? -1
}

/** Press Tab until the target has focus, failing if it never gets there. */
async function tabTo(ui: Page, target: ReturnType<Page['getByRole']>, max = 40): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return
    await ui.keyboard.press('Tab')
  }
  await expect(target).toBeFocused()
}

test('a warranty claim from opening to handing over a new device, by keyboard', async ({ ui }) => {
  const { variantId, invoiceNumber } = await sellPhone(ui)
  const stockBefore = await onHand(ui, variantId)
  const shots = process.env['CLAIM_SHOTS']

  // The screen reads which modules are on when it starts.
  await ui.reload()
  await ui.getByRole('heading', { level: 1 }).waitFor()
  await goTo(ui, '/serials')
  const search = ui.getByLabel('Serial, IMEI, invoice number or phone number')
  await search.focus()
  await ui.keyboard.type(OLD_SERIAL)
  const card = ui.getByTestId('device-card')
  await expect(card).toContainText(invoiceNumber)

  // Open the claim.
  await tabTo(ui, card.getByRole('button', { name: 'Open warranty claim' }))
  await ui.keyboard.press('Enter')
  const openDialog = ui.getByRole('dialog', { name: 'Open a warranty claim' })
  await expect(openDialog.getByLabel(/Problem/)).toBeFocused()
  await ui.keyboard.type('Does not charge')
  if (shots) await ui.screenshot({ path: `${shots}/1-open.png` })
  await tabTo(ui, openDialog.getByRole('button', { name: 'Open claim' }))
  await ui.keyboard.press('Enter')

  const claim = ui.getByRole('dialog', { name: 'Warranty claim WCL000001' })
  await expect(claim).toContainText('Does not charge')
  await expect(claim.getByRole('button', { name: 'Print claim slip' })).toBeVisible()

  // Send it to the service centre.
  await tabTo(ui, claim.getByRole('button', { name: 'Send to service centre' }))
  await ui.keyboard.press('Enter')
  await expect(claim.getByLabel(/Service centre/)).toBeFocused()
  await ui.keyboard.type('Brand care, MG Road')
  await ui.keyboard.press('Enter')
  await expect(claim).toContainText('Sent to the service centre (Brand care, MG Road)')

  // The service centre gives a new phone.
  await tabTo(ui, claim.getByRole('button', { name: 'Record a new device' }))
  await ui.keyboard.press('Enter')
  await expect(claim.getByLabel(/New serial number/)).toBeFocused()
  await ui.keyboard.type(NEW_IMEI)
  if (shots) await ui.screenshot({ path: `${shots}/2-replace.png` })
  await ui.keyboard.press('Enter')
  await expect(claim).toContainText(`Replaced with a new device ${NEW_IMEI}`)

  // Hand it over.
  await tabTo(ui, claim.getByRole('button', { name: 'Hand back to customer' }))
  await ui.keyboard.press('Enter')
  const sure = ui.getByRole('dialog', { name: 'Hand the device back?' })
  await tabTo(ui, sure.getByRole('button', { name: 'Hand back' }))
  await ui.keyboard.press('Enter')
  await expect(claim).toContainText('Handed back to the customer')
  if (shots) await ui.screenshot({ path: `${shots}/3-claim.png` })
  await ui.keyboard.press('Escape')
  await expect(claim).toBeHidden()

  // Stock never moved, and lookup by either serial shows the story.
  expect(await onHand(ui, variantId)).toBe(stockBefore)
  await search.fill(NEW_IMEI)
  await expect(card).toContainText('This device replaced PHX-1001')
  await expect(card).toContainText(invoiceNumber)
  if (shots) await ui.screenshot({ path: `${shots}/4-new-device.png` })
  await search.fill(OLD_SERIAL)
  await expect(card).toContainText('Replaced under warranty claim WCL000001')

  // The claims tab lists it with its status.
  await tabTo(ui, ui.getByRole('tab', { name: 'Warranty claims' }), 60)
  await ui.keyboard.press('Enter')
  await ui.getByLabel('Show').selectOption({ label: 'All claims' })
  const table = ui.getByRole('table', { name: 'Warranty claims' })
  await expect(table).toContainText('WCL000001')
  await expect(table).toContainText('Handed back')
  if (shots) await ui.screenshot({ path: `${shots}/5-tab.png` })
})

test('an open claim shows on the warranty report, by age and by product', async ({ ui }) => {
  await sellPhone(ui)
  const found = await invokeIpc<{ devices: { serialUnitId: number; serialPrimary: string }[] }>(
    ui,
    'serials:lookup',
    { query: OLD_SERIAL }
  )
  const device = found.devices.find((d) => d.serialPrimary === OLD_SERIAL)
  const opened = await invokeIpc<{ claimId: number }>(ui, 'warranty:open', {
    serialUnitId: device?.serialUnitId ?? 0,
    problem: 'Screen flickers',
    requestKey: 'e2e-report-claim'
  })
  await invokeIpc(ui, 'warranty:send', { claimId: opened.claimId, serviceCentre: 'Brand care' })

  // The screen reads which modules are on when it starts.
  await ui.reload()
  await ui.getByRole('heading', { level: 1 }).waitFor()
  await goTo(ui, '/reports?tab=warranty')
  const table = ui.getByRole('table', { name: 'Open warranty claims' })
  await expect(table).toContainText('WCL000001')
  await expect(table).toContainText('With the service centre')
  await expect(table).toContainText('Opened today')
  await expect(table).toContainText('At Brand care')
  await expect(ui.getByRole('table', { name: 'Open claims by product' })).toContainText('Phone X')
  await expect(
    ui.getByRole('region', { name: 'Open warranty claims' }).getByRole('button', {
      name: 'Export CSV'
    })
  ).toBeVisible()
  if (process.env['CLAIM_SHOTS']) {
    await table.scrollIntoViewIfNeeded()
    await ui.screenshot({ path: `${process.env['CLAIM_SHOTS']}/6-report.png` })
  }
})
