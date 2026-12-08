import { beforeEach, describe, expect, it } from 'vitest'
import type { ReturnInput, ReturnInputLine, ReturnInputSerial } from '@shared/ipc/contract'
import { insertUser } from '../db/dev/builders'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/**
 * M25-13: a device comes back by its serial number, with its condition. Stock follows what
 * happens to it, and stock always equals the devices in stock (docs/returns.md §16).
 */
describe('Returning devices (M25-13)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let phone: number
  let cable: number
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
  /** One return line per disposition, the way the screen sends them. */
  const giveBack = (
    saleId: number,
    saleItemId: number,
    parts: { disposition: ReturnInputLine['disposition']; serials: ReturnInputSerial[] }[],
    extra: Partial<ReturnInput> = {}
  ) => {
    const units = parts.reduce((n, p) => n + p.serials.length, 0)
    return bed.returnService.create(bed.actor(), {
      saleId,
      reason: null,
      lines: parts.map((p) => ({
        saleItemId,
        quantityMilli: p.serials.length * 1000,
        disposition: p.disposition,
        serials: p.serials
      })),
      refunds: [{ paymentMethodId: cash, amountMinor: units * PRICE }],
      ...extra
    })
  }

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
    cable = make('USB Cable', 'CABLE', false)
    addDevices('SN-1', 'SN-2', 'SN-3', 'SN-4')
    cash = bed.paymentService.listMethods().find((m) => m.methodCode === 'cash')!.paymentMethodId
  })

  describe('what happens to a returned device', () => {
    it('a sealed device goes back into stock, with the return linked to its history', () => {
      const sale = sell('SN-1', 'SN-2')
      const made = giveBack(sale.saleId, sale.lines[0]!.saleItemId, [
        { disposition: 'restock', serials: [device('SN-1')] }
      ])
      expect(statusOf('SN-1')).toBe('IN_STOCK')
      expect(statusOf('SN-2')).toBe('SOLD')
      expect(onHand(phone)).toBe(3000)
      const history = bed.serialService.history(bed.actor(), unitId('SN-1'))
      expect(history.map((h) => h.eventType)).toEqual(['ADJUSTED_IN', 'SOLD', 'RETURNED_RESTOCK'])
      expect(history[2]).toMatchObject({
        returnCondition: 'sealed',
        document: { type: 'sale_return', number: made.returnNumber }
      })
      healthy()
    })

    it('an opened device can go back into stock too', () => {
      const sale = sell('SN-1')
      giveBack(sale.saleId, sale.lines[0]!.saleItemId, [
        { disposition: 'restock', serials: [device('SN-1', 'opened')] }
      ])
      expect(statusOf('SN-1')).toBe('IN_STOCK')
      expect(onHand(phone)).toBe(4000)
      healthy()
    })

    it('a faulty device is set aside: not in stock, not sellable, stock unchanged', async () => {
      const sale = sell('SN-1')
      giveBack(sale.saleId, sale.lines[0]!.saleItemId, [
        { disposition: 'quarantine', serials: [device('SN-1', 'faulty')] }
      ])
      expect(statusOf('SN-1')).toBe('FAULTY')
      expect(onHand(phone)).toBe(3000)
      const found = bed.serialService.findForSale(bed.actor(), 'SN-1')
      expect(found[0]).toMatchObject({ sellable: false })
      healthy()
    })

    it('a device can be written off', () => {
      const sale = sell('SN-1')
      giveBack(sale.saleId, sale.lines[0]!.saleItemId, [
        { disposition: 'write_off', serials: [device('SN-1', 'faulty')] }
      ])
      expect(statusOf('SN-1')).toBe('WRITTEN_OFF')
      expect(onHand(phone)).toBe(3000)
      healthy()
    })

    it('one return can send devices to different places', () => {
      const sale = sell('SN-1', 'SN-2', 'SN-3')
      giveBack(sale.saleId, sale.lines[0]!.saleItemId, [
        { disposition: 'restock', serials: [device('SN-1')] },
        { disposition: 'quarantine', serials: [device('SN-2', 'faulty'), device('SN-3', 'opened')] }
      ])
      expect([statusOf('SN-1'), statusOf('SN-2'), statusOf('SN-3')]).toEqual([
        'IN_STOCK',
        'FAULTY',
        'FAULTY'
      ])
      expect(onHand(phone)).toBe(2000)
      healthy()
    })

    it('records the return in the audit entry with each device and its condition', () => {
      const sale = sell('SN-1')
      giveBack(sale.saleId, sale.lines[0]!.saleItemId, [
        { disposition: 'quarantine', serials: [device('SN-1', 'faulty')] }
      ])
      const entry = bed.audit().find((e) => e.action === 'return.created')!
      expect(JSON.parse(entry.details as string).devices).toEqual({
        count: 1,
        list: ['SN-1 (faulty, Set aside (quarantine))']
      })
    })
  })

  describe('what is refused', () => {
    const refusedWith = async (run: () => unknown, pattern: RegExp) => {
      const before = {
        returns: count('sale_returns'),
        events: count('serial_events'),
        stock: onHand(phone)
      }
      const error = await rejection(run)
      expect(error.code).toBe('VALIDATION_FAILED')
      expect(error.message).toMatch(pattern)
      expect({
        returns: count('sale_returns'),
        events: count('serial_events'),
        stock: onHand(phone)
      }).toEqual(before)
      healthy()
    }

    it('a faulty device cannot be put back into stock', async () => {
      const sale = sell('SN-1')
      await refusedWith(
        () =>
          giveBack(sale.saleId, sale.lines[0]!.saleItemId, [
            { disposition: 'restock', serials: [device('SN-1', 'faulty')] }
          ]),
        /faulty, so it cannot go back into stock/
      )
    })

    it('needs one device for each unit', async () => {
      const sale = sell('SN-1', 'SN-2')
      const line = sale.lines[0]!.saleItemId
      await refusedWith(
        () =>
          bed.returnService.create(bed.actor(), {
            saleId: sale.saleId,
            reason: null,
            lines: [{ saleItemId: line, quantityMilli: 2000, disposition: 'restock' }],
            refunds: [{ paymentMethodId: cash, amountMinor: 2 * PRICE }]
          }),
        /Choose the 2 devices coming back: 0 chosen/
      )
      await refusedWith(
        () =>
          bed.returnService.create(bed.actor(), {
            saleId: sale.saleId,
            reason: null,
            lines: [
              {
                saleItemId: line,
                quantityMilli: 2000,
                disposition: 'restock',
                serials: [device('SN-1')]
              }
            ],
            refunds: [{ paymentMethodId: cash, amountMinor: 2 * PRICE }]
          }),
        /1 chosen/
      )
    })

    it('a device sold on another invoice, or not sold at all, cannot come back', async () => {
      const first = sell('SN-1')
      const second = sell('SN-2')
      await refusedWith(
        () =>
          giveBack(first.saleId, first.lines[0]!.saleItemId, [
            { disposition: 'restock', serials: [device('SN-2')] }
          ]),
        /not sold on this line/
      )
      await refusedWith(
        () =>
          giveBack(second.saleId, second.lines[0]!.saleItemId, [
            { disposition: 'restock', serials: [device('SN-4')] }
          ]),
        /not sold on this line/
      )
    })

    it('a device cannot come back twice, or twice in one return', async () => {
      const sale = sell('SN-1', 'SN-2')
      const line = sale.lines[0]!.saleItemId
      await refusedWith(
        () =>
          giveBack(sale.saleId, line, [
            { disposition: 'restock', serials: [device('SN-1'), device('SN-1')] }
          ]),
        /is chosen twice/
      )
      giveBack(sale.saleId, line, [{ disposition: 'restock', serials: [device('SN-1')] }])
      await refusedWith(
        () => giveBack(sale.saleId, line, [{ disposition: 'restock', serials: [device('SN-1')] }]),
        /has already been returned/
      )
    })

    it('a device sold again cannot be returned on the old invoice', async () => {
      const first = sell('SN-1')
      giveBack(first.saleId, first.lines[0]!.saleItemId, [
        { disposition: 'restock', serials: [device('SN-1')] }
      ])
      const second = sell('SN-1')
      expect(statusOf('SN-1')).toBe('SOLD')
      await refusedWith(
        () =>
          giveBack(first.saleId, first.lines[0]!.saleItemId, [
            { disposition: 'restock', serials: [device('SN-1')] }
          ]),
        /has already been returned|sold again/
      )
      // It can come back on the invoice it is on now.
      giveBack(second.saleId, second.lines[0]!.saleItemId, [
        { disposition: 'restock', serials: [device('SN-1')] }
      ])
      healthy()
    })

    it('serial numbers on an item that has none', async () => {
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: cable, quantityDeltaMilli: 5000 }]
      })
      const sale = bed.salesService.checkout(bed.actor(), {
        checkoutKey: 'cable',
        lines: [{ variantId: cable, quantityMilli: 1000, unitPriceMinor: PRICE }],
        payments: [{ paymentMethodId: cash, amountMinor: PRICE, tenderedMinor: PRICE }]
      })
      await refusedWith(
        () =>
          bed.returnService.create(bed.actor(), {
            saleId: sale.saleId,
            reason: null,
            lines: [
              {
                saleItemId: sale.lines[0]!.saleItemId,
                quantityMilli: 1000,
                disposition: 'restock',
                serials: [{ serialUnitId: unitId('SN-1'), condition: 'sealed' }]
              }
            ],
            refunds: [{ paymentMethodId: cash, amountMinor: PRICE }]
          }),
        /does not have serial numbers/
      )
    })

    it('a sale with a returned device cannot be voided', async () => {
      const sale = sell('SN-1', 'SN-2')
      giveBack(sale.saleId, sale.lines[0]!.saleItemId, [
        { disposition: 'restock', serials: [device('SN-1')] }
      ])
      const error = await rejection(() =>
        bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Test' })
      )
      expect(error.code).toBeTruthy()
      expect(statusOf('SN-2')).toBe('SOLD')
      healthy()
    })

    it('saves nothing when the audit entry cannot be written', () => {
      const sale = sell('SN-1')
      const line = sale.lines[0]!.saleItemId
      getDb().run(
        `CREATE TRIGGER fail_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit down'); END`
      )
      expect(() =>
        giveBack(sale.saleId, line, [{ disposition: 'restock', serials: [device('SN-1')] }])
      ).toThrow('audit down')
      expect(count('sale_returns')).toBe(0)
      expect(statusOf('SN-1')).toBe('SOLD')
      expect(onHand(phone)).toBe(3000)
      expect(getDb().all('SELECT * FROM v_serial_stock_parity')).toEqual([])
    })
  })

  describe('the return screen data and warranty', () => {
    it('lists the devices of each line, and says which cannot come back', () => {
      const sale = sell('SN-1', 'SN-2')
      giveBack(sale.saleId, sale.lines[0]!.saleItemId, [
        { disposition: 'restock', serials: [device('SN-1')] }
      ])
      const found = bed.returnService.findSale(bed.actor(), { invoiceNumber: sale.invoiceNumber })!
      const serials = found.lines[0]!.serials!
      expect(serials.map((s) => [s.serialPrimary, s.returnable, s.problem])).toEqual([
        ['SN-1', false, 'Already returned'],
        ['SN-2', true, null]
      ])
    })

    it('has no serial list for a plain product, or with the module off', () => {
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: cable, quantityDeltaMilli: 5000 }]
      })
      const plain = bed.salesService.checkout(bed.actor(), {
        checkoutKey: 'cable',
        lines: [{ variantId: cable, quantityMilli: 1000, unitPriceMinor: PRICE }],
        payments: [{ paymentMethodId: cash, amountMinor: PRICE, tenderedMinor: PRICE }]
      })
      expect(
        bed.returnService.findSale(bed.actor(), { invoiceNumber: plain.invoiceNumber })!.lines[0]
      ).not.toHaveProperty('serials')
      const sale = sell('SN-1')
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      expect(
        bed.returnService.findSale(bed.actor(), { invoiceNumber: sale.invoiceNumber })!.lines[0]
      ).not.toHaveProperty('serials')
    })

    it('a returned device has no active warranty', () => {
      const sale = sell('SN-1')
      giveBack(sale.saleId, sale.lines[0]!.saleItemId, [
        { disposition: 'restock', serials: [device('SN-1')] }
      ])
      const found = bed.serialService.lookup(bed.actor(), 'SN-1').devices[0]!
      expect(found.warranty).toMatchObject({ state: 'ended' })
      expect(found.warranty?.note).toContain('was returned')
    })
  })

  describe('who may do it', () => {
    it('a cashier needs a manager, who is recorded on the device history', async () => {
      const sale = sell('SN-1')
      const line = sale.lines[0]!.saleItemId
      await bed.signInAs('cashier')
      const denied = await rejection(() =>
        giveBack(sale.saleId, line, [{ disposition: 'restock', serials: [device('SN-1')] }])
      )
      expect(denied.code).toBe('FORBIDDEN')
      expect(statusOf('SN-1')).toBe('SOLD')

      const approver = { userId: insertUser(getDb(), 'mgr3', 'manager'), displayName: 'Mgr' }
      bed.returnService.create(
        {
          ...bed.actor(),
          permissions: new Set([...bed.actor().permissions, 'return.create' as const]),
          override: { permission: 'return.create' as const, approvedBy: approver }
        },
        {
          saleId: sale.saleId,
          reason: null,
          lines: [
            {
              saleItemId: line,
              quantityMilli: 1000,
              disposition: 'restock',
              serials: [device('SN-1', 'opened')]
            }
          ],
          refunds: [{ paymentMethodId: cash, amountMinor: PRICE }]
        }
      )
      expect(
        getDb().get<{ approved_by_user_id: number }>(
          `SELECT approved_by_user_id FROM serial_events WHERE event_type = 'RETURNED_RESTOCK'`
        )
      ).toEqual({ approved_by_user_id: approver.userId })
    })
  })

  describe('exchange', () => {
    it('takes one device back and sells another in one step, keeping stock equal to devices', () => {
      const sale = sell('SN-1')
      const done = bed.exchangeService.create(bed.actor(), {
        checkoutKey: 'ex-1',
        saleId: sale.saleId,
        reason: null,
        returnLines: [
          {
            saleItemId: sale.lines[0]!.saleItemId,
            quantityMilli: 1000,
            disposition: 'restock',
            serials: [device('SN-1')]
          }
        ],
        replacementLines: [
          {
            variantId: phone,
            quantityMilli: 1000,
            unitPriceMinor: PRICE,
            serialUnitIds: [unitId('SN-2')]
          }
        ],
        settlement: []
      })
      expect(done).toBeTruthy()
      expect(statusOf('SN-1')).toBe('IN_STOCK')
      expect(statusOf('SN-2')).toBe('SOLD')
      expect(onHand(phone)).toBe(3000)
      healthy()
    })

    it('can hand the same device straight back out, since goods come back first', () => {
      const sale = sell('SN-1')
      bed.exchangeService.create(bed.actor(), {
        checkoutKey: 'ex-2',
        saleId: sale.saleId,
        reason: null,
        returnLines: [
          {
            saleItemId: sale.lines[0]!.saleItemId,
            quantityMilli: 1000,
            disposition: 'restock',
            serials: [device('SN-1')]
          }
        ],
        replacementLines: [
          {
            variantId: phone,
            quantityMilli: 1000,
            unitPriceMinor: PRICE,
            serialUnitIds: [unitId('SN-1')]
          }
        ],
        settlement: []
      })
      expect(statusOf('SN-1')).toBe('SOLD')
      expect(onHand(phone)).toBe(3000)
      healthy()
    })

    describe('a replacement device with no serial number', () => {
      const exchangeForPlaceholder = (serialReason?: string) => {
        bed.inventoryService.adjust(bed.actor(), {
          reasonCode: 'opening_stock',
          notes: null,
          items: [{ variantId: phone, quantityDeltaMilli: 1000 }],
          serials: {
            lines: [{ variantId: phone, add: [{ serialPrimary: null }] }],
            placeholderReason: 'No list from the supplier'
          }
        })
        const pending = getDb().get<{ s: string }>(
          `SELECT serial_primary AS s FROM v_serial_current WHERE serial_primary LIKE 'PENDING-SERIAL-%'`
        )!.s
        const sale = sell('SN-1')
        return bed.exchangeService.create(bed.actor(), {
          checkoutKey: 'ex-3',
          saleId: sale.saleId,
          reason: null,
          returnLines: [
            {
              saleItemId: sale.lines[0]!.saleItemId,
              quantityMilli: 1000,
              disposition: 'restock',
              serials: [device('SN-1')]
            }
          ],
          replacementLines: [
            {
              variantId: phone,
              quantityMilli: 1000,
              unitPriceMinor: PRICE,
              serialUnitIds: [unitId(pending)]
            }
          ],
          ...(serialReason === undefined ? {} : { serialReason }),
          settlement: []
        })
      }

      it('needs a reason, and nothing is saved without one', () => {
        expect(() => exchangeForPlaceholder()).toThrow(
          'Give a reason for selling a device with no serial number'
        )
        expect(statusOf('SN-1')).toBe('SOLD')
        expect(count('sale_returns')).toBe(0)
      })

      it('goes through with a reason, which is kept on the device', () => {
        exchangeForPlaceholder('Customer waited; serial to be filled in later')
        expect(statusOf('SN-1')).toBe('IN_STOCK')
        const sold = getDb().get<{ reason: string }>(
          `SELECT e.reason AS reason FROM serial_events e
             JOIN v_serial_current c ON c.serial_unit_id = e.serial_unit_id
            WHERE c.serial_primary LIKE 'PENDING-SERIAL-%' AND e.event_type = 'SOLD'`
        )
        expect(sold?.reason).toBe('Customer waited; serial to be filled in later')
        healthy()
      })
    })
  })
})
