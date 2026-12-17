import { describe, expect, it } from 'vitest'
import {
  buildProductImportTemplate,
  normaliseHeader,
  parseCsv as parseProductCsv,
  parseCsvRows as parseCsv,
  resolveCsvColumnMapping,
  toCsv
} from './csv'

describe('CSV (M22-03)', () => {
  it('quotes cells that need it and reads them back exactly', () => {
    const rows = [
      ['Item', 'Note', 'Amount'],
      ['Rice, 5 kg', 'He said "fresh"', '320.00'],
      ['Two\nlines', '', null]
    ]
    const csv = toCsv(rows)
    expect(csv.startsWith('﻿')).toBe(true)
    expect(csv).toContain('"Rice, 5 kg","He said ""fresh""",320.00\r\n')
    expect(parseCsv(csv)).toEqual([
      ['Item', 'Note', 'Amount'],
      ['Rice, 5 kg', 'He said "fresh"', '320.00'],
      ['Two\nlines', '', '']
    ])
  })

  it('keeps text that looks like a formula as text', () => {
    const csv = toCsv([['=HYPERLINK("http://x","click")', '+91 98400', '-note', '@SUM(A1)', ' ok']])
    const [row] = parseCsv(csv)
    expect(row).toEqual([
      `'=HYPERLINK("http://x","click")`,
      "'+91 98400",
      "'-note",
      "'@SUM(A1)",
      ' ok'
    ])
  })

  it('leaves numbers and amounts alone, including negative ones', () => {
    const csv = toCsv([[-5, 12.5, '-1250.50', '320.00', '0', '1e3']])
    // The last is text that is not a plain number, so it is just text and safe as it is.
    expect(parseCsv(csv)).toEqual([['-5', '12.5', '-1250.50', '320.00', '0', '1e3']])
  })

  it('keeps non-English text and the rupee sign', () => {
    const csv = toCsv([['அரிசி 5 கிலோ', '₹320.00']])
    expect(parseCsv(csv)).toEqual([['அரிசி 5 கிலோ', '₹320.00']])
  })

  it('writes an empty table as just the line break, and reads empty text as no rows', () => {
    expect(parseCsv('')).toEqual([])
    expect(parseCsv(toCsv([['A']]))).toEqual([['A']])
  })
})

describe('Product import CSV helpers', () => {
  it('resolves location and its aliases and normalises custom field headers', () => {
    expect(resolveCsvColumnMapping(['product_name', 'Rack']).location).toBe('Rack')
    expect(resolveCsvColumnMapping(['product_name', 'Shelf']).location).toBe('Shelf')
    expect(resolveCsvColumnMapping(['product_name', 'Bin']).location).toBe('Bin')
    expect(normaliseHeader('Shade No')).toBe('shade_no')
    expect(normaliseHeader('shade_no')).toBe('shade_no')
  })

  it('includes location and active custom fields in the template, quoting commas and quotes', () => {
    const tpl = buildProductImportTemplate(['Brand', 'Size, US', 'Shade "A"'])
    const reorderIdx = tpl.columns.findIndex((c) => c.header === 'reorder_level')
    expect(tpl.columns[reorderIdx + 1]).toEqual({
      header: 'location',
      required: false,
      description: 'Where it is kept in the shop, up to 60 characters',
      example: 'Rack A3'
    })
    expect(tpl.columns.slice(-3)).toEqual([
      { header: 'Brand', required: false, description: 'Your own field', example: '' },
      { header: 'Size, US', required: false, description: 'Your own field', example: '' },
      { header: 'Shade "A"', required: false, description: 'Your own field', example: '' }
    ])
    const parsed = parseProductCsv(tpl.csvText)
    expect(parsed.headers.slice(-3)).toEqual(['Brand', 'Size, US', 'Shade "A"'])
    expect(parsed.rows).toHaveLength(2)
    expect(parsed.rows[0]?.values['location']).toBe('Rack A3')
    expect(parsed.rows[0]?.values['Size, US']).toBe('')
  })
})
