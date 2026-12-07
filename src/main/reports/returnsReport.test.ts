import { beforeEach, describe, expect, it } from 'vitest'
import { parseCsvRows } from '@shared/csv'
import { reportExportSchema } from '@shared/schemas/reports'
import { useMigratedDb } from '../db/test/testDb'
import { setUpStore, taxClassId, variant } from '../test/store'

/** M16-15: the returns report. */
describe('returns report (M16-15)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let riceId: number
  let cash: number
  let sale: ReturnType<typeof bed.salesService.checkout>

  const range = { from: '2026-10-19', to: '2026-10-19' }
  const report = () => bed.reportService.returns(bed.actor(), range)
  const giveBack = (
    disposition: 'restock' | 'quarantine' | 'write_off',
    returnReasonCode: string | null
  ) =>
    bed.returnService.create(bed.actor(), {
      saleId: sale.saleId,
      reason: null,
      lines: [
        {
          saleItemId: sale.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition,
          returnReasonCode
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 320_00 }]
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
    giveBack('write_off', 'damaged')
    giveBack('restock', 'changed_mind')
    giveBack('write_off', null)
    bed.returnService.createNoInvoice(actor, {
      customerId: null,
      reason: 'No bill',
      lines: [
        {
          variantId: riceId,
          quantityMilli: 1000,
          disposition: 'quarantine',
          creditMinor: 300_00,
          returnReasonCode: 'wrong_item'
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 300_00 }]
    })
  })

  it('totals the value refunded and the goods written off', () => {
    expect(report().summary).toEqual({
      returnCount: 4,
      withoutInvoiceCount: 1,
      lineCount: 4,
      refundedMinor: 3 * 320_00 + 300_00,
      restockedMinor: 320_00,
      quarantinedMinor: 300_00,
      writtenOffMinor: 2 * 320_00
    })
  })

  it('agrees with the refunds on the sales report', () => {
    const sales = bed.reportService.sales(bed.actor(), range).summary
    expect(report().summary.refundedMinor).toBe(sales.refundsMinor)
  })

  it('groups by reason, including returns with none recorded', () => {
    expect(
      report().byReason.map((g) => [g.label, g.returnCount, g.refundedMinor, g.writtenOffMinor])
    ).toEqual(
      [
        ['Damaged', 1, 320_00, 320_00],
        ['Not recorded', 1, 320_00, 320_00],
        ['Changed mind', 1, 320_00, 0],
        ['Wrong item', 1, 300_00, 0]
      ].sort(
        (a, b) => (b[2] as number) - (a[2] as number) || String(a[0]).localeCompare(String(b[0]))
      )
    )
  })

  it('groups by what became of the goods, by cashier, by item and by day', () => {
    const r = report()
    expect(r.byDisposition.map((g) => [g.label, g.refundedMinor])).toEqual([
      ['Write off (damaged or unsellable)', 640_00],
      ['Back into stock', 320_00],
      ['Set aside (quarantine)', 300_00]
    ])
    expect(r.byCashier).toHaveLength(1)
    expect(r.byCashier[0]).toMatchObject({ returnCount: 4, refundedMinor: 1260_00 })
    expect(r.byProduct).toEqual([
      expect.objectContaining({
        description: 'Ponni Rice 5 kg',
        quantityMilli: 4000,
        refundedMinor: 1260_00,
        writtenOffMinor: 640_00
      })
    ])
    expect(r.days).toEqual([expect.objectContaining({ key: '2026-10-19', returnCount: 4 })])
  })

  it('lists the lines newest first and pages them', () => {
    const page = bed.reportService.returns(bed.actor(), { ...range, limit: 2 })
    expect(page.total).toBe(4)
    expect(page.lines.map((l) => l.returnNumber)).toEqual(['CN000004', 'CN000003'])
    expect(page.lines[0]).toMatchObject({ invoiceNumber: null, reasonName: 'Wrong item' })
    const next = bed.reportService.returns(bed.actor(), { ...range, limit: 2, offset: 2 })
    expect(next.lines.map((l) => l.returnNumber)).toEqual(['CN000002', 'CN000001'])
    expect(next.lines[1]).toMatchObject({
      invoiceNumber: sale.invoiceNumber,
      reasonName: 'Damaged'
    })
  })

  it('shows a day with no returns as zeros', () => {
    const r = bed.reportService.returns(bed.actor(), { from: '2026-10-19', to: '2026-10-20' })
    expect(r.days.map((d) => [d.key, d.returnCount])).toEqual([
      ['2026-10-19', 4],
      ['2026-10-20', 0]
    ])
  })

  it('saves every returned line and the totals as a CSV file, and audits the export', async () => {
    const result = await bed.reportService.exportReport(bed.actor(), {
      report: 'returns',
      ...range
    })
    expect(result).toMatchObject({ status: 'saved', fileName: 'returns_2026-10-19.csv', rows: 4 })
    const rows = parseCsvRows(bed.savedFiles.at(-1)!.content)
    expect(rows.find((r) => r[0] === 'Total')).toEqual(['Total', '4', '4', '1260.00', '640.00'])
    expect(rows.find((r) => r[0] === 'Not recorded')).toEqual([
      'Not recorded',
      '1',
      '1',
      '320.00',
      '320.00'
    ])
    const last = rows.find((r) => r[0] === 'CN000004')!
    expect(last).toEqual([
      'CN000004',
      expect.any(String),
      'No invoice',
      expect.any(String),
      'Ponni Rice 5 kg',
      'RICE',
      'pcs',
      '1',
      'Set aside (quarantine)',
      'Wrong item',
      '300.00'
    ])
    expect(bed.audit().findLast((e) => e.action === 'report.exported')?.details).toContain(
      'Returns'
    )
  })

  it('checks the export request', () => {
    expect(
      reportExportSchema.safeParse({ report: 'returns', from: '2026-10-19', to: '2026-10-18' })
        .success
    ).toBe(false)
    expect(reportExportSchema.safeParse({ report: 'returns', ...range }).success).toBe(true)
  })
})
