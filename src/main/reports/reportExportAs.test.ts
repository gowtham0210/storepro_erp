import ExcelJS from 'exceljs'
import { beforeEach, describe, expect, it } from 'vitest'
import { renderReportPageHtml } from '@shared/reportPages'
import { reportExportSchema } from '@shared/schemas/reports'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

describe('Any report as Excel or PDF (M19-26)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  const range = { from: '2026-10-19', to: '2026-10-19' }

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    const variantId = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sellingPriceMinor: 105_00, mrpMinor: null })]
    }).variants[0]!.variantId
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: 'x-1',
      lines: [{ variantId, quantityMilli: 2_000, unitPriceMinor: 105_00 }],
      payments: [{ paymentMethodId: cash, amountMinor: 210_00 }]
    })
  })

  it('saves a report as a workbook with real numbers for the money', async () => {
    const request = reportExportSchema.parse({ report: 'profit', ...range })
    const result = await bed.reportService.exportReportAs(bed.actor(), request, 'xlsx')
    expect(result).toMatchObject({ status: 'saved', fileName: 'profit_2026-10-19.xlsx' })
    const file = bed.savedFiles.at(-1)!
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(file.bytes as unknown as ArrayBuffer)
    const sheet = workbook.worksheets[0]!
    expect(sheet.name).toBe('Profit and margin')
    expect(sheet.getRow(1).getCell(1).value).toBe('Date')
    const total = sheet.getRows(1, sheet.rowCount)!.find((r) => r.getCell(1).value === 'Total')!
    // Sales before tax: 2 × ₹105.00 less 5% tax included = ₹200.00.
    expect(total.getCell(2).value).toBe(200)
  })

  it('saves a report as a PDF page with the shop name, title, period and the same table', async () => {
    const request = reportExportSchema.parse({ report: 'day-book', ...range })
    const result = await bed.reportService.exportReportAs(bed.actor(), request, 'pdf')
    expect(result).toMatchObject({ status: 'saved', fileName: 'day-book_2026-10-19.pdf' })
    const html = bed.savedFiles.at(-1)!.content
    expect(html).toContain('<h1>Day book</h1>')
    expect(html).toContain('2026-10-19 to 2026-10-19')
    expect(html).toContain('INV000001')
    expect(html).toContain('<th>Money in</th>')
  })

  it('records the export in the audit log, and reports a cancelled save', async () => {
    const request = reportExportSchema.parse({ report: 'sales', ...range })
    bed.fileDialog.cancelNextSave = true
    expect(await bed.reportService.exportReportAs(bed.actor(), request, 'xlsx')).toEqual({
      status: 'cancelled'
    })
    await bed.reportService.exportReportAs(bed.actor(), request, 'pdf')
    const entry = bed
      .audit()
      .filter((e) => e.action === 'report.exported')
      .at(-1)!
    expect(entry.details).toContain('Sales')
  })

  it('is closed to people who cannot export', async () => {
    await bed.signInAs('cashier')
    const request = reportExportSchema.parse({ report: 'sales', ...range })
    await expect(
      rejection(() => bed.reportService.exportReportAs(bed.actor(), request, 'pdf'))
    ).resolves.toMatchObject({ code: 'FORBIDDEN' })
  })
})

describe('report page layout (M19-26)', () => {
  it('turns blank rows into separate tables, escapes text and lines figures up on the right', () => {
    const html = renderReportPageHtml({
      title: 'Test',
      storeName: 'A & B <Store>',
      period: '',
      rows: [['Name', 'Amount'], ['<b>x</b>', '12.50'], [], ['Other', 'Count'], ['y', 3]]
    })
    expect(html).toContain('A &amp; B &lt;Store&gt;')
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(html.match(/<table class="report">/g)).toHaveLength(2)
    expect(html).toContain('<td class="num">12.50</td>')
    expect(html).toContain('<td class="num">3</td>')
    expect(html).not.toContain('class="period"')
  })
})
