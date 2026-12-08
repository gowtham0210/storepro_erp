import { beforeEach, describe, expect, it } from 'vitest'
import type { ExchangeInput, ReturnInputSerial } from '@shared/ipc/contract'
import { insertUser } from '../db/dev/builders'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/**
 * M25-17: exchanging devices. Both halves name their devices, both are saved or neither, a
 * faulty device is never handed back out, and stock always equals the devices in stock.
 */
describe('Exchanging devices (M25-14, M25-17)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let phone: number
  let cash: number
  let key = 0
  const PRICE = 10_000_00

  const onHand = (variantId: number): number | undefined =>
    bed.inventory.findVariantStock(variantId)?.onHandMilli
  const count = (table: string): number =>
    getDb().get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n
  const unitId = (serial: string): number =>
    bed.serialService.find(bed.actor(), serial)[0]!.serialUnitId
  const statusOf = (serial: string): string | undefined =>
    bed.serialService.find(bed.actor(), serial)[0]?.status
  const healthy = (): void => {
    expect(getDb().all('SELECT * FROM v_serial_stock_parity')).toEqual([])
    expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
  }

  const addDevices = (...serials: string[]) =>
    bed.inventoryService.adjust(bed.actor(), {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId: phone, quantityDeltaMilli: serials.length * 1000 }],
      serials: {
        lines: [{ variantId: phone, add: serials.map((serialPrimary) => ({ serialPrimary })) }]
      }
    })
  const sell = (...serials: string[]) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `chk-${++key}`,
      lines: [
        {
          variantId: phone,
          quantityMilli: serials.length * 1000,
          unitPriceMinor: PRICE,
          serialUnitIds: serials.map(unitId)
        }
      ],
      payments: [
        {
          paymentMethodId: cash,
          amountMinor: serials.length * PRICE,
          tenderedMinor: serials.length * PRICE
        }
      ]
    })
  const device = (serial: string, condition: ReturnInputSerial['condition'] = 'sealed') => ({
    serialUnitId: unitId(serial),
    condition
  })
  const swap = (
    saleId: number,
    saleItemId: number,
    back: ReturnInputSerial,
    replacement: string[],
    extra: Partial<ExchangeInput> = {}
  ): ExchangeInput => ({
    checkoutKey: `ex-${++key}`,
    saleId,
    reason: null,
    returnLines: [
      {
        saleItemId,
        quantityMilli: 1000,
        disposition: back.condition === 'faulty' ? 'quarantine' : 'restock',
        serials: [back]
      }
    ],
    replacementLines: [
      {
        variantId: phone,
        quantityMilli: replacement.length * 1000,
        unitPriceMinor: PRICE,
        serialUnitIds: replacement.map(unitId)
      }
    ],
    settlement: [],
    ...extra
  })
  const exchangeRows = (): number => count('exchanges')

  beforeEach(async () => {
    key = 0
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const make = (name: string, sku: string, tracks: boolean): number => {
      const created = bed.productService.create(bed.actor(), {
        name,
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 18%'),
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku, unitCode: 'pcs', sellingPriceMinor: PRICE, mrpMinor: PRICE })]
      })
      if (tracks) {
        bed.serialService.setTracking(bed.actor(), {
          productId: created.productId,
          tracksSerials: true,
          warrantyMonths: 12
        })
      }
      return created.variants[0]!.variantId
    }
    phone = make('Phone X', 'PHONE-X', true)
    addDevices('SN-1', 'SN-2', 'SN-3', 'SN-4')
    cash = bed.paymentService.listMethods().find((m) => m.methodCode === 'cash')!.paymentMethodId
  })

  /** The exchange changed nothing: the old device is still sold and nothing new was saved. */
  const expectNothingSaved = (before: { sales: number; returns: number }): void => {
    expect(count('sales')).toBe(before.sales)
    expect(count('sale_returns')).toBe(before.returns)
    expect(exchangeRows()).toBe(0)
    expect(statusOf('SN-1')).toBe('SOLD')
    healthy()
  }

  it('a faulty device goes aside while the replacement is sold, and stock still equals devices', () => {
    const sale = sell('SN-1')
    bed.exchangeService.create(
      bed.actor(),
      swap(sale.saleId, sale.lines[0]!.saleItemId, device('SN-1', 'faulty'), ['SN-2'])
    )
    expect(statusOf('SN-1')).toBe('FAULTY')
    expect(statusOf('SN-2')).toBe('SOLD')
    // Four devices came in; one is faulty, one is sold on the new bill.
    expect(onHand(phone)).toBe(2000)
    expect(statusOf('SN-3')).toBe('IN_STOCK')
    expect(statusOf('SN-4')).toBe('IN_STOCK')
    healthy()
  })

  it('a device handed back as faulty cannot be the replacement in the same exchange', async () => {
    const sale = sell('SN-1')
    const before = { sales: count('sales'), returns: count('sale_returns') }
    const error = await rejection(() =>
      bed.exchangeService.create(
        bed.actor(),
        swap(sale.saleId, sale.lines[0]!.saleItemId, device('SN-1', 'faulty'), ['SN-1'])
      )
    )
    expect(error.message).toMatch(/SN-1/)
    expectNothingSaved(before)
  })

  it('refuses a replacement device that is not in stock, and the old device stays with the customer', async () => {
    const sale = sell('SN-1')
    sell('SN-3')
    const before = { sales: count('sales'), returns: count('sale_returns') }
    const error = await rejection(() =>
      bed.exchangeService.create(
        bed.actor(),
        swap(sale.saleId, sale.lines[0]!.saleItemId, device('SN-1'), ['SN-3'])
      )
    )
    expect(error.message).toMatch(/SN-3 is not in stock/)
    expectNothingSaved(before)
  })

  it('refuses a replacement with the wrong number of devices, and saves nothing', async () => {
    const sale = sell('SN-1')
    const before = { sales: count('sales'), returns: count('sale_returns') }
    const input = swap(sale.saleId, sale.lines[0]!.saleItemId, device('SN-1'), ['SN-2'])
    input.replacementLines[0]!.quantityMilli = 2000
    const error = await rejection(() => bed.exchangeService.create(bed.actor(), input))
    expect(error.code).toBe('VALIDATION_FAILED')
    expectNothingSaved(before)
  })

  it('refuses to take back a device that came back before, and saves nothing', async () => {
    const sale = sell('SN-1', 'SN-2')
    const line = sale.lines[0]!.saleItemId
    bed.exchangeService.create(bed.actor(), swap(sale.saleId, line, device('SN-1'), ['SN-3']))
    const before = { sales: count('sales'), returns: count('sale_returns') }
    const exchanges = count('exchanges')
    const error = await rejection(() =>
      bed.exchangeService.create(bed.actor(), swap(sale.saleId, line, device('SN-1'), ['SN-4']))
    )
    expect(error.code).toBe('VALIDATION_FAILED')
    expect(count('sales')).toBe(before.sales)
    expect(count('sale_returns')).toBe(before.returns)
    expect(count('exchanges')).toBe(exchanges)
    expect(statusOf('SN-4')).toBe('IN_STOCK')
    healthy()
  })

  it('repeating the same exchange key changes the devices only once', () => {
    const sale = sell('SN-1')
    const input = swap(sale.saleId, sale.lines[0]!.saleItemId, device('SN-1'), ['SN-2'])
    const first = bed.exchangeService.create(bed.actor(), input)
    const again = bed.exchangeService.create(bed.actor(), input)
    expect(again.exchangeId).toBe(first.exchangeId)
    expect(count('sale_returns')).toBe(1)
    expect(
      getDb().all(`SELECT * FROM serial_events WHERE event_type = 'RETURNED_RESTOCK'`)
    ).toHaveLength(1)
    healthy()
  })

  it('writes the exchange and the return, with their devices, to the audit log', () => {
    const sale = sell('SN-1')
    bed.exchangeService.create(
      bed.actor(),
      swap(sale.saleId, sale.lines[0]!.saleItemId, device('SN-1', 'opened'), ['SN-2'])
    )
    const actions = bed.audit().map((e) => e.action)
    expect(actions).toContain('exchange.created')
    const returned = bed.audit().find((e) => e.action === 'return.created')!
    expect(JSON.parse(returned.details as string).devices).toEqual({
      count: 1,
      list: ['SN-1 (opened, Back into stock)']
    })
    const sold = bed
      .audit()
      .filter((e) => e.action === 'sale.created')
      .map((e) => JSON.parse(e.details as string))
    expect(JSON.stringify(sold.at(-1))).toContain('SN-2')
  })

  it('a cashier needs a manager; the approval is recorded and the exchange then goes through', async () => {
    const sale = sell('SN-1')
    const input = swap(sale.saleId, sale.lines[0]!.saleItemId, device('SN-1'), ['SN-2'])
    await bed.signInAs('cashier')
    const denied = await rejection(() => bed.exchangeService.create(bed.actor(), input))
    expect(denied.code).toBe('FORBIDDEN')
    expect(statusOf('SN-1')).toBe('SOLD')
    expect(exchangeRows()).toBe(0)

    const approver = { userId: insertUser(getDb(), 'mgr4', 'manager'), displayName: 'Mgr' }
    bed.exchangeService.create(
      {
        ...bed.actor(),
        permissions: new Set([...bed.actor().permissions, 'return.create' as const]),
        override: { permission: 'return.create' as const, approvedBy: approver }
      },
      input
    )
    expect(statusOf('SN-1')).toBe('IN_STOCK')
    expect(statusOf('SN-2')).toBe('SOLD')
    expect(
      getDb().get<{ approved_by_user_id: number }>(
        `SELECT approved_by_user_id FROM serial_events WHERE event_type = 'RETURNED_RESTOCK'`
      )
    ).toEqual({ approved_by_user_id: approver.userId })
    healthy()
  })
})
