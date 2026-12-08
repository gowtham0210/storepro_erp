/**
 * A4 page shell for bills and slips printed on a normal office printer (A4-02).
 *
 * Pure and dependency-free, like `receipt.ts`. Today it holds the page rules and the
 * printer test page. The invoice and the other A4 documents are built on it (A4-04).
 */

/** The paper an A4-style page is made for. A5 is a half sheet printed sideways. */
export type A4PaperSize = 'A4' | 'A5'

/** A4-17: A5 landscape in millimetres. */
export const A5_LANDSCAPE_WIDTH_MM = 210
export const A5_LANDSCAPE_HEIGHT_MM = 148

/**
 * Fits a finished page to the paper. Every document is written for A4; for A5 only the page
 * rule changes (A5 landscape has the same width, so the columns stay as they are), and a long
 * bill simply runs onto more half sheets.
 */
export function forPaperSize(html: string, paper: A4PaperSize): string {
  if (paper === 'A4') return html
  return html.replaceAll('size: A4;', 'size: A5 landscape;')
}

/** A4-16: the biggest logo file the shop can add, and how it is kept (a PNG or JPEG data URL). */
export const STORE_LOGO_MAX_BYTES = 150 * 1024
export const STORE_LOGO_MAX_CHARS = Math.ceil((STORE_LOGO_MAX_BYTES * 4) / 3) + 64
/** PNG and JPEG files begin with these characters once written in base64. */
const LOGO_DATA_URL =
  /^data:image\/(?:png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/)[A-Za-z0-9+/]*={0,2}$/

export function isStoreLogoDataUrl(text: string): boolean {
  return text.length <= STORE_LOGO_MAX_CHARS && LOGO_DATA_URL.test(text)
}

function logoCss(paper: A4PaperSize): string {
  // Half a sheet has little height, so its logo is smaller.
  const height = paper === 'A5' ? 14 : 20
  return `
  .store-logo { display: block; max-width: 55mm; max-height: ${height}mm; object-fit: contain; margin: 0 0 1.5mm 0; }
`
}

/**
 * A4-16: puts the shop's logo above the store name of a finished page. Every A4 document shows
 * its store name in a `store-name` block, so this reaches them all; a page without one (the
 * printer test page) is returned as it is. A value that is not a PNG or JPEG data URL is ignored,
 * so nothing but an image can be written into the page.
 */
export function withStoreLogo(
  html: string,
  logoDataUrl: string | null,
  paper: A4PaperSize = 'A4'
): string {
  if (logoDataUrl === null || !isStoreLogoDataUrl(logoDataUrl)) return html
  const anchor = '<div class="store-name">'
  if (!html.includes(anchor) || !html.includes('</style>')) return html
  return html
    .replace('</style>', () => `${logoCss(paper)}</style>`)
    .replace(anchor, () => `<img class="store-logo" src="${logoDataUrl}" alt="" />${anchor}`)
}

/** A4 in millimetres, and the margin every A4 document keeps. */
export const A4_WIDTH_MM = 210
export const A4_HEIGHT_MM = 297
export const A4_MARGIN_MM = 12
/** A little more room at the foot, for "Page 1 of 2". */
export const A4_BOTTOM_MARGIN_MM = 16

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** The text rules every A4 document shares. */
const A4_TEXT_CSS = `
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #000000;
    font-family: "Segoe UI", Arial, Helvetica, sans-serif;
    font-size: 10pt;
    line-height: 1.35;
  }
`

/** The page rules of a one-page A4 sheet, such as the printer test page. */
export const A4_PAGE_CSS = `
  @page { size: A4; margin: ${A4_MARGIN_MM}mm; }${A4_TEXT_CSS}`

/** Text safe to put inside a quoted CSS string. */
export function cssString(text: string): string {
  // A "<" is written as a CSS escape so a name can never close the <style> element it sits in.
  return text
    .replace(/[\\"]/g, (c) => `\\${c}`)
    .replace(/</g, '\\3c ')
    .replace(/[\r\n]+/g, ' ')
}

export interface A4DocumentInput {
  /** The browser title of the page. */
  title: string
  /** Printed at the foot of every page, left of "Page x of y", for example the invoice number. */
  pageLabel: string
  /** Rules for this document's own content. */
  css: string
  bodyHtml: string
}

/**
 * One A4 document as a single HTML page for the printer. Long content runs onto more pages:
 * every page gets the same margins and a "Page x of y" line at the foot (Electron's browser
 * supports page margin boxes), and `bodyHtml` decides what repeats or stays together.
 */
export function renderA4DocumentHtml(input: A4DocumentInput): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(input.title)}</title>
<style>
  @page {
    size: A4;
    margin: ${A4_MARGIN_MM}mm ${A4_MARGIN_MM}mm ${A4_BOTTOM_MARGIN_MM}mm ${A4_MARGIN_MM}mm;
    @bottom-left {
      content: "${cssString(input.pageLabel)}";
      font: 8pt "Segoe UI", Arial, Helvetica, sans-serif;
      color: #444444;
    }
    @bottom-right {
      content: "Page " counter(page) " of " counter(pages);
      font: 8pt "Segoe UI", Arial, Helvetica, sans-serif;
      color: #444444;
    }
  }${A4_TEXT_CSS}${input.css}
</style>
</head>
<body>
${input.bodyHtml}
</body>
</html>`
}

export interface A4TestPageInput {
  /** Left out means A4. */
  paper?: A4PaperSize
  storeName: string
  printerName: string
  printedAtText: string
}

/**
 * A page for checking the invoice printer: it names the printer and paper, and draws a
 * frame at the page margins and a 10 cm ruler, so a shop can see that nothing is cut off.
 */
export function renderA4TestPageHtml(input: A4TestPageInput): string {
  const paper = input.paper ?? 'A4'
  const heightMm = paper === 'A5' ? A5_LANDSCAPE_HEIGHT_MM : A4_HEIGHT_MM
  const paperText =
    paper === 'A5'
      ? `A5 sideways (${A5_LANDSCAPE_WIDTH_MM} × ${A5_LANDSCAPE_HEIGHT_MM} mm)`
      : `A4 (${A4_WIDTH_MM} × ${A4_HEIGHT_MM} mm)`
  return forPaperSize(
    `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Invoice printer test</title>
<style>
${A4_PAGE_CSS}
  .frame {
    box-sizing: border-box;
    width: ${A4_WIDTH_MM - 2 * A4_MARGIN_MM}mm;
    height: ${heightMm - 2 * A4_MARGIN_MM - 2}mm;
    border: 0.5mm solid #000000;
    padding: 8mm;
  }
  h1 { font-size: 16pt; margin: 0 0 4mm 0; }
  .store { font-size: 12pt; font-weight: 600; text-transform: uppercase; margin-bottom: 6mm; }
  dl { display: grid; grid-template-columns: 38mm 1fr; gap: 2mm 4mm; margin: 0 0 8mm 0; }
  dt { font-weight: 600; }
  dd { margin: 0; }
  .ruler { width: 100mm; height: 6mm; border: 0.3mm solid #000000; background:
    repeating-linear-gradient(90deg, #000000 0, #000000 0.3mm, transparent 0.3mm, transparent 10mm); }
  p { margin: 3mm 0; }
</style>
</head>
<body>
<div class="frame">
  <div class="store">${escapeHtml(input.storeName)}</div>
  <h1>*** INVOICE PRINTER TEST ***</h1>
  <dl>
    <dt>Paper</dt><dd>${paperText}</dd>
    <dt>Printer</dt><dd>${escapeHtml(input.printerName)}</dd>
    <dt>Printed at</dt><dd>${escapeHtml(input.printedAtText)}</dd>
  </dl>
  <p>The ruler below is 10 cm long. If it measures 10 cm, the page is printed at full size.</p>
  <div class="ruler"></div>
  <p>The black frame follows the page margin. If any side of the frame is cut off, check the printer's paper size and margins.</p>
  <p>Invoice printer is ready.</p>
</div>
</body>
</html>`,
    paper
  )
}
