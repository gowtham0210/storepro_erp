import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Testbed } from '../auth/test/testbed'
import {
  insertGoodsReceipt,
  insertProduct,
  insertTaxClass,
  supplierBalance
} from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore } from '../test/store'

describe('SupplierAccountService: opening balance (M15-09)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let supplierId: number

  const addSupplier = (bed_: Testbed, name: string): number =>
    bed_.supplierService.create(bed_.actor(), {
      name,
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId

  const setOpening = (amountMinor = 12_500_00, asOfDate = '2026-10-01', id = supplierId) =>
    bed.supplierAccountService.setOpeningBalance(bed.actor(), {
      supplierId: id,
      amountMinor,
      asOfDate
    })

  const lastAudit = (action: string): Record<string, unknown> =>
    JSON.parse(bed.audit().findLast((entry) => entry.action === action)?.details ?? 'null')

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    supplierId = addSupplier(bed, 'Anand Wholesale')
  })

  it('has no opening balance until one is entered', () => {
    expect(bed.supplierAccountService.getOpeningBalance(bed.actor(), { supplierId })).toBeNull()
    expect(supplierBalance(getDb(), supplierId)).toBe(0)
  })

  it('records what is owed, dated at the start of the chosen day, and audits it', () => {
    const saved = setOpening()
    expect(saved).toMatchObject({
      supplierId,
      amountMinor: 12_500_00,
      asOfDate: '2026-10-01',
      recordedByName: bed.actor().displayName
    })
    expect(bed.supplierAccountService.getOpeningBalance(bed.actor(), { supplierId })).toEqual(saved)
    expect(supplierBalance(getDb(), supplierId)).toBe(12_500_00)
    // 2026-10-01 00:00 in Asia/Kolkata is 18:30 UTC the day before.
    expect(
      getDb().get('SELECT kind, occurred_at FROM supplier_ledger_entries WHERE supplier_id = ?', [
        supplierId
      ])
    ).toEqual({ kind: 'opening', occurred_at: Date.UTC(2026, 8, 30, 18, 30) })

    expect(lastAudit('supplier.opening_balance_set')).toEqual({
      name: 'Anand Wholesale',
      amount: '₹12,500.00',
      owedBy: 'store',
      asOf: '2026-10-01'
    })
  })

  it('accepts an advance: a negative amount means the supplier owes the store', () => {
    setOpening(-750_00)
    expect(supplierBalance(getDb(), supplierId)).toBe(-750_00)
    expect(lastAudit('supplier.opening_balance_set')).toMatchObject({
      amount: '₹750.00',
      owedBy: 'supplier'
    })
  })

  it('adds to the bills already received from the supplier', () => {
    const db = getDb()
    const variantId = insertProduct(db, {
      name: 'Neem Soap',
      taxClassId: insertTaxClass(db, 'Test 5%', 500),
      variants: [{ sku: 'SOAP-100', priceMinor: 4500 }]
    }).variantIds[0]!
    insertGoodsReceipt(db, {
      receiptNumber: 'GRN-T1',
      supplierId,
      userId: bed.actor().userId,
      lines: [{ variantId, quantityMilli: 10_000, unitCostMinor: 3_000 }]
    })
    setOpening(500_00)
    expect(supplierBalance(db, supplierId)).toBe(800_00)
  })

  it('can be entered only once per supplier', async () => {
    setOpening()
    const error = await rejection(() => setOpening(900_00))
    expect(error.code).toBe('CONFLICT')
    expect(error.message).toContain('already has an opening balance')
    expect(supplierBalance(getDb(), supplierId)).toBe(12_500_00)

    // Another supplier has its own.
    const other = addSupplier(bed, 'Sri Balaji Traders')
    setOpening(300_00, '2026-10-01', other)
    expect(supplierBalance(getDb(), other)).toBe(300_00)
  })

  it('rejects a future date, an archived supplier and a supplier that does not exist', async () => {
    // The test clock is 2026-10-19; today is allowed, tomorrow is not.
    const future = await rejection(() => setOpening(100_00, '2026-10-20'))
    expect(future.code).toBe('CONFLICT')
    expect(future.details).toEqual([
      { path: 'asOfDate', message: "The date can't be in the future" }
    ])
    setOpening(100_00, '2026-10-19')

    const archived = addSupplier(bed, 'Old Supplier')
    bed.supplierService.setActive(bed.actor(), { supplierId: archived, active: false })
    expect((await rejection(() => setOpening(100_00, '2026-10-01', archived))).message).toContain(
      'archived'
    )
    expect((await rejection(() => setOpening(100_00, '2026-10-01', 9_999))).code).toBe('NOT_FOUND')
  })

  it('is corrected by removing it, which keeps the original, and entering it again', async () => {
    const first = setOpening(12_500_00)
    bed.supplierAccountService.reverseOpeningBalance(bed.actor(), {
      supplierId,
      reason: 'Typed the wrong amount'
    })
    expect(bed.supplierAccountService.getOpeningBalance(bed.actor(), { supplierId })).toBeNull()
    expect(supplierBalance(getDb(), supplierId)).toBe(0)
    expect(lastAudit('supplier.opening_balance_reversed')).toEqual({
      name: 'Anand Wholesale',
      amount: '₹12,500.00',
      owedBy: 'store',
      asOf: '2026-10-01',
      reason: 'Typed the wrong amount'
    })

    const second = setOpening(11_500_00)
    expect(second.supplierLedgerEntryId).not.toBe(first.supplierLedgerEntryId)
    expect(supplierBalance(getDb(), supplierId)).toBe(11_500_00)
    // The statement still shows the first entry and its reversal.
    expect(
      getDb().all(
        `SELECT entry_type, amount_minor FROM v_supplier_ledger_entries
         WHERE supplier_id = ? ORDER BY source_id`,
        [supplierId]
      )
    ).toEqual([
      { entry_type: 'opening', amount_minor: 12_500_00 },
      { entry_type: 'reversal', amount_minor: -12_500_00 },
      { entry_type: 'opening', amount_minor: 11_500_00 }
    ])

    bed.supplierAccountService.reverseOpeningBalance(bed.actor(), { supplierId, reason: 'Again' })
    const nothing = await rejection(() =>
      bed.supplierAccountService.reverseOpeningBalance(bed.actor(), { supplierId, reason: 'Again' })
    )
    expect(nothing.code).toBe('CONFLICT')
    expect(nothing.message).toContain('no opening balance')
  })

  it('saves nothing when the audit entry cannot be written, and works on the retry', () => {
    vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(() => setOpening()).toThrow('disk full')
    expect(supplierBalance(getDb(), supplierId)).toBe(0)
    expect(getDb().get('SELECT count(*) AS n FROM supplier_ledger_entries')).toEqual({ n: 0 })

    setOpening()
    expect(supplierBalance(getDb(), supplierId)).toBe(12_500_00)

    vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(() =>
      bed.supplierAccountService.reverseOpeningBalance(bed.actor(), { supplierId, reason: 'Oops' })
    ).toThrow('disk full')
    expect(supplierBalance(getDb(), supplierId)).toBe(12_500_00)
  })

  it('lets a manager enter it, an inventory operator only see it, and a cashier neither', async () => {
    await bed.signInAs('manager')
    setOpening()

    await bed.signInAs('inventory_operator')
    expect(
      bed.supplierAccountService.getOpeningBalance(bed.actor(), { supplierId })?.amountMinor
    ).toBe(12_500_00)
    expect((await rejection(() => setOpening(1_00))).code).toBe('FORBIDDEN')
    expect(
      (
        await rejection(() =>
          bed.supplierAccountService.reverseOpeningBalance(bed.actor(), { supplierId, reason: 'x' })
        )
      ).code
    ).toBe('FORBIDDEN')

    await bed.signInAs('cashier')
    expect(
      (
        await rejection(() =>
          bed.supplierAccountService.getOpeningBalance(bed.actor(), { supplierId })
        )
      ).code
    ).toBe('FORBIDDEN')
  })
})
