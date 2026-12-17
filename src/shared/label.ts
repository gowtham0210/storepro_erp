/**
 * Code-128 barcodes for labels (M24-03), as inline SVG so they print sharply on any printer
 * without a barcode font. The label layouts are in labelSheet.ts. Pure and dependency-free.
 */
export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/**
 * Code-128 Set B bar patterns (values 0..106). Each entry is a 6-digit string
 * of bar/space module widths summing to 11 modules (stop code 106 has 7 bars = 13 modules).
 */
export const CODE128_PATTERNS: readonly string[] = [
  '212222',
  '222122',
  '222221',
  '121223',
  '121322',
  '131222',
  '122213',
  '122312',
  '132212',
  '221213',
  '221312',
  '231212',
  '112232',
  '122132',
  '122231',
  '113222',
  '123122',
  '123221',
  '223211',
  '221132',
  '221231',
  '213212',
  '223112',
  '312131',
  '311222',
  '321122',
  '321221',
  '312212',
  '322112',
  '322211',
  '212123',
  '212321',
  '232121',
  '111323',
  '131123',
  '131321',
  '112313',
  '132113',
  '132311',
  '211313',
  '231113',
  '231311',
  '112133',
  '112331',
  '132131',
  '113123',
  '113321',
  '133121',
  '313121',
  '211331',
  '231131',
  '213113',
  '213311',
  '213131',
  '311123',
  '311321',
  '331121',
  '312113',
  '312311',
  '332111',
  '314111',
  '221411',
  '431111',
  '111224',
  '111422',
  '121124',
  '121421',
  '141122',
  '141221',
  '112214',
  '112412',
  '122114',
  '122411',
  '142112',
  '142211',
  '241211',
  '221114',
  '413111',
  '241112',
  '134111',
  '111242',
  '121142',
  '121241',
  '114212',
  '124112',
  '124211',
  '411212',
  '421112',
  '421211',
  '212141',
  '214121',
  '412121',
  '111143',
  '111341',
  '131141',
  '114113',
  '114311',
  '411113',
  '411311',
  '113141',
  '114131',
  '311141',
  '411131',
  '211412',
  '211214',
  '211232',
  '2331112'
]

function isDigitChar(ch: string): boolean {
  return ch >= '0' && ch <= '9'
}

function countDigitsFrom(text: string, start: number): number {
  let count = 0
  while (start + count < text.length && isDigitChar(text.charAt(start + count))) {
    count++
  }
  return count
}

/**
 * Encodes a printable ASCII string into the shortest common Code-128 (Set B / Set C)
 * symbol sequence including start, modulo-103 checksum, and stop codes.
 */
export function encodeCode128(value: string): { codes: number[]; modules: number } {
  const clean = value.trim().replace(/[^\x20-\x7e]/g, '') || 'ITEM'
  const leadingDigits = countDigitsFrom(clean, 0)
  let inSetC =
    leadingDigits >= 4 ||
    (leadingDigits === clean.length && clean.length >= 2 && clean.length % 2 === 0)

  const startCode = inSetC ? 105 : 104
  const codes: number[] = [startCode]
  let checksum = startCode

  const pushCode = (code: number): void => {
    checksum += code * codes.length
    codes.push(code)
  }

  let i = 0
  while (i < clean.length) {
    if (inSetC) {
      if (
        i + 1 < clean.length &&
        isDigitChar(clean.charAt(i)) &&
        isDigitChar(clean.charAt(i + 1))
      ) {
        pushCode(Number(clean.slice(i, i + 2)))
        i += 2
      } else {
        pushCode(100)
        inSetC = false
      }
    } else {
      const run = countDigitsFrom(clean, i)
      const atEnd = i + run === clean.length
      if (run % 2 === 0 && (run >= 6 || (atEnd && run >= 4))) {
        pushCode(99)
        inSetC = true
      } else {
        pushCode(clean.charCodeAt(i) - 32)
        i++
      }
    }
  }

  codes.push(checksum % 103)
  codes.push(106)

  let modules = 0
  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code] ?? '212222'
    for (let j = 0; j < pattern.length; j++) {
      modules += pattern.charCodeAt(j) - 48
    }
  }

  return { codes, modules }
}

/**
 * Renders a width-filling compact inline Code-128 SVG using Set B/C encoding
 * with 10 quiet modules on each side and explicit physical height in mm.
 */
export function renderCode128Compact(value: string, heightMm: number): string {
  const clean = value.trim().replace(/[^\x20-\x7e]/g, '') || 'ITEM'
  const { codes, modules } = encodeCode128(clean)

  let x = 10
  const rects: string[] = []
  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code] ?? '212222'
    for (let i = 0; i < pattern.length; i++) {
      const width = pattern.charCodeAt(i) - 48
      if (i % 2 === 0) {
        rects.push(`<rect x="${x}" y="0" width="${width}" height="10" fill="#000" />`)
      }
      x += width
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${modules + 20} 10" preserveAspectRatio="none" shape-rendering="crispEdges" role="img" aria-label="Barcode ${escapeHtml(clean)}" style="display:block;width:100%;height:${heightMm}mm">${rects.join('')}</svg>`
}
