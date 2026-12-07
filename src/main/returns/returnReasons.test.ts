import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** M16-14: reason codes on returned lines. */
describe('return reasons (M16-14)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let riceId: number
  let cash: number
  let sale: ReturnType<typeof bed.salesService.checkout>

  const reasons = () => bed.returnReasonService.list(bed.actor())
  const take = (returnReasonCode: string | null | undefined, extra = {}) =>
    bed.returnService.create(bed.actor(), {
      saleId: sale.saleId,
      reason: null,
      lines: [
        {
          saleItemId: sale.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'restock',
          ...(returnReasonCode === undefined ? {} : { returnReasonCode })
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 320_00 }],
      ...extra
    })

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const actor = bed.actor()
    riceId = bed.productService.create(actor, {
      name: 'Ponni Rice 5 kg',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: true,
      variants: [variant({ sku: 'RICE', sellingPriceMinor: 320_00, mrpMinor: null })]
    }).variants[0]!.variantId
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    bed.inventoryService.adjust(actor, {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId: riceId, quantityDeltaMilli: 10_000 }]
    })
    bed.returnService.setPolicy(actor, {
      windowDays: null,
      managerCanOverride: true,
      noInvoiceLimitMinor: 500_00
    })
    sale = bed.salesService.checkout(actor, {
      checkoutKey: 'sale',
      lines: [{ variantId: riceId, quantityMilli: 4000, unitPriceMinor: 320_00 }],
      payments: [{ paymentMethodId: cash, amountMinor: 1280_00 }]
    })
  })

  it('starts with five reasons', () => {
    expect(reasons().map((r) => r.name)).toEqual([
      'Damaged',
      'Wrong item',
      'Expired',
      'Changed mind',
      'Other'
    ])
  })

  it('keeps the reason on each returned line', () => {
    const made = take('damaged')
    expect(made.lines[0]).toMatchObject({
      returnReasonCode: 'damaged',
      returnReasonName: 'Damaged'
    })
    expect(
      bed.returnService.get(bed.actor(), { saleReturnId: made.saleReturnId }).lines[0]
    ).toMatchObject({
      returnReasonName: 'Damaged'
    })
  })

  it('is optional, so returns without one still work', () => {
    expect(take(undefined).lines[0]).toMatchObject({
      returnReasonCode: null,
      returnReasonName: null
    })
  })

  it('refuses a reason that does not exist or has been archived', async () => {
    const unknown = await rejection(() => take('nope'))
    expect(unknown.details).toEqual([
      { path: 'lines.0.returnReasonCode', message: 'That reason does not exist' }
    ])
    bed.returnReasonService.setActive(bed.actor(), { returnReasonCode: 'expired', active: false })
    const archived = await rejection(() => take('expired'))
    expect(archived.details).toEqual([
      { path: 'lines.0.returnReasonCode', message: 'The reason “Expired” has been archived' }
    ])
    expect(getDb().get('SELECT count(*) AS n FROM sale_returns')).toEqual({ n: 0 })
  })

  it('refuses two reasons for the same item and goods', async () => {
    const line = (returnReasonCode: string) => ({
      saleItemId: sale.lines[0]!.saleItemId,
      quantityMilli: 1000,
      disposition: 'restock' as const,
      returnReasonCode
    })
    const refused = await rejection(() =>
      bed.returnService.create(bed.actor(), {
        saleId: sale.saleId,
        reason: null,
        lines: [line('damaged'), line('expired')],
        refunds: [{ paymentMethodId: cash, amountMinor: 640_00 }]
      })
    )
    expect(refused.message).toBeTruthy()
  })

  it('records a reason on a return without an invoice', () => {
    const made = bed.returnService.createNoInvoice(bed.actor(), {
      customerId: null,
      reason: 'Lost the bill',
      lines: [
        {
          variantId: riceId,
          quantityMilli: 1000,
          disposition: 'write_off',
          creditMinor: 320_00,
          returnReasonCode: 'wrong_item'
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 320_00 }]
    })
    expect(made.lines[0]).toMatchObject({ returnReasonName: 'Wrong item' })
  })

  describe('the list', () => {
    it('adds a reason, with a code made from its name', () => {
      const added = bed.returnReasonService.create(bed.actor(), { name: 'Wrong colour' })
      expect(added).toMatchObject({
        returnReasonCode: 'wrong_colour',
        name: 'Wrong colour',
        active: true
      })
      expect(reasons().at(-1)?.name).toBe('Wrong colour')
      expect(bed.audit().findLast((e) => e.action === 'return_reason.created')?.details).toContain(
        'Wrong colour'
      )
    })

    it('refuses a name already on the list, whatever its case', async () => {
      const refused = await rejection(() =>
        bed.returnReasonService.create(bed.actor(), { name: 'damaged' })
      )
      expect(refused.code).toBe('CONFLICT')
    })

    it('renames a reason and old returns show the new name', () => {
      const made = take('damaged')
      bed.returnReasonService.rename(bed.actor(), {
        returnReasonCode: 'damaged',
        name: 'Damaged in transit'
      })
      expect(
        bed.returnService.get(bed.actor(), { saleReturnId: made.saleReturnId }).lines[0]
      ).toMatchObject({ returnReasonName: 'Damaged in transit' })
    })

    it('archives and restores, but never archives “Other”', async () => {
      take('damaged')
      expect(reasons().find((r) => r.returnReasonCode === 'damaged')?.inUse).toBe(true)
      bed.returnReasonService.setActive(bed.actor(), { returnReasonCode: 'damaged', active: false })
      expect(reasons().find((r) => r.returnReasonCode === 'damaged')?.active).toBe(false)
      bed.returnReasonService.setActive(bed.actor(), { returnReasonCode: 'damaged', active: true })
      expect(reasons().find((r) => r.returnReasonCode === 'damaged')?.active).toBe(true)
      const refused = await rejection(() =>
        bed.returnReasonService.setActive(bed.actor(), { returnReasonCode: 'other', active: false })
      )
      expect(refused.code).toBe('CONFLICT')
    })
  })
})
