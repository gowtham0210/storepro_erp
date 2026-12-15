import ExcelJS from 'exceljs'
import type { ReportCell } from '@shared/reportPages'

const HEADER_FILL = 'FF1D4ED8'

/** A figure written with a decimal point (money, a percentage) becomes a number, so Excel can add it up. */
const DECIMAL = /^-?\d+\.\d+$/

/**
 * Any report as an Excel workbook (M19-26): the same table as the CSV file, on one sheet. Tables
 * separated by a blank row in the CSV are kept apart by that blank row. Figures with a decimal point
 * are real numbers; everything else (invoice numbers, phone numbers) stays text, so nothing loses a
 * leading zero.
 */
export async function buildReportWorkbook(input: {
  title: string
  rows: ReportCell[][]
  generatedAt: number
}): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'StorePro'
  workbook.created = new Date(input.generatedAt)
  const name = input.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Report'
  const ws = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
  let startOfTable = true
  const widths: number[] = []
  for (const row of input.rows) {
    const blank = row.length === 0 || row.every((c) => c === '' || c === null || c === undefined)
    if (blank) {
      ws.addRow([])
      startOfTable = true
      continue
    }
    const values = row.map((c) =>
      typeof c === 'string' && DECIMAL.test(c) ? Number(c) : (c ?? '')
    )
    const added = ws.addRow(values)
    if (startOfTable) {
      added.font = { bold: true, color: { argb: 'FFFFFFFF' } }
      added.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } }
      startOfTable = false
    }
    row.forEach((c, i) => {
      const text = String(c ?? '')
      widths[i] = Math.min(Math.max(widths[i] ?? 10, text.length + 2), 48)
      if (typeof c === 'string' && DECIMAL.test(c)) {
        const cell = added.getCell(i + 1)
        cell.numFmt = '#,##0.00'
      }
    })
  }
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w
  })
  const buffer = await workbook.xlsx.writeBuffer()
  return new Uint8Array(buffer)
}
