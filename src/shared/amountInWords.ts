/**
 * An amount written in words, for the foot of an invoice: "Rupees Forty-Two Thousand Five
 * Hundred Only" (A4-03).
 *
 * Pure and dependency-free. Amounts are whole minor units (paise for INR), as everywhere
 * else in StorePro, so no floating-point maths is involved. South Asian currencies use the
 * lakh and crore system; the others use thousand, million and billion.
 */
import { assertMinorUnits, type CurrencyFormat } from './money'

export type NumberingSystem = 'indian' | 'western'

const ONES = [
  'Zero',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen'
]

const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

/** Group sizes, largest first. The last group size is always the plain "thousand". */
const INDIAN_SCALES: readonly { value: number; word: string }[] = [
  { value: 10_000_000, word: 'Crore' },
  { value: 100_000, word: 'Lakh' },
  { value: 1_000, word: 'Thousand' }
]

const WESTERN_SCALES: readonly { value: number; word: string }[] = [
  { value: 1_000_000_000_000, word: 'Trillion' },
  { value: 1_000_000_000, word: 'Billion' },
  { value: 1_000_000, word: 'Million' },
  { value: 1_000, word: 'Thousand' }
]

/** A word from a list. The callers keep the index inside the list. */
function wordAt(list: readonly string[], index: number): string {
  return list[index] ?? ''
}

/** 1 to 99 as words, with a hyphen between tens and ones ("Forty-Two"). */
function belowHundred(n: number): string {
  if (n < 20) return wordAt(ONES, n)
  const tens = wordAt(TENS, Math.floor(n / 10))
  const ones = n % 10
  return ones === 0 ? tens : `${tens}-${wordAt(ONES, ones)}`
}

/** 1 to 999 as words ("One Hundred Twenty-Three"). */
function belowThousand(n: number): string {
  const hundreds = Math.floor(n / 100)
  const rest = n % 100
  const parts: string[] = []
  if (hundreds > 0) parts.push(`${wordAt(ONES, hundreds)} Hundred`)
  if (rest > 0) parts.push(belowHundred(rest))
  return parts.join(' ')
}

/**
 * A whole number as words. The largest group repeats as often as it needs to, so a hundred
 * crore is "One Hundred Crore" and a lakh crore is "One Lakh Crore".
 */
export function numberToWords(value: number, system: NumberingSystem): string {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Only whole numbers from 0 up can be written in words, got ${value}`)
  }
  if (value === 0) return wordAt(ONES, 0)
  const scales = system === 'indian' ? INDIAN_SCALES : WESTERN_SCALES
  const parts: string[] = []
  let rest = value
  for (const [index, scale] of scales.entries()) {
    if (rest < scale.value) continue
    const count = Math.floor(rest / scale.value)
    rest -= count * scale.value
    // The first (largest) group can be bigger than 999 and is spelled out the same way.
    parts.push(`${index === 0 ? numberToWords(count, system) : belowThousand(count)} ${scale.word}`)
  }
  if (rest > 0) parts.push(belowThousand(rest))
  return parts.join(' ')
}

interface CurrencyWords {
  /** Which numbering system the country counts in. */
  system: NumberingSystem
  /** `prefix`: "Rupees Forty-Two Only". `suffix`: "Forty-Two Dollars Only". */
  style: 'prefix' | 'suffix'
  major: { one: string; many: string }
  minor: { one: string; many: string }
}

const CURRENCY_WORDS: Record<string, CurrencyWords> = {
  INR: {
    system: 'indian',
    style: 'prefix',
    major: { one: 'Rupee', many: 'Rupees' },
    minor: { one: 'Paisa', many: 'Paise' }
  },
  BDT: {
    system: 'indian',
    style: 'prefix',
    major: { one: 'Taka', many: 'Taka' },
    minor: { one: 'Poisha', many: 'Poisha' }
  },
  LKR: {
    system: 'indian',
    style: 'prefix',
    major: { one: 'Rupee', many: 'Rupees' },
    minor: { one: 'Cent', many: 'Cents' }
  },
  NPR: {
    system: 'indian',
    style: 'prefix',
    major: { one: 'Rupee', many: 'Rupees' },
    minor: { one: 'Paisa', many: 'Paisa' }
  },
  AED: {
    system: 'western',
    style: 'prefix',
    major: { one: 'Dirham', many: 'Dirhams' },
    minor: { one: 'Fils', many: 'Fils' }
  },
  USD: {
    system: 'western',
    style: 'suffix',
    major: { one: 'Dollar', many: 'Dollars' },
    minor: { one: 'Cent', many: 'Cents' }
  }
}

/**
 * The total in words, for example:
 *
 * - `4250000` INR → "Rupees Forty-Two Thousand Five Hundred Only"
 * - `4250050` INR → "Rupees Forty-Two Thousand Five Hundred and Fifty Paise Only"
 * - `50` INR → "Fifty Paise Only"
 * - `4250` USD → "Forty-Two Dollars and Fifty Cents Only"
 *
 * A currency StorePro has no words for is written with its code and the minor part as a
 * fraction ("EUR Forty-Two and 50/100 Only"). A negative amount starts with "Minus".
 */
export function amountInWords(minor: number, currency: CurrencyFormat): string {
  assertMinorUnits(minor)
  const words = CURRENCY_WORDS[currency.currencyCode]
  const system = words?.system ?? 'western'
  const negative = minor < 0
  const absolute = Math.abs(minor)
  const factor = 10 ** currency.minorUnits
  const major = Math.floor(absolute / factor)
  const fraction = absolute % factor
  const majorWords = numberToWords(major, system)

  let text: string
  if (!words) {
    const fractionText =
      fraction > 0 ? ` and ${String(fraction).padStart(currency.minorUnits, '0')}/${factor}` : ''
    text = `${currency.currencyCode} ${majorWords}${fractionText}`
  } else {
    const fractionWords =
      fraction > 0
        ? `${numberToWords(fraction, system)} ${fraction === 1 ? words.minor.one : words.minor.many}`
        : null
    if (words.style === 'prefix') {
      // A lone fraction ("Fifty Paise Only") needs no "Rupees Zero" in front of it.
      text =
        major === 0 && fractionWords
          ? fractionWords
          : `${words.major.many} ${majorWords}${fractionWords ? ` and ${fractionWords}` : ''}`
    } else {
      const majorPart = `${majorWords} ${major === 1 ? words.major.one : words.major.many}`
      text =
        major === 0 && fractionWords
          ? fractionWords
          : `${majorPart}${fractionWords ? ` and ${fractionWords}` : ''}`
    }
  }
  return `${negative ? 'Minus ' : ''}${text} Only`
}
