import { beforeEach, describe, expect, it } from 'vitest'
import type { SupplierPaymentInput } from '@shared/ipc/contract'
import { supplierStatementSchema } from '@shared/schemas/purchasing'
import {
  insertGoodsReceipt,
  insertProduct,
  insertTaxClass,
  supplierBalance
} from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore } from '../test/store'

/** Noon at the store (Asia/Kolkata) on a day in October 2026. */
const october = (day: number): number => Date.UTC(2026, 9, day, 6, 30)

describe('SupplierAccountService: the supplier statement (M15-16)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let supplierId: number
  let variantId: number
  let keys = 0

  const pay = (input: Partial<SupplierPaymentInput>) =>
    bed.supplierAccountService.recordPayment(bed.actor(), {
      requestKey: `key-${++keys}`,
      supplierId,
      amountMinor: 1_00,
      method: 'cash',
      paidOn: '2026-10-19',
      reference: null,
      note: null,
      ...input
    }).payment

  const bill = (receiptNumber: string, day: number, amountMinor: number, invoice?: string) =>
    insertGoodsReceipt(getDb(), {
      receiptNumber,
      supplierId,
      userId: bed.actor().userId,
      postedAt: october(day),
      ...(invoice ? { supplierInvoiceNumber: invoice } : {}),
      lines: [{ variantId, quantityMilli: 1_000, unitCostMinor: amountMinor }]
    })

  const statement = (range: { from?: string; to?: string } = {}) =>
    bed.supplierAccountService.getStatement(bed.actor(), { supplierId, ...range })

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    supplierId = bed.supplierService.create(bed.actor(), {
      name: 'Anand Wholesale',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId
    const db = getDb()
    variantId = insertProduct(db, {
      name: 'Neem Soap',
      taxClassId: insertTaxClass(db, 'Test 5%', 500),
      variants: [{ sku: 'SOAP-100', priceMinor: 4500 }]
    }).variantIds[0]!

    // The account, oldest first. The test clock is 2026-10-19.
    bed.supplierAccountService.setOpeningBalance(bed.actor(), {
      supplierId,
      amountMinor: 1_000_00,
      asOfDate: '2026-10-01'
    })
    bill('GRN-T1', 5, 5_000_00)
    pay({ paidOn: '2026-10-10', amountMinor: 2_000_00, method: 'cheque', reference: '004512' })
    bill('GRN-T2', 15, 3_000_00, 'AW/2291')
    const mistake = pay({ amountMinor: 500_00, note: 'Typed twice' })
    bed.supplierAccountService.reversePayment(bed.actor(), {
      supplierPaymentId: mistake.supplierPaymentId,
      reason: 'Entered twice'
    })
  })

  it('lists every entry with the balance after it, ending at the account balance', () => {
    const result = statement()
    expect(result).toMatchObject({
      supplierName: 'Anand Wholesale',
      from: null,
      to: '2026-10-19',
      broughtForwardMinor: 0,
      closingBalanceMinor: 7_000_00,
      totals: { billedMinor: 8_000_00, paidMinor: 2_000_00, creditedMinor: 0, otherMinor: 1_000_00 }
    })
    expect(result.closingBalanceMinor).toBe(supplierBalance(getDb(), supplierId))
    expect(
      result.entries.map((e) => [
        e.date,
        e.kind,
        e.of,
        e.documentNumber,
        e.reference,
        e.note,
        e.reversed,
        e.amountMinor,
        e.balanceMinor
      ])
    ).toEqual([
      ['2026-10-01', 'opening', 'opening', null, null, null, false, 1_000_00, 1_000_00],
      ['2026-10-05', 'bill', 'bill', 'GRN-T1', null, null, false, 5_000_00, 6_000_00],
      ['2026-10-10', 'payment', 'payment', 'PV000001', '004512', null, false, -2_000_00, 4_000_00],
      ['2026-10-15', 'bill', 'bill', 'GRN-T2', 'AW/2291', null, false, 3_000_00, 7_000_00],
      [
        '2026-10-19',
        'payment',
        'payment',
        'PV000002',
        null,
        'Typed twice',
        true,
        -500_00,
        6_500_00
      ],
      [
        '2026-10-19',
        'reversal',
        'payment',
        'PV000002',
        null,
        'Entered twice',
        false,
        500_00,
        7_000_00
      ]
    ])
    // Lines lead back to what they came from.
    const [, firstBill, cheque, , mistake, reversal] = result.entries
    expect(firstBill?.goodsReceiptId).toEqual(expect.any(Number))
    expect(cheque).toMatchObject({ method: 'cheque', goodsReceiptId: null })
    expect(reversal?.supplierPaymentId).toBe(mistake?.supplierPaymentId)
    expect(new Set(result.entries.map((e) => e.key)).size).toBe(6)
  })

  it('brings the earlier balance forward for a date range, both ends included', () => {
    const result = statement({ from: '2026-10-10', to: '2026-10-15' })
    expect(result.broughtForwardMinor).toBe(6_000_00)
    expect(result.entries.map((e) => [e.documentNumber, e.balanceMinor])).toEqual([
      ['PV000001', 4_000_00],
      ['GRN-T2', 7_000_00]
    ])
    expect(result.totals).toEqual({
      billedMinor: 3_000_00,
      paidMinor: 2_000_00,
      creditedMinor: 0,
      otherMinor: 0
    })
    const { broughtForwardMinor: start, totals: t, closingBalanceMinor } = result
    expect(start + t.billedMinor - t.paidMinor - t.creditedMinor + t.otherMinor).toBe(
      closingBalanceMinor
    )
    expect(closingBalanceMinor).toBe(7_000_00)
  })

  it('shows a quiet period as the balance carried through', () => {
    const result = statement({ from: '2026-10-16', to: '2026-10-18' })
    expect(result.entries).toEqual([])
    expect(result.broughtForwardMinor).toBe(7_000_00)
    expect(result.closingBalanceMinor).toBe(7_000_00)

    // Up to a day only: nothing after it is shown.
    expect(statement({ to: '2026-10-04' }).closingBalanceMinor).toBe(1_000_00)
  })

  it('shows a removed opening balance and its reversal', () => {
    bed.supplierAccountService.reverseOpeningBalance(bed.actor(), {
      supplierId,
      reason: 'Wrong amount'
    })
    const lines = statement().entries
    expect(lines[0]).toMatchObject({ kind: 'opening', reversed: true })
    expect(lines.at(-1)).toMatchObject({
      kind: 'reversal',
      of: 'opening',
      note: 'Wrong amount',
      amountMinor: -1_000_00,
      balanceMinor: 6_000_00
    })
    expect(statement().totals.otherMinor).toBe(0)
  })

  it('checks the range, the supplier and who may see it', async () => {
    const result = supplierStatementSchema.safeParse({
      supplierId: 1,
      from: '2026-10-15',
      to: '2026-10-10'
    })
    expect(result.success ? [] : result.error.issues.map((i) => i.message)).toEqual([
      'The end date is before the start date'
    ])
    expect(
      (await rejection(() => statement({ from: '2026-10-15', to: '2026-10-10' }))).details
    ).toEqual([{ path: 'to', message: 'The end date is before the start date' }])
    expect(
      (
        await rejection(() =>
          bed.supplierAccountService.getStatement(bed.actor(), { supplierId: 9_999 })
        )
      ).code
    ).toBe('NOT_FOUND')

    await bed.signInAs('inventory_operator')
    expect(statement().closingBalanceMinor).toBe(7_000_00)
    await bed.signInAs('cashier')
    expect((await rejection(() => statement())).code).toBe('FORBIDDEN')
  })
})
