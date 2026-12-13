import { calculateBill, type PricingRules } from '@shared/pricing'
import { quoteReturn } from '@shared/returns'
import type { SteppedClock } from '../lib/clock'
import { fillCatalogue } from './sampleCatalogue'
import type { Invoke } from './invoker'

/**
 * The made-up life of the sample shop: customers with credit, suppliers and bills, two weeks of
 * sales, repayments, returns, an exchange, expenses, and phones sold with a warranty. Everything
 * goes in through the real handlers (see invoker.ts), with the clock stepped back so the dates
 * run from a month ago up to today. Names, phone numbers and amounts are all made up.
 */

const DAY = 86_400_000
const IST = 'Asia/Kolkata'
const paise = (rupees: number): number => Math.round(rupees * 100)

function need<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null) throw new Error(`The sample shop is missing ${what}`)
  return value
}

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

/** The same "random" numbers every time, so every sample shop has the same story. */
function sequence(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return state / 2_147_483_648
  }
}

type Pay = 'cash' | 'upi' | 'card' | 'credit' | { cash: number; credit: 'rest' }

export interface SampleSummary {
  products: string
  steps: string[]
}

export async function fillSampleShop(invoke: Invoke, clock: SteppedClock): Promise<SampleSummary> {
  const steps: string[] = []
  const now = Date.now()
  const dateOf = (daysAgo: number): string =>
    new Date(now - daysAgo * DAY).toLocaleDateString('en-CA', { timeZone: IST })
  /** Move the shop's clock to a day, at an hour of the shop's day (a shop opens around 9). */
  const goTo = (daysAgo: number, hour: number): void => {
    const midnight = new Date(`${dateOf(daysAgo)}T00:00:00+05:30`).getTime()
    clock.travelTo(Math.round(Math.min(now, midnight + hour * 3_600_000)))
  }
  const step = async (name: string, run: () => Promise<unknown>): Promise<void> => {
    try {
      await run()
    } catch (error) {
      // One thing missing must not leave the whole sample shop unusable; the rest still loads.
      steps.push(`failed: ${name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // Everything after the catalogue is a dated event, run oldest first so the shop's history reads
  // in order: a bill is never numbered before the stock it sold was received.
  const events: { day: number; hour: number; name: string; run: () => Promise<void> }[] = []
  const on = (day: number, hour: number, name: string, run: () => Promise<void>): void => {
    events.push({ day, hour, name, run })
  }

  goTo(30, 9)
  const products = await fillCatalogue(invoke)
  await invoke('modules:set-enabled', { code: 'electronics', enabled: true })

  // ---- Look things up ------------------------------------------------------
  const settings = await invoke('pricing:get-settings')
  const rules: PricingRules = {
    pricesIncludeTax: settings.pricesIncludeTax,
    regime: settings.regime,
    roundingMinor: settings.roundingMinor
  }
  const taxClasses = await invoke('tax:list-classes')
  const methods = await invoke('payments:list-methods')
  const method = (kind: string): number =>
    need(
      methods.find((m) => m.kind === kind),
      `a ${kind} payment method`
    ).paymentMethodId
  const credit = method('credit')
  const items = new Map<
    string,
    { variantId: number; productId: number; sellingPriceMinor: number; taxClassId: number }
  >()
  const item = async (sku: string) => {
    const cached = items.get(sku)
    if (cached) return cached
    const found = need(await invoke('products:find-by-barcode', { barcode: sku }), `item ${sku}`)
    items.set(sku, found)
    return found
  }

  // ---- Customers -----------------------------------------------------------
  const ids: Record<string, number> = {}
  on(30, 9.1, 'customers with credit limits', async () => {
    const make = async (
      key: string,
      name: string,
      phone: string,
      limit: number | null,
      gstin: string | null = null
    ): Promise<void> => {
      const made = await invoke('customers:create', {
        name,
        phone,
        email: null,
        address: null,
        taxRegistrationNumber: gstin
      })
      ids[key] = made.customerId
      if (limit !== null) {
        await invoke('customers:set-credit', {
          customerId: made.customerId,
          allowCredit: true,
          creditLimitMinor: paise(limit)
        })
      }
    }
    await make('meena', 'Meena Stores', '+919840011111', 50_000)
    await make('ravi', 'Ravi Traders', '+919840022222', 25_000)
    await make('lakshmi', 'Lakshmi Tiffin Centre', '+919840033333', 10_000)
    await make('kumar', 'Kumar Hotel', '+919840044444', 20_000)
    await make('anand', 'Anand Sweets', '+919840055555', 3_000)
    await make('saraswathi', 'Saraswathi', '+919840066666', null)
    await make('arun', 'Arun Kumar', '+919840077777', null)
    // A business in Karnataka: its bill carries IGST, since the shop is in Tamil Nadu.
    await make('bengaluru', 'Bengaluru Provisions', '+919880088888', null, '29AABCU9603R1ZJ')
  })
  // What they already owed when the shop started using StorePro, so Owed to us has ages to show.
  for (const [key, rupees, day] of [
    ['kumar', 18_000, 29],
    ['meena', 8_000, 28],
    ['ravi', 12_000, 20]
  ] as const) {
    on(day, 10, `opening balance of ${key}`, async () => {
      await invoke('customers:set-opening-balance', {
        customerId: need(ids[key], key),
        amountMinor: paise(rupees),
        asOfDate: dateOf(day)
      })
    })
  }

  // ---- Price lists and an offer ---------------------------------------------
  on(30, 9.5, 'a Wholesale price list', async () => {
    const skus = [
      'RICE-PONNI',
      'DAL-TOOR',
      'GOLDWINNER-1L',
      'PARLEG-250',
      'ATTA-5KG',
      'COLGATE-200'
    ]
    const list = await invoke('price-lists:create', { name: 'Wholesale' })
    for (const sku of skus) {
      const it = await item(sku)
      await invoke('price-lists:add-item', {
        priceListId: list.priceListId,
        variantId: it.variantId,
        priceMinor: Math.round(it.sellingPriceMinor * 0.92),
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null,
        acknowledgeLowPrice: true
      })
    }
    for (const key of ['meena', 'ravi']) {
      await invoke('price-lists:assign', {
        customerId: need(ids[key], key),
        priceListId: list.priceListId
      })
    }
  })
  on(2, 9, 'an oil offer', async () => {
    const oil = await item('GOLDWINNER-1L')
    await invoke('offers:create', {
      name: 'Oil festival offer',
      kind: 'percent',
      value: 500,
      productId: oil.productId,
      categoryId: null,
      validFrom: dateOf(2),
      validTo: dateOf(-12),
      canCombine: false,
      acknowledgeLowPrice: true
    })
  })

  // ---- Suppliers and bills ---------------------------------------------------
  const suppliers: Record<string, number> = {}
  on(30, 9.6, 'suppliers', async () => {
    for (const [key, name, phone, terms] of [
      ['anand', 'Anand Wholesale', '+919841100001', 30],
      ['murugan', 'Sri Murugan Traders', '+919841100002', 15],
      ['aavin', 'Aavin Dairy Agency', '+919841100003', 7]
    ] as const) {
      const made = await invoke('suppliers:create', {
        name,
        contactPerson: null,
        phone,
        email: null,
        address: null,
        taxRegistrationNumber: null,
        paymentTermsDays: terms
      })
      suppliers[key] = made.supplierId
    }
  })
  on(29, 10, 'opening balance owed to Anand Wholesale', async () => {
    await invoke('suppliers:set-opening-balance', {
      supplierId: need(suppliers['anand'], 'Anand Wholesale'),
      amountMinor: paise(40_000),
      asOfDate: dateOf(29)
    })
  })
  const receive = (
    day: number,
    supplier: string,
    invoice: string,
    lines: [string, number, number][]
  ): void =>
    on(day, 11, `goods received on bill ${invoice}`, async () => {
      const built = []
      for (const [sku, qty, cost] of lines) {
        built.push({
          variantId: (await item(sku)).variantId,
          quantityMilli: Math.round(qty * 1000),
          unitCostMinor: paise(cost)
        })
      }
      await invoke('purchases:save-receipt', {
        supplierId: need(suppliers[supplier], supplier),
        purchaseOrderId: null,
        supplierInvoiceNumber: invoice,
        supplierInvoiceDate: dateOf(day),
        lines: built,
        post: true
      })
    })
  receive(27, 'anand', 'AW-2041', [
    ['RICE-PONNI', 200, 52],
    ['DAL-TOOR', 80, 118],
    ['ATTA-5KG', 20, 215]
  ])
  receive(20, 'murugan', 'SMT-880', [
    ['GOLDWINNER-1L', 60, 128],
    ['COLGATE-200', 24, 82]
  ])
  receive(12, 'aavin', 'AAV-5531', [
    ['AAVINMILK-500', 120, 24],
    ['AAVINGHEE-500', 10, 285]
  ])
  receive(5, 'murugan', 'SMT-912', [['PARLEG-250', 100, 18]])
  on(6, 16, 'a payment to Anand Wholesale', async () => {
    await invoke('suppliers:record-payment', {
      requestKey: 'sample-pay-1',
      supplierId: need(suppliers['anand'], 'Anand Wholesale'),
      amountMinor: paise(15_000),
      method: 'upi',
      paidOn: dateOf(6),
      reference: 'UPI-8842',
      note: 'Part of old balance',
      allocations: []
    })
  })

  // ---- Phones with serial numbers -------------------------------------------
  const phoneVariants: Record<string, number> = {}
  const imeiOf: Record<string, string[]> = {
    'PH-REDMI13C': imeis('35693803564380', 3),
    'PH-GALAXYM14': imeis('35209900176148', 2),
    'PH-NARZO60X': imeis('86123456789012', 2)
  }
  on(22, 12, 'phones with IMEI numbers and a 12-month warranty', async () => {
    const gst18 = need(
      taxClasses.find((c) => c.name === 'GST 18%'),
      'the GST 18% tax class'
    ).taxClassId
    const phones: [string, string, number][] = [
      ['Redmi 13C 128 GB', 'PH-REDMI13C', 10_999],
      ['Samsung Galaxy M14', 'PH-GALAXYM14', 13_499],
      ['Realme Narzo 60x', 'PH-NARZO60X', 12_999]
    ]
    for (const [name, sku, price] of phones) {
      const product = await invoke('products:create', {
        name,
        categoryId: null,
        taxClassId: gst18,
        hsnCode: '8517',
        tracksInventory: true,
        variants: [
          {
            variantName: null,
            sku,
            unitCode: 'pcs',
            sellingPriceMinor: paise(price),
            mrpMinor: null,
            costPriceMinor: paise(price * 0.88),
            reorderLevelMilli: null,
            barcodes: []
          }
        ]
      })
      const variantId = need(product.variants[0], 'a phone variant').variantId
      phoneVariants[sku] = variantId
      await invoke('serials:set-tracking', {
        productId: product.productId,
        tracksSerials: true,
        warrantyMonths: 12
      })
      const serials = need(imeiOf[sku], 'IMEI numbers')
      await invoke('inventory:adjust', {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId, quantityDeltaMilli: serials.length * 1000 }],
        serials: { lines: [{ variantId, add: serials.map((s) => ({ serialPrimary: s })) }] }
      })
    }
  })

  // ---- Selling -----------------------------------------------------------------
  let key = 0
  interface Made {
    saleId: number
    invoiceNumber: string
    lines: { saleItemId: number }[]
  }
  const priceLines = async (customerId: number | null, lines: [string, number][]) => {
    const resolved = await invoke('prices:resolve', {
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
            { paymentMethodId: credit, amountMinor: payableMinor - paise(pay.cash) }
          ]
        : pay === 'credit'
          ? [{ paymentMethodId: credit, amountMinor: payableMinor }]
          : [
              {
                paymentMethodId: method(pay),
                amountMinor: payableMinor,
                ...(pay === 'cash' ? { tenderedMinor: payableMinor } : {})
              }
            ]
    return invoke('sales:checkout', {
      checkoutKey: `sample-sale-${++key}`,
      ...(customerId ? { customerId } : {}),
      lines: priced.map(({ variantId, quantityMilli, unitPriceMinor }) => ({
        variantId,
        quantityMilli,
        unitPriceMinor
      })),
      payments
    }) as Promise<Made>
  }
  const sales: Record<string, Made> = {}

  // Walk-in sales: a few every day for two weeks, a busier weekend, from a fixed set of baskets.
  const baskets: [string, number][][] = [
    [
      ['RICE-PONNI', 5],
      ['DAL-TOOR', 1],
      ['SUGAR', 1]
    ],
    [
      ['PARLEG-250', 3],
      ['AAVINMILK-500', 2]
    ],
    [
      ['ATTA-5KG', 1],
      ['TATASALT-1KG', 1],
      ['GOLDWINNER-1L', 1]
    ],
    [
      ['RICE-IDLI', 3],
      ['SUGAR', 2],
      ['CHEKKU-GN', 1]
    ],
    [
      ['COLGATE-200', 1],
      ['MEDIMIX-125', 2]
    ],
    [
      ['AAVINMILK-500', 4],
      ['AAVINCURD-500', 2],
      ['PARLEG-250', 2]
    ],
    [
      ['BASMATI-1KG', 2],
      ['AAVINGHEE-200', 1]
    ],
    [
      ['RICE-PONNI', 10],
      ['DAL-TOOR', 2]
    ],
    [
      ['SURF-1KG', 1],
      ['VIM-200', 2],
      ['RIN-250', 2]
    ],
    [
      ['GOODDAY-75', 4],
      ['MARIE-250', 2],
      ['AAVINMILK-500', 2]
    ]
  ]
  const random = sequence(2026)
  let walkInsSkipped = 0
  let firstSkip = ''
  for (let day = 14; day >= 0; day--) {
    const weekend = [0, 6].includes(new Date(`${dateOf(day)}T12:00:00Z`).getUTCDay())
    const count = (weekend ? 6 : 3) + Math.floor(random() * 3)
    for (let n = 0; n < count; n++) {
      const hour = 9 + Math.floor((n * 11) / count) + random() * 0.8
      const basket = need(baskets[Math.floor(random() * baskets.length)], 'a basket')
      const roll = random()
      const pay: Pay = roll < 0.55 ? 'cash' : 'upi'
      on(day, hour, 'a walk-in sale', async () => {
        try {
          await sell(null, basket, pay)
        } catch (error) {
          // A basket that no longer fits the stock is skipped; the day still has other sales.
          walkInsSkipped++
          firstSkip ||= error instanceof Error ? error.message : String(error)
        }
      })
    }
  }

  const named = (
    name: string,
    daysAgo: number,
    hour: number,
    customer: string | null,
    lines: [string, number][],
    pay: Pay
  ): void =>
    on(daysAgo, hour, name, async () => {
      sales[name] = await sell(customer ? (ids[customer] ?? null) : null, lines, pay)
    })
  named(
    'meena',
    12,
    12,
    'meena',
    [
      ['RICE-PONNI', 30],
      ['DAL-TOOR', 10],
      ['GOLDWINNER-1L', 6]
    ],
    'credit'
  )
  named(
    'ravi',
    10,
    15,
    'ravi',
    [
      ['ATTA-5KG', 8],
      ['BASMATI-5KG', 3]
    ],
    { cash: 1_000, credit: 'rest' }
  )
  named(
    'lakshmi',
    8,
    10,
    'lakshmi',
    [
      ['RICE-PONNI', 10],
      ['AAVINGHEE-500', 2]
    ],
    'credit'
  )
  named(
    'kumar',
    7,
    14,
    'kumar',
    [
      ['GOLDWINNER-1L', 12],
      ['DAL-TOOR', 6]
    ],
    'credit'
  )
  named('anand', 4, 17, 'anand', [['PARLEG-250', 10]], 'credit')
  named(
    'bengaluru',
    5,
    11,
    'bengaluru',
    [
      ['GOLDWINNER-1L', 6],
      ['RICE-PONNI', 10]
    ],
    'upi'
  )
  named(
    'saraswathi',
    3,
    11,
    'saraswathi',
    [
      ['RICE-PONNI', 5],
      ['DAL-TOOR', 2]
    ],
    'cash'
  )
  named(
    'torn',
    9,
    13,
    null,
    [
      ['PARLEG-250', 4],
      ['TATASALT-1KG', 2]
    ],
    'cash'
  )

  // Phones: three sold with the IMEI on the bill.
  const sellPhone = (
    name: string,
    daysAgo: number,
    sku: string,
    index: number,
    customer: string,
    pay: Pay
  ): void =>
    on(daysAgo, 13, name, async () => {
      const imei = need(imeiOf[sku]?.[index], 'an IMEI')
      const [device] = await invoke('serials:find-for-sale', { text: imei })
      const variantId = need(phoneVariants[sku], 'a phone')
      const price = need(
        (await invoke('products:find-by-barcode', { barcode: sku }))?.sellingPriceMinor,
        'a phone price'
      )
      sales[name] = (await invoke('sales:checkout', {
        checkoutKey: `sample-phone-${++key}`,
        customerId: need(ids[customer], customer),
        lines: [
          {
            variantId,
            quantityMilli: 1000,
            unitPriceMinor: price,
            serialUnitIds: [need(device, 'the device').serialUnitId]
          }
        ],
        payments: [
          pay === 'upi'
            ? { paymentMethodId: method('upi'), amountMinor: price }
            : { paymentMethodId: method('cash'), amountMinor: price, tenderedMinor: price }
        ]
      })) as Made
    })
  sellPhone('phone1', 11, 'PH-REDMI13C', 0, 'arun', 'upi')
  sellPhone('phone2', 6, 'PH-GALAXYM14', 0, 'saraswathi', 'cash')
  sellPhone('phone3', 2, 'PH-NARZO60X', 0, 'ravi', 'upi')

  on(1, 12, 'a warranty claim on the first phone, sent to the service centre', async () => {
    const imei = need(imeiOf['PH-REDMI13C']?.[0], 'an IMEI')
    const lookup = await invoke('serials:lookup', { query: imei })
    const unit = need(lookup.devices[0] ?? null, 'the sold phone')
    const claim = await invoke('warranty:open', {
      serialUnitId: unit.serialUnitId,
      problem: 'Screen flickers and the phone restarts',
      requestKey: 'sample-claim-1'
    })
    await invoke('warranty:send', {
      claimId: claim.claimId,
      serviceCentre: 'Chennai service centre'
    })
  })

  // ---- Repayments --------------------------------------------------------------
  const repay = (
    name: string,
    daysAgo: number,
    customer: string,
    rupees: number,
    how: 'cash' | 'upi',
    allocateTo?: () => number | undefined
  ): void =>
    on(daysAgo, 16, name, async () => {
      const allocation = allocateTo?.()
      await invoke('customers:record-repayment', {
        requestKey: `sample-repay-${customer}`,
        customerId: need(ids[customer], customer),
        amountMinor: paise(rupees),
        paymentMethodId: method(how),
        receivedOn: dateOf(daysAgo),
        reference: how === 'upi' ? `UPI-${customer}` : null,
        note: null,
        ...(allocation ? { allocations: [{ saleId: allocation, amountMinor: paise(rupees) }] } : {})
      })
    })
  repay('repayment from Meena', 9, 'meena', 5_000, 'cash')
  repay('repayment from Ravi', 5, 'ravi', 3_000, 'upi')
  repay('repayment from Kumar', 3, 'kumar', 2_000, 'cash', () => sales['kumar']?.saleId)

  // ---- Returns and an exchange ----------------------------------------------------
  const reasons = await invoke('returns:list-reasons')
  const reasonCode = (word: string): string =>
    need(
      reasons.find((r) => r.active && r.name.toLowerCase().startsWith(word)) ??
        reasons.find((r) => r.active),
      'a return reason'
    ).returnReasonCode
  const dueFor = async (
    made: Made,
    requests: {
      saleItemId: number
      quantityMilli: number
      disposition: 'restock' | 'quarantine' | 'write_off'
      returnReasonCode: string
    }[]
  ) => {
    const found = need(
      await invoke('returns:find-sale', { invoiceNumber: made.invoiceNumber }),
      'the invoice'
    )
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
  on(8, 12, 'a torn packet returned and refunded in cash', async () => {
    const made = need(sales['torn'], 'the cash sale')
    const requests = [
      {
        saleItemId: need(made.lines[0], 'a line').saleItemId,
        quantityMilli: 1000,
        disposition: 'write_off' as const,
        returnReasonCode: reasonCode('damaged')
      }
    ]
    const { dueMinor } = await dueFor(made, requests)
    await invoke('returns:create', {
      saleId: made.saleId,
      reason: 'Packet torn',
      lines: requests,
      refunds: [{ paymentMethodId: method('cash'), amountMinor: dueMinor }]
    })
  })
  on(6, 11, 'rice returned on a credit invoice, the balance goes down', async () => {
    const made = need(sales['lakshmi'], 'the credit sale')
    const requests = [
      {
        saleItemId: need(made.lines[0], 'a line').saleItemId,
        quantityMilli: 2000,
        disposition: 'restock' as const,
        returnReasonCode: reasonCode('changed')
      }
    ]
    const { dueMinor, owedOnAccount } = await dueFor(made, requests)
    const toAccount = Math.min(dueMinor, owedOnAccount)
    await invoke('returns:create', {
      saleId: made.saleId,
      reason: null,
      lines: requests,
      refunds: [
        ...(toAccount > 0 ? [{ paymentMethodId: credit, amountMinor: toAccount }] : []),
        ...(dueMinor - toAccount > 0
          ? [{ paymentMethodId: method('cash'), amountMinor: dueMinor - toAccount }]
          : [])
      ]
    })
  })
  on(2, 15, 'an exchange: dal swapped for a packet of biscuits', async () => {
    const made = need(sales['saraswathi'], 'the cash sale')
    const requests = [
      {
        saleItemId: need(made.lines[1], 'a line').saleItemId,
        quantityMilli: 1000,
        disposition: 'restock' as const,
        returnReasonCode: reasonCode('wrong')
      }
    ]
    const { dueMinor } = await dueFor(made, requests)
    const swap = await priceLines(null, [['PARLEG-250', 1]])
    const difference = swap.payableMinor - dueMinor
    await invoke('exchanges:create', {
      checkoutKey: 'sample-exchange-1',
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

  // ---- Expenses ------------------------------------------------------------------
  const spend = (day: number, category: string, rupees: number, note: string): void =>
    on(day, 18, `expense: ${note}`, async () => {
      const categories = await invoke('expenses:list-categories')
      const found = categories.find((c) => c.name.toLowerCase().includes(category.toLowerCase()))
      const expenseCategoryId = found
        ? found.expenseCategoryId
        : (await invoke('expenses:create-category', { name: category })).expenseCategoryId
      await invoke('expenses:create', {
        expenseCategoryId,
        expenseDate: dateOf(day),
        amountMinor: paise(rupees),
        paymentMethodId: method('cash'),
        description: note
      })
    })
  spend(13, 'Rent', 18_000, 'Shop rent')
  spend(9, 'Electricity', 2_450, 'Electricity bill')
  spend(4, 'Tea', 380, 'Tea and snacks for the staff')
  spend(1, 'Transport', 650, 'Auto for the Aavin delivery')

  // ---- Run the history, oldest first -----------------------------------------------
  events.sort((a, b) => b.day - a.day || a.hour - b.hour)
  for (const event of events) {
    goTo(event.day, event.hour)
    await step(event.name, event.run)
  }
  if (walkInsSkipped > 0) steps.push(`note: ${walkInsSkipped} walk-in sales skipped (${firstSkip})`)

  clock.reset()
  return { products, steps }
}
