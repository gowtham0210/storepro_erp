import { describe, expect, it } from 'vitest'
import { CODE128_PATTERNS, encodeCode128, renderCode128Compact } from './label'
import {
  buildLabels,
  DEFAULT_LABEL_FIELDS,
  LABEL_SIZES,
  labelContent,
  MAX_LABELS,
  type LabelFields,
  type LabelItem
} from './labelSheet'
import { DEFAULT_CURRENCY } from './money'

const PATTERN_TO_CODE = new Map<string, number>(
  CODE128_PATTERNS.map((pattern, index) => [pattern, index])
)

/** Decodes a Code-128 SVG produced by `renderCode128Compact` from its rect geometry. */
function decodeCode128Svg(svg: string): string {
  const viewBoxMatch = /viewBox="0 0 (\d+) 10"/.exec(svg)
  if (!viewBoxMatch) throw new Error('Missing or invalid viewBox')
  const totalWidth = Number(viewBoxMatch[1])

  const rects: { x: number; width: number }[] = []
  const rectRegex = /<rect x="(\d+)" y="0" width="(\d+)" height="10" fill="#000" \/>/g
  let match: RegExpExecArray | null
  while ((match = rectRegex.exec(svg)) !== null) {
    rects.push({ x: Number(match[1]), width: Number(match[2]) })
  }
  if (rects.length === 0) throw new Error('No rects found in SVG')

  const firstRect = rects[0]
  const lastRect = rects[rects.length - 1]
  if (!firstRect || !lastRect) throw new Error('Missing boundary rects')
  if (firstRect.x !== 10) throw new Error(`Expected left quiet zone 10, got ${firstRect.x}`)
  const rightQuiet = totalWidth - (lastRect.x + lastRect.width)
  if (rightQuiet !== 10) throw new Error(`Expected right quiet zone 10, got ${rightQuiet}`)

  const widths: number[] = []
  for (let i = 0; i < rects.length; i++) {
    const rect = rects[i]
    if (!rect) continue
    if (i > 0) {
      const prev = rects[i - 1]
      if (!prev) throw new Error('Missing previous rect')
      const space = rect.x - (prev.x + prev.width)
      if (space <= 0) throw new Error(`Invalid space width ${space}`)
      widths.push(space)
    }
    if (rect.width <= 0) throw new Error(`Invalid bar width ${rect.width}`)
    widths.push(rect.width)
  }

  if (widths.length < 19 || (widths.length - 7) % 6 !== 0) {
    throw new Error(`Invalid total module element count ${widths.length}`)
  }

  const codes: number[] = []
  for (let pos = 0; pos < widths.length - 7; pos += 6) {
    const pattern = widths.slice(pos, pos + 6).join('')
    const code = PATTERN_TO_CODE.get(pattern)
    if (code === undefined) throw new Error(`Unknown Code-128 pattern "${pattern}"`)
    codes.push(code)
  }

  const stopPattern = widths.slice(widths.length - 7).join('')
  const stopCode = PATTERN_TO_CODE.get(stopPattern)
  if (stopCode !== 106) throw new Error(`Expected stop code 106, got ${stopCode}`)
  codes.push(106)

  const startCode = codes[0]
  if (startCode !== 104 && startCode !== 105) {
    throw new Error(`Expected start code 104 or 105, got ${startCode}`)
  }

  let checksum = startCode
  for (let i = 1; i < codes.length - 2; i++) {
    const code = codes[i]
    if (code === undefined) throw new Error('Missing data code')
    checksum += code * i
  }
  const actualCheck = codes[codes.length - 2]
  if (checksum % 103 !== actualCheck) {
    throw new Error(`Checksum mismatch: expected ${checksum % 103}, got ${actualCheck}`)
  }

  let inSetC = startCode === 105
  let text = ''
  for (let i = 1; i < codes.length - 2; i++) {
    const code = codes[i]
    if (code === undefined) throw new Error('Missing data code')
    if (inSetC) {
      if (code === 100) {
        inSetC = false
      } else if (code >= 0 && code <= 99) {
        text += String(code).padStart(2, '0')
      } else {
        throw new Error(`Invalid Set C code ${code}`)
      }
    } else {
      if (code === 99) {
        inSetC = true
      } else if (code >= 0 && code <= 94) {
        text += String.fromCharCode(code + 32)
      } else {
        throw new Error(`Invalid Set B code ${code}`)
      }
    }
  }

  return text
}

function createRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
}

function makeItem(overrides: Partial<LabelItem> = {}): LabelItem {
  return {
    productName: '3 Roses Tea',
    variantName: '250g',
    sku: 'TEA-250',
    barcode: '8900077000243',
    unitCode: 'pcs',
    sellingPriceMinor: 4500,
    mrpMinor: 5000,
    location: 'Aisle 2',
    copies: 1,
    ...overrides
  }
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1
}

describe('Code-128 compact encoding and decoding', () => {
  it('encodes 8900077000243 with shortest Set C + Set B tail and fewer modules than Set B', () => {
    const encoded = encodeCode128('8900077000243')
    expect(encoded.codes).toEqual([105, 89, 0, 7, 70, 0, 24, 100, 19, 49, 106])

    const setBModules = (1 + 13 + 1) * 11 + 13
    expect(encoded.modules).toBe(123)
    expect(encoded.modules).toBeLessThan(setBModules)
  })

  it('round-trips key cases and 200 seeded strings through renderCode128Compact', () => {
    const cases = [
      '8900077000243',
      '3ROSES-250',
      'ITEM-00042',
      '12',
      '123',
      '1234',
      '12345',
      'A1234',
      'A12345',
      'AB123456CD',
      '00000000',
      'a b~!'
    ]
    for (const value of cases) {
      const svg = renderCode128Compact(value, 7)
      expect(decodeCode128Svg(svg)).toBe(value)
    }

    const rng = createRng(0x5eed2026)
    const alphaNum = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-'
    for (let n = 0; n < 200; n++) {
      const len = 1 + Math.floor(rng() * 24)
      const mode = n % 3
      let generated = ''
      for (let i = 0; i < len; i++) {
        if (mode === 0) {
          generated += String(Math.floor(rng() * 10))
        } else if (mode === 1) {
          const idx = Math.floor(rng() * alphaNum.length)
          generated += alphaNum.charAt(idx)
        } else {
          const isEdge = i === 0 || i === len - 1
          const code = isEdge
            ? 0x21 + Math.floor(rng() * (0x7e - 0x21 + 1))
            : 0x20 + Math.floor(rng() * (0x7e - 0x20 + 1))
          generated += String.fromCharCode(code)
        }
      }
      const svg = renderCode128Compact(generated, 7)
      expect(decodeCode128Svg(svg)).toBe(generated)
    }
  })
})

describe('LABEL_SIZES geometry', () => {
  it('adds up to A4 (210 x 297 mm) within 0.1 mm for both sheet sizes', () => {
    const sheets = LABEL_SIZES.filter((size) => size.sheet !== null)
    expect(sheets).toHaveLength(2)

    for (const size of sheets) {
      if (!size.sheet) throw new Error('Expected sheet geometry')
      const sheet = size.sheet
      const totalWidth =
        2 * sheet.marginLeftMm +
        sheet.columns * size.widthMm +
        (sheet.columns - 1) * sheet.columnGapMm
      const totalHeight = 2 * sheet.marginTopMm + sheet.rows * size.heightMm

      expect(Math.abs(totalWidth - 210)).toBeLessThanOrEqual(0.1)
      expect(Math.abs(totalHeight - 297)).toBeLessThanOrEqual(0.1)
    }
  })
})

describe('buildLabels pagination and placement', () => {
  it('renders one page per label on thermal rolls without .page boxes', () => {
    const result = buildLabels({
      items: [makeItem({ copies: 3 })],
      sizeId: 'roll-50x30',
      fields: DEFAULT_LABEL_FIELDS,
      storeName: 'Fresh Mart',
      currency: DEFAULT_CURRENCY
    })

    expect(result.labelCount).toBe(3)
    expect(result.pageCount).toBe(3)
    expect(countOccurrences(result.html, '<div class="label">')).toBe(3)
    expect(result.html).toContain('size: 50mm 30mm;')
    expect(result.html).not.toContain('<div class="page">')
  })

  it('paginates A4 sheets accurately, respects startAt, and never emits an empty page', () => {
    const fullSheet = buildLabels({
      items: [makeItem({ copies: 24 })],
      sizeId: 'a4-24',
      fields: DEFAULT_LABEL_FIELDS,
      storeName: 'Fresh Mart',
      currency: DEFAULT_CURRENCY
    })
    expect(fullSheet.pageCount).toBe(1)
    expect(countOccurrences(fullSheet.html, '<div class="page">')).toBe(1)
    expect(countOccurrences(fullSheet.html, '<div class="label"')).toBe(24)

    const overflowSheet = buildLabels({
      items: [makeItem({ copies: 25 })],
      sizeId: 'a4-24',
      fields: DEFAULT_LABEL_FIELDS,
      storeName: 'Fresh Mart',
      currency: DEFAULT_CURRENCY
    })
    expect(overflowSheet.pageCount).toBe(2)
    expect(countOccurrences(overflowSheet.html, '<div class="page">')).toBe(2)
    expect(countOccurrences(overflowSheet.html, '<div class="label"')).toBe(25)

    const offsetSingle = buildLabels({
      items: [makeItem({ copies: 1 })],
      sizeId: 'a4-24',
      fields: DEFAULT_LABEL_FIELDS,
      storeName: 'Fresh Mart',
      currency: DEFAULT_CURRENCY,
      startAt: 5
    })
    expect(offsetSingle.pageCount).toBe(1)
    // Position 5 on a 3-column sheet is column 2, row 2 (left: 73.25mm, top: 46.8mm).
    expect(offsetSingle.html).toContain('style="left:73.25mm;top:46.8mm;"')

    const offsetWrap = buildLabels({
      items: [makeItem({ copies: 21 })],
      sizeId: 'a4-24',
      fields: DEFAULT_LABEL_FIELDS,
      storeName: 'Fresh Mart',
      currency: DEFAULT_CURRENCY,
      startAt: 5
    })
    expect(offsetWrap.pageCount).toBe(2)
    expect(countOccurrences(offsetWrap.html, '<div class="page">')).toBe(2)
    expect(offsetWrap.html).not.toContain('<div class="page">\n\n</div>')

    const sheet65 = buildLabels({
      items: [makeItem({ copies: 65 })],
      sizeId: 'a4-65',
      fields: DEFAULT_LABEL_FIELDS,
      storeName: 'Fresh Mart',
      currency: DEFAULT_CURRENCY
    })
    expect(sheet65.pageCount).toBe(1)
    expect(countOccurrences(sheet65.html, '<div class="page">')).toBe(1)

    const clamped = buildLabels({
      items: [makeItem({ copies: 1 })],
      sizeId: 'a4-24',
      fields: DEFAULT_LABEL_FIELDS,
      storeName: 'Fresh Mart',
      currency: DEFAULT_CURRENCY,
      startAt: 99
    })
    expect(clamped.pageCount).toBe(1)
    // Clamped to position 24 (col 3, row 8): left 139.25mm, top 250.2mm.
    expect(clamped.html).toContain('style="left:139.25mm;top:250.2mm;"')
  })
})

describe('labelContent and field toggles', () => {
  it('toggles each field and formats price, MRP, SKU, location, and packed date', () => {
    const allOn: LabelFields = {
      shopName: true,
      price: true,
      mrp: true,
      sku: true,
      packedDate: true,
      location: true
    }
    const allOff: LabelFields = {
      shopName: false,
      price: false,
      mrp: false,
      sku: false,
      packedDate: false,
      location: false
    }

    const full = buildLabels({
      items: [makeItem()],
      sizeId: 'roll-50x30',
      fields: allOn,
      storeName: 'Fresh Mart',
      currency: DEFAULT_CURRENCY,
      packedDate: '2026-12-16'
    })
    expect(full.first).toMatchObject({
      storeText: 'Fresh Mart',
      title: '3 Roses Tea · 250g',
      priceText: '₹45.00',
      unitText: null,
      mrpText: 'MRP ₹50.00',
      mrpStruck: true,
      metaText: 'SKU TEA-250 · Aisle 2 · Packed: 2026-12-16',
      codeText: '8900077000243'
    })
    expect(full.html).toContain('<div class="store">Fresh Mart</div>')
    expect(full.html).toContain('<span class="mrp">MRP ₹50.00</span>')
    expect(full.html).toContain(
      '<div class="meta">SKU TEA-250 · Aisle 2 · Packed: 2026-12-16</div>'
    )

    const minimal = labelContent(makeItem(), {
      fields: allOff,
      storeName: 'Fresh Mart',
      currency: DEFAULT_CURRENCY,
      packedDate: '2026-12-16'
    })
    expect(minimal.storeText).toBeNull()
    expect(minimal.priceText).toBeNull()
    expect(minimal.unitText).toBeNull()
    expect(minimal.mrpText).toBeNull()
    expect(minimal.mrpStruck).toBe(false)
    expect(minimal.metaText).toBeNull()

    const equalMrp = labelContent(makeItem({ sellingPriceMinor: 5000, mrpMinor: 5000 }), {
      fields: allOn,
      storeName: 'Fresh Mart',
      currency: DEFAULT_CURRENCY
    })
    expect(equalMrp.mrpText).toBeNull()
    expect(equalMrp.mrpStruck).toBe(false)
    expect(equalMrp.unitText).toBe('/ pcs')

    const mrpOnly = buildLabels({
      items: [makeItem({ sellingPriceMinor: 4500, mrpMinor: 5000 })],
      sizeId: 'roll-50x30',
      fields: { ...allOff, mrp: true },
      storeName: 'Fresh Mart',
      currency: DEFAULT_CURRENCY
    })
    expect(mrpOnly.first.priceText).toBeNull()
    expect(mrpOnly.first.mrpText).toBe('MRP ₹50.00')
    expect(mrpOnly.first.mrpStruck).toBe(false)
    expect(mrpOnly.html).toContain('<div class="mrp-only">MRP ₹50.00</div>')
    expect(mrpOnly.html).not.toContain('<span class="mrp">')

    const noBarcode = labelContent(makeItem({ barcode: null }), {
      fields: allOn,
      storeName: 'Fresh Mart',
      currency: DEFAULT_CURRENCY,
      packedDate: '2026-12-16'
    })
    expect(noBarcode.codeText).toBe('TEA-250')
    expect(noBarcode.metaText).toBe('Aisle 2 · Packed: 2026-12-16')

    const matchingBarcode = labelContent(makeItem({ barcode: 'TEA-250' }), {
      fields: { ...allOff, sku: true, location: true, packedDate: true },
      storeName: 'Fresh Mart',
      currency: DEFAULT_CURRENCY,
      packedDate: '2026-12-16'
    })
    expect(matchingBarcode.metaText).toBe('Aisle 2 · Packed: 2026-12-16')
  })

  it('escapes HTML special characters and never emits script tags', () => {
    const hostile = '<b>"Tea" & Co</b>'
    const escaped = '&lt;b&gt;&quot;Tea&quot; &amp; Co&lt;/b&gt;'
    const result = buildLabels({
      items: [
        makeItem({
          productName: hostile,
          variantName: null,
          location: hostile
        })
      ],
      sizeId: 'roll-50x30',
      fields: { ...DEFAULT_LABEL_FIELDS, location: true },
      storeName: hostile,
      currency: DEFAULT_CURRENCY
    })

    expect(result.html).not.toContain(hostile)
    expect(result.html).toContain(escaped)
    expect(result.html.toLowerCase()).not.toContain('<script')
  })
})

describe('warnings and validation limits', () => {
  it('warns once per distinct item when bars are narrower than 0.19 mm', () => {
    const longSkuItem = makeItem({
      productName: 'Long SKU Product',
      variantName: null,
      sku: 'ABCDEFGHIJKLMNOPQRST',
      barcode: null,
      copies: 3
    })

    const narrow = buildLabels({
      items: [longSkuItem],
      sizeId: 'a4-65',
      fields: DEFAULT_LABEL_FIELDS,
      storeName: 'Fresh Mart',
      currency: DEFAULT_CURRENCY
    })
    expect(narrow.warnings).toEqual([
      'The code of Long SKU Product is too long to scan well on this label size.'
    ])

    const wide = buildLabels({
      items: [longSkuItem],
      sizeId: 'roll-100x50',
      fields: DEFAULT_LABEL_FIELDS,
      storeName: 'Fresh Mart',
      currency: DEFAULT_CURRENCY
    })
    expect(wide.warnings).toEqual([])

    const ean13Item = makeItem({ barcode: '8900077000243', copies: 1 })
    for (const size of LABEL_SIZES) {
      const res = buildLabels({
        items: [ean13Item],
        sizeId: size.id,
        fields: DEFAULT_LABEL_FIELDS,
        storeName: 'Fresh Mart',
        currency: DEFAULT_CURRENCY
      })
      expect(res.warnings).toEqual([])
    }
  })

  it('rejects 0 labels and over MAX_LABELS labels with explicit RangeErrors', () => {
    expect(() =>
      buildLabels({
        items: [],
        sizeId: 'roll-50x30',
        fields: DEFAULT_LABEL_FIELDS,
        storeName: 'Fresh Mart',
        currency: DEFAULT_CURRENCY
      })
    ).toThrow(new RangeError('Choose at least one label'))

    expect(() =>
      buildLabels({
        items: [makeItem({ copies: 0 })],
        sizeId: 'roll-50x30',
        fields: DEFAULT_LABEL_FIELDS,
        storeName: 'Fresh Mart',
        currency: DEFAULT_CURRENCY
      })
    ).toThrow(new RangeError('Choose at least one label'))

    expect(() =>
      buildLabels({
        items: [makeItem({ copies: MAX_LABELS + 1 })],
        sizeId: 'roll-50x30',
        fields: DEFAULT_LABEL_FIELDS,
        storeName: 'Fresh Mart',
        currency: DEFAULT_CURRENCY
      })
    ).toThrow(new RangeError('Print at most 500 labels at a time'))
  })
})
