/**
 * Any report as a page or a sheet (M19-26). Every report already builds its table for the CSV file
 * (`reportCsv.ts`); the Excel file and the PDF are made from that same table, so the three always
 * show the same figures.
 */
import { escapeHtml, renderA4DocumentHtml } from './a4Page'

export type ReportCell = string | number | boolean | null | undefined

export interface ReportPageInput {
  /** For example "Profit and margin". */
  title: string
  storeName: string
  /** For example "2026-10-01 to 2026-10-31"; empty for a report as it stands today. */
  period: string
  rows: ReportCell[][]
}

const CSS = `
  .report-head { margin-bottom: 4mm; }
  .report-head .store { font-size: 9pt; color: #444444; }
  .report-head h1 { font-size: 15pt; margin: 1mm 0 0.5mm 0; }
  .report-head .period { font-size: 9pt; color: #444444; }
  table.report { border-collapse: collapse; width: 100%; font-size: 8pt; margin-bottom: 4mm; }
  table.report th { text-align: left; background: #eeeeee; border-bottom: 0.4mm solid #888888; padding: 1mm 1.5mm; }
  table.report td { border-bottom: 0.2mm solid #cccccc; padding: 0.8mm 1.5mm; vertical-align: top; }
  table.report tr { page-break-inside: avoid; }
  table.report thead { display: table-header-group; }
  td.num, th.num { text-align: right; }
`

const NUMBER = /^-?[\d,]+(\.\d+)?%?$/

/**
 * The report's tables, one after another. A blank row in the CSV starts a new table, and the first
 * row of each table is its heading. Figures line up on the right.
 */
export function renderReportPageHtml(input: ReportPageInput): string {
  const tables: ReportCell[][][] = []
  let current: ReportCell[][] = []
  for (const row of input.rows) {
    if (row.length === 0 || row.every((c) => c === '' || c === null || c === undefined)) {
      if (current.length > 0) tables.push(current)
      current = []
    } else {
      current.push(row)
    }
  }
  if (current.length > 0) tables.push(current)
  const cell = (value: ReportCell): string =>
    value === null || value === undefined ? '' : String(value)
  const body = tables
    .map(([head, ...rest]) => {
      const heading = head ?? []
      return `<table class="report"><thead><tr>${heading
        .map((h) => `<th>${escapeHtml(cell(h))}</th>`)
        .join('')}</tr></thead><tbody>${rest
        .map(
          (r) =>
            `<tr>${heading
              .map((_, i) => {
                const text = cell(r[i])
                return `<td${typeof r[i] === 'number' || NUMBER.test(text) ? ' class="num"' : ''}>${escapeHtml(text)}</td>`
              })
              .join('')}</tr>`
        )
        .join('')}</tbody></table>`
    })
    .join('\n')
  return renderA4DocumentHtml({
    title: input.title,
    pageLabel: input.title,
    css: CSS,
    bodyHtml: `<div class="report-head"><div class="store">${escapeHtml(input.storeName)}</div><h1>${escapeHtml(
      input.title
    )}</h1>${input.period ? `<div class="period">${escapeHtml(input.period)}</div>` : ''}</div>\n${body}`
  })
}
