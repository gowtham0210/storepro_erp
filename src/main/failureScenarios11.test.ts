import type { ExchangeInput } from '@shared/ipc/contract'
import { describe, expect, it, vi } from 'vitest'
import { customerBalance } from './db/dev/builders'
import { checkIntegrity } from './db/integrity'
import { useMigratedDb } from './db/test/testDb'
import { setUpStore, taxClassId, variant } from './test/store'

/**
 * M30-13: the Release 1.1 money operations (credit sale, repayment, exchange) when
 * something fails at the very last step, after every other row has been written.
 * Same rule as M30-07: nothing is kept, no number is used up, and trying again
 * works exactly once.
 */
describe('failure scenarios for credit, repayments and exchanges (M30-13)', () => {
  const getDb = useMigratedDb()

  async function world() {
    const bed = await setUpStore(getDb())
    const actor = bed.actor()
    const { variantId } = bed.productService.create(actor, {
      name: 'Ponni Rice 5 kg',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: true,
      variants: [variant({ sku: 'RICE', sellingPriceMinor: 320_00, mrpMinor: null })]
    }).variants[0]!
    const { variantId: dalId } = bed.productService.create(actor, {
      name: 'Toor Dal 1 kg',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: true,
      variants: [variant({ sku: 'DAL', sellingPriceMinor: 150_00, mrpMinor: null })]
    }).variants[0]!
    bed.inventoryService.adjust(actor, {
      reasonCode: 'opening_stock',
      notes: null,
      items: [variantId, dalId].map((id) => ({ variantId: id, quantityDeltaMilli: 10_000 }))
    })
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    const id = (kind: string) => methods.find((m) => m.kind === kind)!.paymentMethodId
    const customerId = bed.customerService.create(actor, {
      name: 'Meena Stores',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
    bed.creditService.setCustomerCredit(actor, {
      customerId,
      allowCredit: true,
      creditLimitMinor: 50_000_00
    })
    bed.returnService.setPolicy(actor, {
      windowDays: null,
      managerCanOverride: true,
      noInvoiceLimitMinor: null
    })
    return {
      bed,
      actor,
      variantId,
      dalId,
      customerId,
      cashId: id('cash'),
      onAccountId: id('credit')
    }
  }
  type World = Awaited<ReturnType<typeof world>>

  const count = (table: string): number =>
    getDb().get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n
  const onHand = (w: World, variantId: number): number | undefined =>
    w.bed.inventory.findVariantStock(variantId)?.onHandMilli
  const failOnce = (w: World) =>
    vi.spyOn(w.bed.auditLog, 'change').mockImplementationOnce(() => {
      throw new Error('disk full')
    })

  const creditSale = (w: World) =>
    w.bed.salesService.checkout(w.actor, {
      checkoutKey: 'till-1-credit-bill',
      customerId: w.customerId,
      lines: [{ variantId: w.variantId, quantityMilli: 2000, unitPriceMinor: 320_00 }],
      payments: [{ paymentMethodId: w.onAccountId, amountMinor: 640_00 }]
    })

  it('a credit sale that fails at the end owes nothing, and the retry is invoice 1', async () => {
    const w = await world()
    failOnce(w)

    expect(() => creditSale(w)).toThrow('disk full')
    expect(count('sales')).toBe(0)
    expect(count('v_customer_ledger_entries')).toBe(0)
    expect(customerBalance(getDb(), w.customerId)).toBe(0)
    expect(onHand(w, w.variantId)).toBe(10_000)

    // The cashier presses Pay again with the same key.
    const sale = creditSale(w)
    expect(sale.invoiceNumber).toBe('INV000001')
    expect(customerBalance(getDb(), w.customerId)).toBe(640_00)
    expect(onHand(w, w.variantId)).toBe(8000)

    // A third press does not put the amount on the account twice.
    expect(creditSale(w).saleId).toBe(sale.saleId)
    expect(count('sales')).toBe(1)
    expect(count('v_customer_ledger_entries')).toBe(1)
    expect(customerBalance(getDb(), w.customerId)).toBe(640_00)
    expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
  })

  it('a repayment that fails at the end is not recorded, and the retry is receipt 1', async () => {
    const w = await world()
    const sale = creditSale(w)
    const repay = () =>
      w.bed.creditService.recordRepayment(w.actor, {
        requestKey: 'form-1',
        customerId: w.customerId,
        amountMinor: 400_00,
        paymentMethodId: w.cashId,
        receivedOn: '2026-10-19',
        reference: null,
        note: null,
        allocations: [{ saleId: sale.saleId, amountMinor: 400_00 }]
      })
    const entriesBefore = count('v_customer_ledger_entries')
    failOnce(w)

    expect(repay).toThrow('disk full')
    expect(count('customer_receipts')).toBe(0)
    expect(count('customer_receipt_allocations')).toBe(0)
    expect(count('v_customer_ledger_entries')).toBe(entriesBefore)
    expect(customerBalance(getDb(), w.customerId)).toBe(640_00)

    const done = repay()
    expect(done.receipt.receiptNumber).toBe('RCP000001')
    expect(done.balanceMinor).toBe(240_00)

    // Saving the same form again does not take the money twice.
    expect(repay().receipt.customerReceiptId).toBe(done.receipt.customerReceiptId)
    expect(count('customer_receipts')).toBe(1)
    expect(count('customer_receipt_allocations')).toBe(1)
    expect(customerBalance(getDb(), w.customerId)).toBe(240_00)
    expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
  })

  it('an exchange that fails at the end changes nothing, and the retry works once', async () => {
    const w = await world()
    const original = w.bed.salesService.checkout(w.actor, {
      checkoutKey: 'original',
      customerId: w.customerId,
      lines: [{ variantId: w.variantId, quantityMilli: 2000, unitPriceMinor: 320_00 }],
      payments: [{ paymentMethodId: w.cashId, amountMinor: 640_00 }]
    })
    const input: ExchangeInput = {
      checkoutKey: 'exchange-1',
      saleId: original.saleId,
      reason: 'Wrong size',
      returnLines: [
        { saleItemId: original.lines[0]!.saleItemId, quantityMilli: 1000, disposition: 'restock' }
      ],
      replacementLines: [{ variantId: w.dalId, quantityMilli: 1000, unitPriceMinor: 150_00 }],
      settlement: [{ paymentMethodId: w.cashId, amountMinor: 170_00 }]
    }
    const exchange = () => w.bed.exchangeService.create(w.actor, input)
    const before = {
      sales: count('sales'),
      returns: count('sale_returns'),
      links: count('exchanges'),
      entries: count('v_customer_ledger_entries'),
      balance: customerBalance(getDb(), w.customerId),
      rice: onHand(w, w.variantId),
      dal: onHand(w, w.dalId)
    }
    failOnce(w)

    expect(exchange).toThrow('disk full')
    expect({
      sales: count('sales'),
      returns: count('sale_returns'),
      links: count('exchanges'),
      entries: count('v_customer_ledger_entries'),
      balance: customerBalance(getDb(), w.customerId),
      rice: onHand(w, w.variantId),
      dal: onHand(w, w.dalId)
    }).toEqual(before)

    const made = exchange()
    expect(made.returned.returnNumber).toBe('CN000001')
    expect(made.sale.invoiceNumber).toBe('INV000002')
    expect(onHand(w, w.variantId)).toBe(before.rice! + 1000)
    expect(onHand(w, w.dalId)).toBe(before.dal! - 1000)

    // Pressing the button again returns the same exchange, not a second one.
    expect(exchange().sale.saleId).toBe(made.sale.saleId)
    expect(count('sales')).toBe(before.sales + 1)
    expect(count('sale_returns')).toBe(before.returns + 1)
    expect(count('exchanges')).toBe(1)
    expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
  })
})
