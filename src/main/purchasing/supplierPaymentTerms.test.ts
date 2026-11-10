import { beforeEach, describe, expect, it } from 'vitest'
import type { SupplierInput } from '@shared/ipc/contract'
import { supplierInputSchema } from '@shared/schemas/purchasing'
import { useMigratedDb } from '../db/test/testDb'
import { setUpStore, taxClassId, variant } from '../test/store'

const DAY = 24 * 60 * 60 * 1000

describe('supplier payment terms and bill due dates (M15-15)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number

  const EMPTY: Omit<SupplierInput, 'name'> = {
    contactPerson: null,
    phone: null,
    email: null,
    address: null,
    taxRegistrationNumber: null
  }

  const addSupplier = (name: string, paymentTermsDays: number | null) =>
    bed.supplierService.create(bed.actor(), { name, ...EMPTY, paymentTermsDays })

  /** Post a receipt (₹300.00) and return its detail. */
  const receive = (supplierId: number, supplierInvoiceDate: string | null = null) =>
    bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate,
      lines: [{ variantId, quantityMilli: 10_000, unitCostMinor: 30_00 }],
      post: true
    })

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    variantId = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 18%'),
      hsnCode: null,
      tracksInventory: true,
      variants: [variant({ sku: 'SOAP-100', sellingPriceMinor: 4500 })]
    }).variants[0]!.variantId
  })

  it('stores terms with the supplier, keeps them when an update leaves them out, and audits changes', () => {
    const created = addSupplier('Anand Wholesale', 15)
    expect(created.paymentTermsDays).toBe(15)
    expect(addSupplier('Kaveri Agencies', null).paymentTermsDays).toBeNull()

    const { supplierId } = created
    // An update without terms leaves them alone.
    expect(
      bed.supplierService.update(bed.actor(), { supplierId, name: 'Anand Wholesale', ...EMPTY })
        .paymentTermsDays
    ).toBe(15)
    expect(bed.audit().filter((e) => e.action === 'supplier.updated')).toHaveLength(0)

    const updated = bed.supplierService.update(bed.actor(), {
      supplierId,
      name: 'Anand Wholesale',
      ...EMPTY,
      paymentTermsDays: 30
    })
    expect(updated.paymentTermsDays).toBe(30)
    const entry = bed.audit().findLast((e) => e.action === 'supplier.updated')
    expect(JSON.parse(entry?.details ?? '{}')).toMatchObject({
      changes: { paymentTermsDays: { from: 15, to: 30 } }
    })

    expect(
      bed.supplierService.update(bed.actor(), {
        supplierId,
        name: 'Anand Wholesale',
        ...EMPTY,
        paymentTermsDays: null
      }).paymentTermsDays
    ).toBeNull()
  })

  it('dates a bill from the supplier’s bill date, or the day it was received', () => {
    const { supplierId } = addSupplier('Anand Wholesale', 15)
    // The test clock is 2026-10-19 in the store's time zone.
    expect(receive(supplierId).paymentDueDate).toBe('2026-11-03')
    const withBillDate = receive(supplierId, '2026-10-10')
    expect(withBillDate.paymentDueDate).toBe('2026-10-25')

    const entry = bed.audit().findLast((e) => e.action === 'goods_receipt.posted')
    expect(JSON.parse(entry?.details ?? '{}')).toMatchObject({ dueDate: '2026-10-25' })
  })

  it('gives no due date without terms, and the receipt day with terms of 0', () => {
    expect(receive(addSupplier('No Terms Traders', null).supplierId).paymentDueDate).toBeNull()
    expect(receive(addSupplier('Cash On Delivery Co', 0).supplierId).paymentDueDate).toBe(
      '2026-10-19'
    )
  })

  it('keeps a bill’s due date when the terms change later, and leaves drafts without one', () => {
    const { supplierId } = addSupplier('Anand Wholesale', 15)
    const first = receive(supplierId)
    bed.supplierService.update(bed.actor(), {
      supplierId,
      name: 'Anand Wholesale',
      ...EMPTY,
      paymentTermsDays: 45
    })
    expect(bed.purchaseService.getReceipt(bed.actor(), first).paymentDueDate).toBe('2026-11-03')
    expect(receive(supplierId).paymentDueDate).toBe('2026-12-03')

    const draft = bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      lines: [{ variantId, quantityMilli: 1_000, unitCostMinor: 30_00 }],
      post: false
    })
    expect(draft.paymentDueDate).toBeNull()
  })

  it('marks a bill overdue once its due date has passed and something is still owed', () => {
    const { supplierId } = addSupplier('Anand Wholesale', 15)
    const receipt = receive(supplierId)
    const bills = () =>
      bed.supplierAccountService
        .listBills(bed.actor(), { supplierId, status: 'all' })
        .map((b) => [b.dueDate, b.overdue])
    expect(bills()).toEqual([['2026-11-03', false]])

    // On the due date it is not yet overdue; the day after, it is.
    bed.clock.time += 15 * DAY
    expect(bills()).toEqual([['2026-11-03', false]])
    bed.clock.time += DAY
    expect(bills()).toEqual([['2026-11-03', true]])
    expect(
      bed.purchaseService.listReceipts(bed.actor(), {}).items.map((r) => r.paymentDueDate)
    ).toEqual(['2026-11-03'])

    // Paid in full, it is no longer overdue.
    bed.supplierAccountService.recordPayment(bed.actor(), {
      requestKey: 'pay-1',
      supplierId,
      amountMinor: 300_00,
      method: 'cash',
      paidOn: '2026-11-04',
      reference: null,
      note: null,
      allocations: [{ goodsReceiptId: receipt.goodsReceiptId, amountMinor: 300_00 }]
    })
    expect(bills()).toEqual([['2026-11-03', false]])
  })

  it('accepts terms as typed: whole days from 0 to 365, or empty for none', () => {
    const terms = (value: unknown) => {
      const result = supplierInputSchema.safeParse({
        name: 'X',
        ...EMPTY,
        paymentTermsDays: value
      })
      return result.success ? result.data.paymentTermsDays : result.error.issues[0]?.message
    }
    expect(terms('15')).toBe(15)
    expect(terms(' 0 ')).toBe(0)
    expect(terms(30)).toBe(30)
    expect(terms('')).toBeNull()
    expect(terms(null)).toBeNull()
    expect(terms(undefined)).toBeUndefined()
    expect(terms('2 weeks')).toBe('Enter a whole number of days')
    expect(terms('-3')).toBe('Enter a whole number of days')
    expect(terms(1.5)).toBe('Enter a whole number of days')
    expect(terms('366')).toBe('Terms can be at most 365 days')
  })
})
