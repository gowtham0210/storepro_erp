/**
 * Multi-format shelf/pack label layout generator for thermal rolls and A4 sheets.
 *
 * Pure and dependency-free: builds self-contained black-on-white print HTML
 * with compact Code-128 barcodes and physical mm dimensions.
 */
import { encodeCode128, escapeHtml, renderCode128Compact } from './label'
import { formatMoney, type CurrencyFormat } from './money'

export type LabelSizeId =
  'roll-50x30' | 'roll-50x25' | 'roll-38x25' | 'roll-100x50' | 'a4-24' | 'a4-65'

export interface LabelSheetGeometry {
  columns: number
  rows: number
  marginTopMm: number
  marginLeftMm: number
  columnGapMm: number
}

export interface LabelSize {
  id: LabelSizeId
  name: string
  widthMm: number
  heightMm: number
  sheet: LabelSheetGeometry | null
}

export const LABEL_SIZES: readonly LabelSize[] = [
  {
    id: 'roll-50x30',
    name: '50 × 30 mm roll',
    widthMm: 50,
    heightMm: 30,
    sheet: null
  },
  {
    id: 'roll-50x25',
    name: '50 × 25 mm roll',
    widthMm: 50,
    heightMm: 25,
    sheet: null
  },
  {
    id: 'roll-38x25',
    name: '38 × 25 mm roll',
    widthMm: 38,
    heightMm: 25,
    sheet: null
  },
  {
    id: 'roll-100x50',
    name: '100 × 50 mm roll',
    widthMm: 100,
    heightMm: 50,
    sheet: null
  },
  {
    id: 'a4-24',
    name: 'A4 sheet, 24 labels (64 × 34 mm)',
    widthMm: 63.5,
    heightMm: 33.9,
    sheet: {
      columns: 3,
      rows: 8,
      marginTopMm: 12.9,
      marginLeftMm: 7.25,
      columnGapMm: 2.5
    }
  },
  {
    id: 'a4-65',
    name: 'A4 sheet, 65 labels (38 × 21 mm)',
    widthMm: 38.1,
    heightMm: 21.2,
    sheet: {
      columns: 5,
      rows: 13,
      marginTopMm: 10.7,
      marginLeftMm: 4.75,
      columnGapMm: 2.5
    }
  }
]

export interface LabelFields {
  shopName: boolean
  price: boolean
  mrp: boolean
  sku: boolean
  packedDate: boolean
  location: boolean
}

export const DEFAULT_LABEL_FIELDS: LabelFields = {
  shopName: true,
  price: true,
  mrp: true,
  sku: false,
  packedDate: true,
  location: false
}

/** What can be printed on a label, in the order the screens list it. */
export const LABEL_FIELD_OPTIONS: readonly { key: keyof LabelFields; label: string }[] = [
  { key: 'shopName', label: 'Shop name' },
  { key: 'price', label: 'Price' },
  { key: 'mrp', label: 'MRP' },
  { key: 'sku', label: 'SKU' },
  { key: 'packedDate', label: 'Packed date' },
  { key: 'location', label: 'Location' }
]

export interface LabelItem {
  productName: string
  variantName: string | null
  sku: string
  barcode: string | null
  unitCode: string
  sellingPriceMinor: number
  mrpMinor: number | null
  location: string | null
  copies: number
}

export interface BuildLabelsInput {
  items: readonly LabelItem[]
  sizeId: LabelSizeId
  fields: LabelFields
  storeName: string
  currency: CurrencyFormat
  packedDate?: string | null | undefined
  startAt?: number | undefined
}

export interface LabelContent {
  storeText: string | null
  title: string
  priceText: string | null
  unitText: string | null
  mrpText: string | null
  mrpStruck: boolean
  metaText: string | null
  codeText: string
  barcodeSvg: string
}

export interface LabelContentOptions {
  fields: LabelFields
  storeName: string
  currency: CurrencyFormat
  packedDate?: string | null | undefined
  barcodeHeightMm?: number | undefined
}

export interface BuildLabelsResult {
  html: string
  labelCount: number
  pageCount: number
  warnings: string[]
  first: LabelContent
}

export const MAX_LABELS = 500

const MIN_SCAN_BAR_WIDTH_MM = 0.19

function fmtMm(mm: number): string {
  return String(Number(mm.toFixed(3)))
}

function getScaleMetrics(size: LabelSize): {
  paddingMm: number
  barcodeHeightMm: number
  storePt: number
  titlePt: number
  pricePt: number
  mrpPt: number
  metaPt: number
  codePt: number
} {
  const paddingMm = size.heightMm < 24 ? 1 : 1.5
  const barcodeHeightMm =
    size.heightMm < 24 ? 5 : Math.max(7, Math.round(size.heightMm * 0.28 * 2) / 2)
  const scale = size.heightMm / 30

  return {
    paddingMm,
    barcodeHeightMm,
    storePt: Math.max(5, Number((6.5 * scale).toFixed(1))),
    titlePt: Math.max(6.5, Number((8.5 * scale).toFixed(1))),
    pricePt: Math.max(8.5, Number((11 * scale).toFixed(1))),
    mrpPt: Math.max(5.5, Number((7.5 * scale).toFixed(1))),
    metaPt: Math.max(5, Number((6 * scale).toFixed(1))),
    codePt: Math.max(5.5, Number((6.5 * scale).toFixed(1)))
  }
}

/** Builds structured display content and compact barcode SVG for a single label. */
export function labelContent(item: LabelItem, options: LabelContentOptions): LabelContent {
  const { fields, storeName, currency, packedDate, barcodeHeightMm = 7 } = options

  const trimmedStore = storeName.trim()
  const storeText = fields.shopName && trimmedStore ? trimmedStore : null

  const trimmedVariant = item.variantName?.trim()
  const title = trimmedVariant ? `${item.productName} · ${trimmedVariant}` : item.productName

  const trimmedBarcode = item.barcode?.trim()
  const codeText = trimmedBarcode || item.sku

  let priceText: string | null = null
  let unitText: string | null = null
  let mrpText: string | null = null
  let mrpStruck = false

  if (fields.price) {
    priceText = formatMoney(item.sellingPriceMinor, currency)
    if (fields.mrp && item.mrpMinor !== null && item.mrpMinor > item.sellingPriceMinor) {
      mrpText = `MRP ${formatMoney(item.mrpMinor, currency)}`
      mrpStruck = true
    } else {
      unitText = `/ ${item.unitCode}`
    }
  } else if (fields.mrp && item.mrpMinor !== null) {
    mrpText = `MRP ${formatMoney(item.mrpMinor, currency)}`
  }

  const metaParts: string[] = []
  const cleanPackedDate = packedDate?.trim() || null
  // The date first: a line that is too long is cut at the end.
  if (fields.packedDate && cleanPackedDate) {
    metaParts.push(`Packed: ${cleanPackedDate}`)
  }
  const trimmedLocation = item.location?.trim()
  if (fields.location && trimmedLocation) {
    metaParts.push(trimmedLocation)
  }
  const trimmedSku = item.sku.trim()
  if (fields.sku && trimmedSku && codeText !== trimmedSku) {
    metaParts.push(`SKU ${trimmedSku}`)
  }
  const metaText = metaParts.length > 0 ? metaParts.join(' · ') : null

  return {
    storeText,
    title,
    priceText,
    unitText,
    mrpText,
    mrpStruck,
    metaText,
    codeText,
    barcodeSvg: renderCode128Compact(codeText, barcodeHeightMm)
  }
}

function renderLabelInnerHtml(content: LabelContent): string {
  const parts: string[] = ['<div class="info">']

  if (content.storeText !== null) {
    parts.push(`<div class="store">${escapeHtml(content.storeText)}</div>`)
  }

  parts.push(`<div class="title">${escapeHtml(content.title)}</div>`)

  if (content.priceText !== null) {
    parts.push(
      `<div class="prices"><span class="price">${escapeHtml(content.priceText)}</span>${
        content.mrpText !== null
          ? `<span class="mrp">${escapeHtml(content.mrpText)}</span>`
          : `<span class="unit">${escapeHtml(content.unitText ?? '')}</span>`
      }</div>`
    )
  } else if (content.mrpText !== null) {
    parts.push(`<div class="mrp-only">${escapeHtml(content.mrpText)}</div>`)
  }

  if (content.metaText !== null) {
    parts.push(`<div class="meta">${escapeHtml(content.metaText)}</div>`)
  }

  parts.push('</div>')
  parts.push(`<div class="barcode">${content.barcodeSvg}</div>`)
  parts.push(`<div class="code">${escapeHtml(content.codeText)}</div>`)

  return parts.join('')
}

/** Builds printable HTML, counts, and bar-width warnings for a batch of labels. */
export function buildLabels(input: BuildLabelsInput): BuildLabelsResult {
  const size = LABEL_SIZES.find((entry) => entry.id === input.sizeId)
  if (!size) {
    throw new RangeError(`Unknown label size: ${input.sizeId}`)
  }

  const normalizedItems: { item: LabelItem; copies: number }[] = []
  let labelCount = 0
  for (const item of input.items) {
    const copies = Number.isFinite(item.copies) ? Math.max(0, Math.trunc(item.copies)) : 0
    if (copies > 0) {
      normalizedItems.push({ item, copies })
      labelCount += copies
    }
  }

  if (labelCount === 0) {
    throw new RangeError('Choose at least one label')
  }
  if (labelCount > MAX_LABELS) {
    throw new RangeError(`Print at most ${MAX_LABELS} labels at a time`)
  }

  const metrics = getScaleMetrics(size)
  const usableWidthMm = size.widthMm - 2 * metrics.paddingMm

  const warnings: string[] = []
  const seenWarnings = new Set<string>()
  const expandedInners: string[] = []
  let firstContent: LabelContent | null = null

  for (const { item, copies } of normalizedItems) {
    const content = labelContent(item, {
      fields: input.fields,
      storeName: input.storeName,
      currency: input.currency,
      packedDate: input.packedDate,
      barcodeHeightMm: metrics.barcodeHeightMm
    })
    if (firstContent === null) {
      firstContent = content
    }

    const { modules } = encodeCode128(content.codeText)
    const barWidthMm = usableWidthMm / (modules + 20)
    if (barWidthMm < MIN_SCAN_BAR_WIDTH_MM) {
      const warning = `The code of ${content.title} is too long to scan well on this label size.`
      if (!seenWarnings.has(warning)) {
        seenWarnings.add(warning)
        warnings.push(warning)
      }
    }

    const innerHtml = renderLabelInnerHtml(content)
    for (let c = 0; c < copies; c++) {
      expandedInners.push(innerHtml)
    }
  }

  let pageCount: number
  let bodyHtml: string
  let pageCss: string

  if (size.sheet === null) {
    pageCount = labelCount
    pageCss = `@page {
    size: ${fmtMm(size.widthMm)}mm ${fmtMm(size.heightMm)}mm;
    margin: 0;
  }
  .label {
    page-break-after: always;
    break-after: page;
  }
  .label:last-child {
    page-break-after: auto;
    break-after: auto;
  }`
    bodyHtml = expandedInners.map((inner) => `<div class="label">${inner}</div>`).join('\n')
  } else {
    const { columns, rows, marginTopMm, marginLeftMm, columnGapMm } = size.sheet
    const perPage = columns * rows
    const rawStart =
      input.startAt !== undefined && Number.isFinite(input.startAt) ? Math.trunc(input.startAt) : 1
    const clampedStartAt = Math.min(perPage, Math.max(1, rawStart))
    const offset = clampedStartAt - 1
    pageCount = Math.ceil((offset + labelCount) / perPage)

    pageCss = `@page {
    size: 210mm 297mm;
    margin: 0;
  }
  .page {
    position: relative;
    width: 210mm;
    height: 297mm;
    overflow: hidden;
    box-sizing: border-box;
    background: #ffffff;
    page-break-after: always;
    break-after: page;
  }
  .page:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  .label {
    position: absolute;
  }`

    const pages: string[][] = Array.from({ length: pageCount }, () => [])
    for (let k = 0; k < expandedInners.length; k++) {
      const slot = offset + k
      const pageIndex = Math.floor(slot / perPage)
      const slotOnPage = slot % perPage
      const row = Math.floor(slotOnPage / columns)
      const col = slotOnPage % columns
      const leftMm = marginLeftMm + col * (size.widthMm + columnGapMm)
      const topMm = marginTopMm + row * size.heightMm
      const inner = expandedInners[k] ?? ''
      pages[pageIndex]?.push(
        `<div class="label" style="left:${fmtMm(leftMm)}mm;top:${fmtMm(topMm)}mm;">${inner}</div>`
      )
    }

    bodyHtml = pages
      .map((itemsHtml) => `<div class="page">\n${itemsHtml.join('\n')}\n</div>`)
      .join('\n')
  }

  const titleCss =
    size.id === 'roll-100x50'
      ? `display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    text-overflow: ellipsis;`
      : `white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;`

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Labels - ${escapeHtml(input.storeName)}</title>
<style>
  ${pageCss}
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #000000;
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  }
  .label {
    box-sizing: border-box;
    width: ${fmtMm(size.widthMm)}mm;
    height: ${fmtMm(size.heightMm)}mm;
    padding: ${fmtMm(metrics.paddingMm)}mm;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    text-align: center;
    background: #ffffff;
    color: #000000;
  }
  .info {
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }
  .store {
    font-size: ${metrics.storePt}pt;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .title {
    font-size: ${metrics.titlePt}pt;
    font-weight: 700;
    line-height: 1.15;
    margin-top: 0.3mm;
    ${titleCss}
  }
  .prices {
    margin-top: 0.4mm;
    display: flex;
    align-items: baseline;
    justify-content: center;
    gap: 1.5mm;
    white-space: nowrap;
  }
  .price {
    font-size: ${metrics.pricePt}pt;
    font-weight: 800;
    line-height: 1.1;
  }
  .mrp {
    font-size: ${metrics.mrpPt}pt;
    text-decoration: line-through;
  }
  .mrp-only {
    margin-top: 0.4mm;
    font-size: ${metrics.titlePt}pt;
    font-weight: 700;
    line-height: 1.1;
  }
  .unit {
    font-size: ${metrics.mrpPt}pt;
  }
  .meta {
    font-size: ${metrics.metaPt}pt;
    margin-top: 0.3mm;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .barcode {
    flex: none;
    margin-top: 0.4mm;
  }
  .code {
    flex: none;
    font-family: "Consolas", "Courier New", monospace;
    font-size: ${metrics.codePt}pt;
    letter-spacing: 0.06em;
    line-height: 1.1;
    margin-top: 0.2mm;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`

  if (firstContent === null) {
    throw new RangeError('Choose at least one label')
  }

  return {
    html,
    labelCount,
    pageCount,
    warnings,
    first: firstContent
  }
}
