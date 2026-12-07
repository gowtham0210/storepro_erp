import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoInvoiceReturnInput, ReturnRefundInput } from '@shared/ipc/contract'
import { noInvoiceReturnInputSchema } from '@shared/schemas/returns'
import { OWNER } from '../auth/test/testbed'
import { customerBalance } from '../db/dev/builders'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** M16-12: goods taken back with no invoice. */
describe('returns without an invoice (M16-12)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let riceId: number
  let paneerId: number
  let cash: number
  let onAccount: number
  let meena: number

  const stock = (variantId: number) => bed.inventory.findVariantStock(variantId)?.onHandMilli
  const lastAudit = (action = 'return.created_no_invoice') =>
    bed.audit().findLast((e) => e.action === action)
  const details = () => JSON.parse(lastAudit()?.details ?? '{}')
  const salesSummary = () =>
    bed.reportService.sales(bed.actor(), { from: '2026-10-19', to: '2026-10-19' }).summary
  const setLimit = (noInvoiceLimitMinor: number | null) =>
    bed.returnService.setPolicy(bed.actor(), {
      windowDays: 7,
      managerCanOverride: true,
      noInvoiceLimitMinor
    })

  /** Rice (₹320.00) comes back, refunded in cash unless told otherwise. */
  const input = (extra: Partial<NoInvoiceReturnInput> = {}): NoInvoiceReturnInput => ({
    customerId: null,
    reason: 'Bought last month, lost the bill',
    lines: [
      { variantId: riceId, quantityMilli: 1000, disposition: 'restock', creditMinor: 320_00 }
    ],
    refunds: [{ paymentMethodId: cash, amountMinor: 320_00 }],
    ...extra
  })
  const take = (extra: Partial<NoInvoiceReturnInput> = {}) =>
    bed.returnService.createNoInvoice(bed.actor(), input(extra))
  const refund = (paymentMethodId: number, amountMinor: number): ReturnRefundInput => ({
    paymentMethodId,
    amountMinor
  })

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const actor = bed.actor()
    const make = (name: string, sku: string, price: number, returnable?: boolean) =>
      bed.productService.create(actor, {
        name,
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 5%'),
        hsnCode: null,
        tracksInventory: true,
        ...(returnable === undefined ? {} : { returnable }),
        variants: [variant({ sku, sellingPriceMinor: price, mrpMinor: null })]
      }).variants[0]!.variantId
    riceId = make('Ponni Rice 5 kg', 'RICE', 320_00)
    paneerId = make('Fresh Paneer', 'PANEER', 90_00, false)
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    cash = methods.find((m) => m.kind === 'cash')!.paymentMethodId
    onAccount = methods.find((m) => m.kind === 'credit')!.paymentMethodId
    meena = bed.customerService.create(actor, {
      name: 'Meena Stores',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
    bed.inventoryService.adjust(actor, {
      reasonCode: 'opening_stock',
      notes: null,
      items: [
        { variantId: riceId, quantityDeltaMilli: 10_000 },
        { variantId: paneerId, quantityDeltaMilli: 10_000 }
      ]
    })
  })

  it('is switched off until the owner sets a limit', async () => {
    const refused = await rejection(() => take())
    expect(refused.code).toBe('CONFLICT')
    expect(refused.message).toContain('switched off')
    expect(stock(riceId)).toBe(10_000)
    expect(bed.returnService.listNoInvoice(bed.actor()).total).toBe(0)
  })

  describe('once a limit is set', () => {
    beforeEach(() => setLimit(500_00))

    it('records the goods, the reason and the refund, puts restocked goods back, and audits it', () => {
      const made = take()
      expect(made).toMatchObject({
        returnNumber: 'CN000001',
        reason: 'Bought last month, lost the bill',
        customerName: null,
        refundDueMinor: 320_00,
        refundedMinor: 320_00
      })
      expect(made.lines).toEqual([
        expect.objectContaining({
          description: 'Ponni Rice 5 kg',
          quantityMilli: 1000,
          disposition: 'restock',
          catalogueUnitPriceMinor: 320_00,
          creditMinor: 320_00,
          priceEntered: false
        })
      ])
      expect(made.refunds).toEqual([
        expect.objectContaining({ methodName: 'Cash', kind: 'cash', amountMinor: 320_00 })
      ])
      expect(stock(riceId)).toBe(11_000)

      expect(details()).toMatchObject({
        returnNumber: 'CN000001',
        refundDue: '₹320.00',
        limit: '₹500.00',
        reason: 'Bought last month, lost the bill',
        refunds: [{ method: 'Cash', amount: '₹320.00' }]
      })
      // A second one takes the next number.
      expect(take().returnNumber).toBe('CN000002')
      expect(checkIntegrity(getDb(), 'quick').ok).toBe(true)
    })

    it('shows the stock movement with who took it and why', () => {
      take()
      const page = bed.inventoryService.movements(bed.actor(), { variantId: riceId })
      const movement = page.items.find((item) => item.movementType === 'sale_return')
      expect(movement).toMatchObject({
        movementType: 'sale_return',
        quantityDeltaMilli: 1000,
        documentNumber: 'CN000001',
        notes: 'Bought last month, lost the bill'
      })
      expect(movement?.actorName).toBeTruthy()
    })

    it('only restocks what is marked back into stock', () => {
      take({
        lines: [
          {
            variantId: riceId,
            quantityMilli: 1000,
            disposition: 'quarantine',
            creditMinor: 100_00
          },
          { variantId: riceId, quantityMilli: 2000, disposition: 'write_off', creditMinor: 100_00 }
        ],
        refunds: [refund(cash, 200_00)]
      })
      expect(stock(riceId)).toBe(10_000)
    })

    it('credits the catalogue price, or an amount entered instead, and the audit entry says which', () => {
      const made = take({
        lines: [
          { variantId: riceId, quantityMilli: 2000, disposition: 'restock', creditMinor: 500_00 }
        ],
        refunds: [refund(cash, 500_00)]
      })
      expect(made.lines[0]).toMatchObject({ creditMinor: 500_00, priceEntered: true })
      expect(details().items[0]).toMatchObject({ credit: '₹500.00', catalogueCredit: '₹640.00' })
    })

    it('refuses more than the limit, and saves nothing', async () => {
      const over = await rejection(() =>
        take({
          lines: [
            { variantId: riceId, quantityMilli: 2000, disposition: 'restock', creditMinor: 640_00 }
          ],
          refunds: [refund(cash, 640_00)]
        })
      )
      expect(over.details).toEqual([
        {
          path: 'lines',
          message:
            'This return is worth ₹640.00, over the ₹500.00 limit for returns without an invoice.'
        }
      ])
      expect(stock(riceId)).toBe(10_000)
      expect(bed.returnService.listNoInvoice(bed.actor()).total).toBe(0)

      // Exactly the limit is fine.
      take({
        lines: [
          { variantId: riceId, quantityMilli: 1000, disposition: 'restock', creditMinor: 500_00 }
        ],
        refunds: [refund(cash, 500_00)]
      })
    })

    it('never takes back a product marked not returnable', async () => {
      const refused = await rejection(() =>
        take({
          lines: [
            { variantId: paneerId, quantityMilli: 1000, disposition: 'restock', creditMinor: 90_00 }
          ],
          refunds: [refund(cash, 90_00)]
        })
      )
      expect(refused.details).toEqual([
        { path: 'lines.0.variantId', message: 'Fresh Paneer is marked as not returnable.' }
      ])
      expect(stock(paneerId)).toBe(10_000)
    })

    it('needs the refunds to add up to what is credited', async () => {
      const short = await rejection(() => take({ refunds: [refund(cash, 300_00)] }))
      expect(short.details).toEqual([
        {
          path: 'refunds',
          message: 'The refunds add up to ₹300.00, but ₹320.00 is due back to the customer.'
        }
      ])
      expect(bed.returnService.listNoInvoice(bed.actor()).total).toBe(0)
    })

    it('puts a refund on the customer’s account as store credit, which needs a customer', async () => {
      const noCustomer = await rejection(() => take({ refunds: [refund(onAccount, 320_00)] }))
      expect(noCustomer.details).toEqual([
        {
          path: 'refunds.0.paymentMethodId',
          message:
            'Store credit needs a customer. Choose the customer, or pay this refund back in money.'
        }
      ])

      const made = take({
        customerId: meena,
        refunds: [refund(onAccount, 120_00), refund(cash, 200_00)]
      })
      expect(made.customerName).toBe('Meena Stores')
      // ₹120.00 is credit held for Meena: a negative balance, and no till money.
      expect(customerBalance(getDb(), meena)).toBe(-120_00)
      expect(details().customer).toBe('Meena Stores')
    })

    it('counts in the sales report as a refund, and as money paid back only for what was paid out', () => {
      take({ customerId: meena, refunds: [refund(onAccount, 120_00), refund(cash, 200_00)] })
      expect(salesSummary()).toMatchObject({ refundsMinor: 320_00, paidBackMinor: 200_00 })
    })

    it('checks the input: a reason is required', () => {
      const result = noInvoiceReturnInputSchema.safeParse({ ...input(), reason: '   ' })
      expect(result.success ? [] : result.error.issues.map((i) => i.message)).toEqual([
        'Enter the reason'
      ])
    })

    it('is for managers and administrators; a cashier asks a manager, who is recorded', async () => {
      const ipc = createRealIpc(bed)
      await bed.signInAs('inventory_operator')
      expect((await rejection(() => take())).code).toBe('FORBIDDEN')

      await bed.signInAs('cashier')
      expect((await rejection(() => take())).code).toBe('FORBIDDEN')
      expect(await ipc.send('returns:create-no-invoice', input())).toMatchObject({
        ok: false,
        error: {
          code: 'FORBIDDEN',
          details: { permission: 'return.noinvoice', overridable: true }
        }
      })
      const approval = await ipc.invoke('auth:approve-override', {
        permission: 'return.noinvoice',
        username: OWNER.username,
        password: OWNER.password
      })
      expect(
        await ipc.invoke('returns:create-no-invoice', {
          ...input(),
          overrideId: approval.overrideId
        })
      ).toMatchObject({ returnNumber: 'CN000001' })
      expect(lastAudit()?.approved_by_user_id).toBe(1)
    })

    it('saves nothing when the audit entry cannot be written', () => {
      vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
        throw new Error('disk full')
      })
      expect(() => take()).toThrow('disk full')
      expect(bed.returnService.listNoInvoice(bed.actor()).total).toBe(0)
      expect(stock(riceId)).toBe(10_000)
    })

    it('cannot be changed or deleted once saved', () => {
      take()
      const db = getDb()
      expect(() => db.run('UPDATE no_invoice_returns SET reason = ?', ['x'])).toThrow(/immutable/)
      expect(() => db.run('DELETE FROM no_invoice_return_items')).toThrow(/immutable/)
      expect(() => db.run('DELETE FROM no_invoice_return_refunds')).toThrow(/immutable/)
    })

    it('lists returns and finds them again, and prints the receipt, marked as having no invoice', async () => {
      const made = take()
      expect(
        bed.returnService.listNoInvoice(bed.actor(), { search: 'lost the bill' }).items
      ).toEqual([expect.objectContaining({ returnNumber: 'CN000001', refundDueMinor: 320_00 })])
      expect(
        bed.returnService.getNoInvoice(bed.actor(), { noInvoiceReturnId: made.noInvoiceReturnId })
      ).toEqual(made)

      const printed = await bed.returnService.printNoInvoiceReceipt(bed.actor(), {
        noInvoiceReturnId: made.noInvoiceReturnId
      })
      expect(printed.printed).toBe(true)
      expect(bed.audit().some((e) => e.action === 'return.printed')).toBe(true)
    })
  })
})
