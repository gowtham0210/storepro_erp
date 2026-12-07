import { homedir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, test, type Page } from '@playwright/test'
import { calculateBill, type PricingRules } from '../../src/shared/pricing'
import { quoteReturn } from '../../src/shared/returns'
import { APP_DIR, ELECTRON_PATH, EXTRA_ARGS, invokeIpc, launchEnv } from '../fixtures'
import { fillCatalogue } from './southIndianCatalogue'

/**
 * Fills a store you are exploring with Release 1.1 mock data, on top of the South Indian
 * catalogue (which it adds first if the store has no products yet):
 *
 *  - customers with credit limits and opening balances of different ages, so Owed to us
 *    shows every ageing group,
 *  - suppliers with payment terms, opening balances, received bills and part payments,
 *  - Wholesale and Staff price lists with a quantity price, assigned to customers, and an offer,
 *  - cash, UPI and credit sales (one split), repayments, returns, an exchange and a return
 *    without an invoice.
 *
 * It drives the real app through the same calls the screens make, signed in as you: the app
 * opens, you sign in, and the script does the rest. It never handles your password. If a
 * customer called Meena Stores already exists it stops, so it does not add the data twice.
 * Close StorePro first, then:
 *
 *   npx electron-vite build
 *   npx playwright test --config e2e/demo/playwright.demo.config.ts release11
 *
 * The data folder is StorePro's own folder (the one `npm run dev` uses) unless
 * STOREPRO_SEED_DIR names another. Names, prices and amounts are made up.
 */

test.setTimeout(15 * 60_000)

const IST = 'Asia/Kolkata'
const today = (): string => new Date().toLocaleDateString('en-CA', { timeZone: IST })
const daysAgo = (days: number): string => {
  const d = new Date(`${today()}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}
const daysAhead = (days: number): string => daysAgo(-days)
/** A value that must be there; the message says what is missing. */
function need<T>(value: T | undefined, what = 'a value the script just made'): T {
  if (value === undefined) throw new Error(`Missing ${what}`)
  return value
}
const paise = (rupees: number): number => Math.round(rupees * 100)

function defaultDataDir(): string {
  if (process.platform === 'darwin')
    return join(homedir(), 'Library', 'Application Support', 'StorePro')
  if (process.platform === 'win32') return join(process.env['APPDATA'] ?? homedir(), 'StorePro')
  return join(homedir(), '.config', 'StorePro')
}

interface Item {
  variantId: number
  productId: number
  name: string
  sku: string
  sellingPriceMinor: number
  taxClassId: number
  allowsFraction: boolean
}

async function seed11(ui: Page): Promise<string> {
  const log: string[] = []
  const call = <T>(channel: string, input?: unknown): Promise<T> => invokeIpc<T>(ui, channel, input)
  const step = async (name: string, fn: () => Promise<unknown>): Promise<void> => {
    try {
      await fn()
      log.push(`  ok   ${name}`)
    } catch (error) {
      log.push(`  FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // ---- Look things up ------------------------------------------------------
  const settings = await call<{
    regime: PricingRules['regime']
    pricesIncludeTax: boolean
    roundingMinor: number
  }>('pricing:get-settings')
  const rules: PricingRules = {
    pricesIncludeTax: settings.pricesIncludeTax,
    regime: settings.regime,
    roundingMinor: settings.roundingMinor
  }
  const taxClasses =
    await call<{ taxClassId: number; rateBp: number; cessRateBp: number }[]>('tax:list-classes')
  const methods = await call<{ paymentMethodId: number; kind: string }[]>('payments:list-methods')
  const method = (kind: string): number => {
    const found = methods.find((m) => m.kind === kind)
    if (!found) throw new Error(`No ${kind} payment method`)
    return found.paymentMethodId
  }
  const items = new Map<string, Item>()
  const item = async (sku: string): Promise<Item> => {
    const cached = items.get(sku)
    if (cached) return cached
    const found = await call<Item | null>('products:find-by-barcode', { barcode: sku })
    if (!found) throw new Error(`Item ${sku} is not in the catalogue`)
    items.set(sku, found)
    return found
  }
  const reasons =
    await call<{ returnReasonCode: string; name: string; active: boolean }[]>(
      'returns:list-reasons'
    )
  const reasonCode = (name: string): string =>
    need(
      reasons.find((r) => r.active && r.name.toLowerCase().startsWith(name)) ??
        reasons.find((r) => r.active),
      'return reason'
    ).returnReasonCode

  // ---- Returns policy ------------------------------------------------------
  await step('return policy: 7 days, manager may override, no-invoice returns up to ₹500', () =>
    call('returns:set-policy', {
      windowDays: 7,
      managerCanOverride: true,
      noInvoiceLimitMinor: paise(500)
    })
  )

  // ---- Customers -----------------------------------------------------------
  const customer = async (
    name: string,
    phone: string,
    credit: { limit: number } | null,
    opening: { rupees: number; daysAgo: number } | null
  ): Promise<number> => {
    const made = await call<{ customerId: number }>('customers:create', {
      name,
      phone,
      email: null,
      address: null,
      taxRegistrationNumber: null
    })
    if (credit) {
      await call('customers:set-credit', {
        customerId: made.customerId,
        allowCredit: true,
        creditLimitMinor: paise(credit.limit)
      })
    }
    if (opening) {
      await call('customers:set-opening-balance', {
        customerId: made.customerId,
        amountMinor: paise(opening.rupees),
        asOfDate: daysAgo(opening.daysAgo)
      })
    }
    return made.customerId
  }
  const ids: Record<string, number> = {}
  await step('customers with credit limits and opening balances', async () => {
    ids['meena'] = await customer(
      'Meena Stores',
      '+919840011111',
      { limit: 50_000 },
      { rupees: 8_000, daysAgo: 75 }
    )
    ids['ravi'] = await customer(
      'Ravi Traders',
      '+919840022222',
      { limit: 25_000 },
      { rupees: 12_000, daysAgo: 40 }
    )
    ids['lakshmi'] = await customer(
      'Lakshmi Tiffin Centre',
      '+919840033333',
      { limit: 10_000 },
      { rupees: 2_500, daysAgo: 10 }
    )
    ids['kumar'] = await customer(
      'Kumar Hotel',
      '+919840044444',
      { limit: 20_000 },
      { rupees: 18_000, daysAgo: 100 }
    )
    ids['anand'] = await customer('Anand Sweets', '+919840055555', { limit: 3_000 }, null)
    ids['saraswathi'] = await customer('Saraswathi', '+919840066666', null, null)
  })

  // ---- Price lists, a quantity price and an offer --------------------------
  const lists: Record<string, number> = {}
  await step(
    'price lists Wholesale (8% under) and Staff (15% under), a 25 kg rice price, and an offer',
    async () => {
      const wholesaleSkus = [
        'RICE-PONNI',
        'DAL-TOOR',
        'GOLDWINNER-1L',
        'PARLEG-250',
        'ATTA-5KG',
        'BASMATI-5KG',
        'COLGATE-200',
        'AAVINGHEE-500'
      ]
      for (const [name, off] of [
        ['Wholesale', 0.08],
        ['Staff', 0.15]
      ] as const) {
        const list = await call<{ priceListId: number }>('price-lists:create', { name })
        lists[name] = list.priceListId
        for (const sku of wholesaleSkus) {
          const it = await item(sku)
          await call('price-lists:add-item', {
            priceListId: list.priceListId,
            variantId: it.variantId,
            priceMinor: Math.round(it.sellingPriceMinor * (1 - off)),
            minQuantityMilli: 0,
            validFrom: null,
            validTo: null,
            acknowledgeLowPrice: true
          })
        }
      }
      const rice = await item('RICE-PONNI')
      await call('price-lists:set-quantity-prices', {
        priceListId: lists['Wholesale'],
        variantId: rice.variantId,
        slabs: [
          { minQuantityMilli: 25_000, priceMinor: Math.round(rice.sellingPriceMinor * 0.88) }
        ],
        acknowledgeLowPrice: true
      })
      await call('price-lists:assign', {
        customerId: ids['meena'],
        priceListId: lists['Wholesale']
      })
      await call('price-lists:assign', { customerId: ids['ravi'], priceListId: lists['Wholesale'] })
      await call('price-lists:assign', { customerId: ids['kumar'], priceListId: lists['Staff'] })
      const oil = await item('GOLDWINNER-1L')
      await call('offers:create', {
        name: 'Oil festival offer',
        kind: 'percent',
        value: 500,
        productId: oil.productId,
        categoryId: null,
        validFrom: daysAgo(2),
        validTo: daysAhead(12),
        canCombine: false,
        acknowledgeLowPrice: true
      })
    }
  )

  // ---- Suppliers, bills and payments ---------------------------------------
  await step(
    'suppliers with payment terms, opening balances, received bills and payments',
    async () => {
      const supplier = async (
        name: string,
        terms: number,
        opening: { rupees: number; daysAgo: number } | null
      ) => {
        const made = await call<{ supplierId: number }>('suppliers:create', {
          name,
          contactPerson: null,
          phone: null,
          email: null,
          address: null,
          taxRegistrationNumber: null,
          paymentTermsDays: terms
        })
        if (opening) {
          await call('suppliers:set-opening-balance', {
            supplierId: made.supplierId,
            amountMinor: paise(opening.rupees),
            asOfDate: daysAgo(opening.daysAgo)
          })
        }
        return made.supplierId
      }
      const anand = await supplier('Anand Wholesale', 30, { rupees: 40_000, daysAgo: 50 })
      const murugan = await supplier('Sri Murugan Traders', 15, { rupees: 15_000, daysAgo: 20 })
      const aavin = await supplier('Aavin Dairy Agency', 7, null)

      const receive = async (
        supplierId: number,
        invoice: string,
        daysBack: number,
        lines: [string, number, number][]
      ) => {
        const built = []
        for (const [sku, qty, costRupees] of lines) {
          built.push({
            variantId: (await item(sku)).variantId,
            quantityMilli: Math.round(qty * 1000),
            unitCostMinor: paise(costRupees)
          })
        }
        await call('purchases:save-receipt', {
          supplierId,
          purchaseOrderId: null,
          supplierInvoiceNumber: invoice,
          supplierInvoiceDate: daysAgo(daysBack),
          lines: built,
          post: true
        })
      }
      await receive(anand, 'AW-2041', 3, [
        ['RICE-PONNI', 200, 52],
        ['DAL-TOOR', 80, 118],
        ['ATTA-5KG', 20, 215]
      ])
      await receive(murugan, 'SMT-880', 12, [
        ['GOLDWINNER-1L', 60, 128],
        ['COLGATE-200', 24, 82]
      ])
      await receive(murugan, 'SMT-912', 2, [['PARLEG-250', 100, 18]])
      await receive(aavin, 'AAV-5531', 1, [
        ['AAVINMILK-500', 120, 24],
        ['AAVINGHEE-500', 10, 285]
      ])

      // ₹15,000 on account to Anand; a part payment set against Murugan's older bill.
      await call('suppliers:record-payment', {
        requestKey: 'seed11-pay-1',
        supplierId: anand,
        amountMinor: paise(15_000),
        method: 'upi',
        paidOn: daysAgo(4),
        reference: 'UPI-8842',
        note: 'Part of old balance',
        allocations: []
      })
      const bills = await call<
        { goodsReceiptId: number; supplierInvoiceNumber: string | null; outstandingMinor: number }[]
      >('suppliers:list-bills', { supplierId: murugan })
      const older = bills.find((b) => b.supplierInvoiceNumber === 'SMT-880')
      if (older) {
        await call('suppliers:record-payment', {
          requestKey: 'seed11-pay-2',
          supplierId: murugan,
          amountMinor: Math.round(older.outstandingMinor / 2),
          method: 'bank_transfer',
          paidOn: daysAgo(1),
          reference: 'NEFT-2290',
          note: null,
          allocations: [
            {
              goodsReceiptId: older.goodsReceiptId,
              amountMinor: Math.round(older.outstandingMinor / 2)
            }
          ]
        })
      }
    }
  )

  // ---- Sales ----------------------------------------------------------------
  let key = 0
  type Pay = 'cash' | 'upi' | 'credit' | { cash: number; credit: 'rest' }
  interface Made {
    saleId: number
    invoiceNumber: string
    lines: { saleItemId: number }[]
  }
  const priceLines = async (customerId: number | null, lines: [string, number][]) => {
    const resolved = await call<{ variantId: number; unitPriceMinor: number }[]>('prices:resolve', {
      customerId,
      lines: await Promise.all(
        lines.map(async ([sku, qty]) => ({
          variantId: (await item(sku)).variantId,
          quantityMilli: Math.round(qty * 1000)
        }))
      )
    })
    const priced = await Promise.all(
      lines.map(async ([sku, qty], i) => {
        const it = await item(sku)
        const tax = taxClasses.find((t) => t.taxClassId === it.taxClassId)
        return {
          variantId: it.variantId,
          quantityMilli: Math.round(qty * 1000),
          unitPriceMinor: resolved[i]?.unitPriceMinor ?? it.sellingPriceMinor,
          tax: { rateBp: tax?.rateBp ?? 0, cessRateBp: tax?.cessRateBp ?? 0 }
        }
      })
    )
    const { payableMinor } = calculateBill(
      {
        lines: priced.map((l) => ({
          quantityMilli: l.quantityMilli,
          unitPriceMinor: l.unitPriceMinor,
          discount: null,
          tax: l.tax
        })),
        billDiscount: null
      },
      rules
    )
    return { priced, payableMinor }
  }
  const sell = async (
    customerId: number | null,
    lines: [string, number][],
    pay: Pay
  ): Promise<Made> => {
    const { priced, payableMinor } = await priceLines(customerId, lines)
    const payments =
      typeof pay === 'object'
        ? [
            {
              paymentMethodId: method('cash'),
              amountMinor: paise(pay.cash),
              tenderedMinor: paise(pay.cash)
            },
            { paymentMethodId: method('credit'), amountMinor: payableMinor - paise(pay.cash) }
          ]
        : pay === 'credit'
          ? [{ paymentMethodId: method('credit'), amountMinor: payableMinor }]
          : [
              {
                paymentMethodId: method(pay),
                amountMinor: payableMinor,
                ...(pay === 'cash' ? { tenderedMinor: payableMinor } : {})
              }
            ]
    return call<Made>('sales:checkout', {
      checkoutKey: `seed11-sale-${++key}`,
      ...(customerId ? { customerId } : {}),
      lines: priced.map(({ variantId, quantityMilli, unitPriceMinor }) => ({
        variantId,
        quantityMilli,
        unitPriceMinor
      })),
      payments
    })
  }
  const sales: Record<string, Made> = {}
  const sale = (
    name: string,
    label: string,
    customerId: number | null,
    lines: [string, number][],
    pay: Pay
  ) =>
    step(label, async () => {
      sales[name] = await sell(customerId, lines, pay)
    })
  await sale(
    'cash1',
    'walk-in cash sale',
    null,
    [
      ['PARLEG-250', 4],
      ['TATASALT-1KG', 2]
    ],
    'cash'
  )
  await sale(
    'upi1',
    'walk-in UPI sale',
    null,
    [
      ['COLGATE-200', 1],
      ['AAVINMILK-500', 3]
    ],
    'upi'
  )
  await sale(
    'cash2',
    'cash sale to Saraswathi',
    ids['saraswathi'] ?? null,
    [
      ['RICE-PONNI', 5],
      ['DAL-TOOR', 2]
    ],
    'cash'
  )
  await sale(
    'meena',
    'credit sale to Meena (Wholesale prices, 30 kg rice price step)',
    ids['meena'] ?? null,
    [
      ['RICE-PONNI', 30],
      ['DAL-TOOR', 10],
      ['GOLDWINNER-1L', 6]
    ],
    'credit'
  )
  await sale(
    'ravi',
    'split sale to Ravi: ₹1,000 cash, the rest on credit',
    ids['ravi'] ?? null,
    [
      ['ATTA-5KG', 8],
      ['BASMATI-5KG', 3]
    ],
    { cash: 1_000, credit: 'rest' }
  )
  await sale(
    'lakshmi',
    'credit sale to Lakshmi',
    ids['lakshmi'] ?? null,
    [
      ['RICE-PONNI', 10],
      ['AAVINGHEE-500', 2]
    ],
    'credit'
  )
  await sale(
    'kumar',
    'credit sale to Kumar (Staff prices)',
    ids['kumar'] ?? null,
    [
      ['GOLDWINNER-1L', 12],
      ['DAL-TOOR', 6]
    ],
    'credit'
  )
  await sale(
    'anand',
    'credit sale to Anand Sweets (near his ₹3,000 limit)',
    ids['anand'] ?? null,
    [['PARLEG-250', 10]],
    'credit'
  )

  // ---- Repayments -----------------------------------------------------------
  const repay = (
    key: string,
    customerId: number,
    rupees: number,
    how: 'cash' | 'upi',
    allocateTo?: number
  ) =>
    call('customers:record-repayment', {
      requestKey: `seed11-repay-${key}`,
      customerId,
      amountMinor: paise(rupees),
      paymentMethodId: method(how),
      receivedOn: today(),
      reference: how === 'upi' ? `UPI-${key}` : null,
      note: null,
      ...(allocateTo ? { allocations: [{ saleId: allocateTo, amountMinor: paise(rupees) }] } : {})
    })
  await step('repayment: Meena ₹5,000 cash (kept on account)', () =>
    repay('meena', need(ids['meena']), 5_000, 'cash')
  )
  await step('repayment: Ravi ₹3,000 UPI', () => repay('ravi', need(ids['ravi']), 3_000, 'upi'))
  await step('repayment: Kumar ₹2,000 cash set against his invoice', () =>
    repay('kumar', need(ids['kumar']), 2_000, 'cash', need(sales['kumar']).saleId)
  )

  // ---- Returns, exchange, return without an invoice -------------------------
  const sheet = async (made: Made) => {
    const found = await call<{
      pricesIncludeTax: boolean
      onAccountOwedMinor: number
      lines: {
        saleItemId: number
        soldMilli: number
        returnedMilli: number
        netMinor: number
        taxes: { code: string; rateBp: number; amountMinor: number }[]
      }[]
    } | null>('returns:find-sale', { invoiceNumber: made.invoiceNumber })
    if (!found) throw new Error(`Invoice ${made.invoiceNumber} not found`)
    return found
  }
  const dueFor = async (
    made: Made,
    requests: {
      saleItemId: number
      quantityMilli: number
      disposition: 'restock' | 'quarantine' | 'write_off'
      returnReasonCode: string
    }[]
  ) => {
    const found = await sheet(made)
    const quote = quoteReturn(
      found.lines.map((l) => ({
        saleItemId: l.saleItemId,
        soldMilli: l.soldMilli,
        netMinor: l.netMinor,
        taxes: l.taxes,
        priorReturnedMilli: l.returnedMilli
      })) as never,
      requests,
      found.pricesIncludeTax
    )
    return { dueMinor: quote.refundDueMinor, owedOnAccount: found.onAccountOwedMinor }
  }
  await step('return: one pack of Parle-G torn, written off, refunded in cash', async () => {
    const made = need(sales['cash1'])
    const requests = [
      {
        saleItemId: need(made.lines[0]).saleItemId,
        quantityMilli: 1000,
        disposition: 'write_off' as const,
        returnReasonCode: reasonCode('damaged')
      }
    ]
    const { dueMinor } = await dueFor(made, requests)
    await call('returns:create', {
      saleId: made.saleId,
      reason: 'Packet torn',
      lines: requests,
      refunds: [{ paymentMethodId: method('cash'), amountMinor: dueMinor }]
    })
  })
  await step(
    'return on Lakshmi’s credit invoice: 2 kg rice back, her balance goes down',
    async () => {
      const made = need(sales['lakshmi'])
      const requests = [
        {
          saleItemId: need(made.lines[0]).saleItemId,
          quantityMilli: 2000,
          disposition: 'restock' as const,
          returnReasonCode: reasonCode('changed')
        }
      ]
      const { dueMinor, owedOnAccount } = await dueFor(made, requests)
      const toAccount = Math.min(dueMinor, owedOnAccount)
      await call('returns:create', {
        saleId: made.saleId,
        reason: null,
        lines: requests,
        refunds: [
          ...(toAccount > 0 ? [{ paymentMethodId: method('credit'), amountMinor: toAccount }] : []),
          ...(dueMinor - toAccount > 0
            ? [{ paymentMethodId: method('cash'), amountMinor: dueMinor - toAccount }]
            : [])
        ]
      })
    }
  )
  await step('exchange: Saraswathi swaps 1 kg of toor dal for a Parle-G pack', async () => {
    const made = need(sales['cash2'])
    const requests = [
      {
        saleItemId: need(made.lines[1]).saleItemId,
        quantityMilli: 1000,
        disposition: 'restock' as const,
        returnReasonCode: reasonCode('wrong')
      }
    ]
    const { dueMinor } = await dueFor(made, requests)
    const swap = await priceLines(null, [['PARLEG-250', 1]])
    const difference = swap.payableMinor - dueMinor
    await call('exchanges:create', {
      checkoutKey: 'seed11-exchange-1',
      saleId: made.saleId,
      reason: 'Wanted biscuits instead',
      returnLines: requests,
      replacementLines: swap.priced.map(({ variantId, quantityMilli, unitPriceMinor }) => ({
        variantId,
        quantityMilli,
        unitPriceMinor
      })),
      settlement:
        difference === 0
          ? []
          : [{ paymentMethodId: method('cash'), amountMinor: Math.abs(difference) }]
    })
  })
  await step(
    'return without an invoice: one Parle-G pack, refunded ₹ at the catalogue price',
    async () => {
      const parle = await item('PARLEG-250')
      await call('returns:create-no-invoice', {
        customerId: null,
        reason: 'Customer lost the bill',
        lines: [
          {
            variantId: parle.variantId,
            quantityMilli: 1000,
            disposition: 'restock',
            creditMinor: parle.sellingPriceMinor,
            returnReasonCode: reasonCode('changed')
          }
        ],
        refunds: [{ paymentMethodId: method('cash'), amountMinor: parle.sellingPriceMinor }]
      })
    }
  )

  return log.join('\n')
}

test('fill the store with Release 1.1 mock data', async () => {
  const dataDir = process.env['STOREPRO_SEED_DIR'] ?? defaultDataDir()
  const app = await electron.launch({
    executablePath: ELECTRON_PATH,
    args: [...EXTRA_ARGS, APP_DIR],
    env: launchEnv(dataDir)
  })
  try {
    const ui = await app.firstWindow()
    const heading = ui.getByRole('heading', { level: 1 })
    await heading.waitFor()
    if ((await heading.textContent()) === 'Set up StorePro') {
      throw new Error(`The store in ${dataDir} is not set up yet. Set it up in the app first.`)
    }
    console.log('\n>>> Sign in to StorePro in the window that opened. Waiting up to 5 minutes...\n')
    await ui.getByRole('heading', { level: 1, name: 'Billing' }).waitFor({ timeout: 5 * 60_000 })

    const products = await invokeIpc<{ total: number }>(ui, 'products:list', { limit: 1 })
    if (products.total === 0) console.log(`\n${await fillCatalogue(ui)}\n`)

    const existing = await invokeIpc<{ items: { name: string }[] }>(ui, 'customers:list', {
      search: 'Meena Stores',
      status: 'all'
    })
    if (existing.items.some((c) => c.name === 'Meena Stores')) {
      console.log(
        '\nMeena Stores already exists, so the 1.1 mock data is already there. Nothing added.\n'
      )
      return
    }
    console.log(`\nRelease 1.1 mock data:\n${await seed11(ui)}\n`)
  } finally {
    await app.close()
  }
})
