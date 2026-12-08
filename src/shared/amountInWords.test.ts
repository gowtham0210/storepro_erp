import { describe, expect, it } from 'vitest'
import { amountInWords, numberToWords, type NumberingSystem } from './amountInWords'

const INR = { currencyCode: 'INR', minorUnits: 2 }
const USD = { currencyCode: 'USD', minorUnits: 2 }
const AED = { currencyCode: 'AED', minorUnits: 2 }

describe('numbers in words (A4-03)', () => {
  it('writes the small numbers', () => {
    expect(numberToWords(0, 'indian')).toBe('Zero')
    expect(numberToWords(1, 'indian')).toBe('One')
    expect(numberToWords(13, 'indian')).toBe('Thirteen')
    expect(numberToWords(20, 'indian')).toBe('Twenty')
    expect(numberToWords(42, 'indian')).toBe('Forty-Two')
    expect(numberToWords(99, 'indian')).toBe('Ninety-Nine')
  })

  it('writes hundreds without an extra "and"', () => {
    expect(numberToWords(100, 'indian')).toBe('One Hundred')
    expect(numberToWords(101, 'indian')).toBe('One Hundred One')
    expect(numberToWords(123, 'indian')).toBe('One Hundred Twenty-Three')
    expect(numberToWords(999, 'indian')).toBe('Nine Hundred Ninety-Nine')
  })

  it('counts in thousand, lakh and crore the Indian way', () => {
    expect(numberToWords(1_000, 'indian')).toBe('One Thousand')
    expect(numberToWords(42_500, 'indian')).toBe('Forty-Two Thousand Five Hundred')
    expect(numberToWords(99_999, 'indian')).toBe('Ninety-Nine Thousand Nine Hundred Ninety-Nine')
    expect(numberToWords(100_000, 'indian')).toBe('One Lakh')
    expect(numberToWords(1_000_000, 'indian')).toBe('Ten Lakh')
    expect(numberToWords(10_000_000, 'indian')).toBe('One Crore')
    expect(numberToWords(123_456_789, 'indian')).toBe(
      'Twelve Crore Thirty-Four Lakh Fifty-Six Thousand Seven Hundred Eighty-Nine'
    )
  })

  it('skips groups that are empty', () => {
    expect(numberToWords(10_000_001, 'indian')).toBe('One Crore One')
    expect(numberToWords(100_100_000, 'indian')).toBe('Ten Crore One Lakh')
    expect(numberToWords(1_000_000_000, 'western')).toBe('One Billion')
    expect(numberToWords(1_000_001_000, 'western')).toBe('One Billion One Thousand')
  })

  it('keeps counting crore for very large numbers', () => {
    expect(numberToWords(1_000_000_000, 'indian')).toBe('One Hundred Crore')
    expect(numberToWords(1_000_000_000_000, 'indian')).toBe('One Lakh Crore')
    expect(numberToWords(100_000_000_000_000, 'indian')).toBe('One Crore Crore')
    expect(numberToWords(1_000_000_000_000_000, 'indian')).toBe('Ten Crore Crore')
  })

  it('counts in thousand, million and billion the Western way', () => {
    expect(numberToWords(1_000_000, 'western')).toBe('One Million')
    expect(numberToWords(1_234_567, 'western')).toBe(
      'One Million Two Hundred Thirty-Four Thousand Five Hundred Sixty-Seven'
    )
    expect(numberToWords(1_234_567_890, 'western')).toBe(
      'One Billion Two Hundred Thirty-Four Million Five Hundred Sixty-Seven Thousand Eight Hundred Ninety'
    )
    expect(numberToWords(2_000_000_000_000, 'western')).toBe('Two Trillion')
  })

  it('handles the largest whole number StorePro can store', () => {
    expect(() => numberToWords(Number.MAX_SAFE_INTEGER, 'indian')).not.toThrow()
    expect(() => numberToWords(Number.MAX_SAFE_INTEGER, 'western')).not.toThrow()
  })

  it('refuses a negative, fractional or unsafe number', () => {
    expect(() => numberToWords(-1, 'indian')).toThrow(RangeError)
    expect(() => numberToWords(1.5, 'indian')).toThrow(RangeError)
    expect(() => numberToWords(Number.MAX_SAFE_INTEGER + 1, 'western')).toThrow(RangeError)
    expect(() => numberToWords(Number.NaN, 'western')).toThrow(RangeError)
  })
})

/** Reads the words back into a number, so the writer can be checked a second way. */
function readBack(text: string, system: NumberingSystem): number {
  const small = new Map<string, number>()
  const names = [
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
  names.forEach((name, value) => small.set(name, value))
  ;['Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'].forEach(
    (name, i) => small.set(name, (i + 2) * 10)
  )
  const scales =
    system === 'indian'
      ? new Map([
          ['Thousand', 1_000],
          ['Lakh', 100_000],
          ['Crore', 10_000_000]
        ])
      : new Map([
          ['Thousand', 1_000],
          ['Million', 1_000_000],
          ['Billion', 1_000_000_000],
          ['Trillion', 1_000_000_000_000]
        ])
  let total = 0
  let current = 0
  for (const word of text.split(/[ -]/)) {
    if (small.has(word)) current += small.get(word)!
    else if (word === 'Hundred') current *= 100
    else if (scales.has(word)) {
      total += current * scales.get(word)!
      current = 0
    } else throw new Error(`Unknown word "${word}" in "${text}"`)
  }
  return total + current
}

describe('numbers in words, read back (A4-03)', () => {
  function numbersToTry(limit: number): number[] {
    const picked = new Set<number>()
    for (let n = 0; n <= 1200; n++) picked.add(n)
    for (let power = 1; power < String(limit).length; power++) {
      const base = 10 ** power
      for (const delta of [-1, 0, 1, 11, 99, 101, 999]) picked.add(base + delta)
    }
    // A fixed, repeatable spread of other numbers.
    let seed = 20261208
    for (let i = 0; i < 3000; i++) {
      seed = (seed * 1103515245 + 12345) % 2 ** 31
      picked.add(seed % limit)
    }
    return [...picked].filter((n) => n >= 0 && n < limit)
  }

  it('reads back every Indian number tried, up to 999 crore', () => {
    for (const n of numbersToTry(10_000_000_000)) {
      expect(readBack(numberToWords(n, 'indian'), 'indian'), String(n)).toBe(n)
    }
  })

  it('reads back every Western number tried, up to 999 trillion', () => {
    for (const n of numbersToTry(1_000_000_000_000_000)) {
      expect(readBack(numberToWords(n, 'western'), 'western'), String(n)).toBe(n)
    }
  })

  it('never leaves a stray space or hyphen', () => {
    for (const n of numbersToTry(10_000_000_000)) {
      const text = numberToWords(n, 'indian')
      expect(text).toBe(text.trim())
      expect(text).not.toMatch(/ {2}|-$|^-|- | -/)
    }
  })
})

describe('amounts in words, rupees (A4-03)', () => {
  it('writes the example from the plan', () => {
    expect(amountInWords(4_250_000, INR)).toBe('Rupees Forty-Two Thousand Five Hundred Only')
  })

  it('adds paise after the rupees', () => {
    expect(amountInWords(4_250_050, INR)).toBe(
      'Rupees Forty-Two Thousand Five Hundred and Fifty Paise Only'
    )
    expect(amountInWords(10_001, INR)).toBe('Rupees One Hundred and One Paisa Only')
    expect(amountInWords(12_345, INR)).toBe(
      'Rupees One Hundred Twenty-Three and Forty-Five Paise Only'
    )
  })

  it('writes an amount under one rupee as paise only', () => {
    expect(amountInWords(50, INR)).toBe('Fifty Paise Only')
    expect(amountInWords(1, INR)).toBe('One Paisa Only')
    expect(amountInWords(99, INR)).toBe('Ninety-Nine Paise Only')
  })

  it('writes zero and one rupee', () => {
    expect(amountInWords(0, INR)).toBe('Rupees Zero Only')
    expect(amountInWords(100, INR)).toBe('Rupees One Only')
  })

  it('uses lakh and crore for large bills', () => {
    expect(amountInWords(12_500_000, INR)).toBe('Rupees One Lakh Twenty-Five Thousand Only')
    expect(amountInWords(1_234_567_800, INR)).toBe(
      'Rupees One Crore Twenty-Three Lakh Forty-Five Thousand Six Hundred Seventy-Eight Only'
    )
  })

  it('starts a negative amount with "Minus"', () => {
    expect(amountInWords(-4_250_000, INR)).toBe('Minus Rupees Forty-Two Thousand Five Hundred Only')
    expect(amountInWords(-50, INR)).toBe('Minus Fifty Paise Only')
  })

  it('writes a typical phone bill', () => {
    // ₹89,999.00 for a phone, the kind of total an electronics store prints.
    expect(amountInWords(8_999_900, INR)).toBe(
      'Rupees Eighty-Nine Thousand Nine Hundred Ninety-Nine Only'
    )
  })

  it('handles the largest amount StorePro can store', () => {
    expect(() => amountInWords(Number.MAX_SAFE_INTEGER, INR)).not.toThrow()
  })

  it('refuses an amount that is not a whole number of minor units', () => {
    expect(() => amountInWords(10.5, INR)).toThrow(RangeError)
    expect(() => amountInWords(Number.NaN, INR)).toThrow(RangeError)
  })
})

describe('amounts in words, other currencies (A4-03)', () => {
  it('writes dollars and cents with the unit after the number', () => {
    expect(amountInWords(4250, USD)).toBe('Forty-Two Dollars and Fifty Cents Only')
    expect(amountInWords(100, USD)).toBe('One Dollar Only')
    expect(amountInWords(101, USD)).toBe('One Dollar and One Cent Only')
    expect(amountInWords(5, USD)).toBe('Five Cents Only')
    expect(amountInWords(0, USD)).toBe('Zero Dollars Only')
    expect(amountInWords(123_456_789, USD)).toBe(
      'One Million Two Hundred Thirty-Four Thousand Five Hundred Sixty-Seven Dollars and Eighty-Nine Cents Only'
    )
  })

  it('writes dirhams the Western way, with the currency first', () => {
    expect(amountInWords(4_250_000, AED)).toBe('Dirhams Forty-Two Thousand Five Hundred Only')
    expect(amountInWords(150, AED)).toBe('Dirhams One and Fifty Fils Only')
    expect(amountInWords(1_000_000_00, AED)).toBe('Dirhams One Million Only')
  })

  it('writes taka, Sri Lankan rupees and Nepali rupees in lakh and crore', () => {
    expect(amountInWords(10_000_000, { currencyCode: 'BDT', minorUnits: 2 })).toBe(
      'Taka One Lakh Only'
    )
    expect(amountInWords(10_000_050, { currencyCode: 'BDT', minorUnits: 2 })).toBe(
      'Taka One Lakh and Fifty Poisha Only'
    )
    expect(amountInWords(10_000_000, { currencyCode: 'LKR', minorUnits: 2 })).toBe(
      'Rupees One Lakh Only'
    )
    expect(amountInWords(10_000_001, { currencyCode: 'NPR', minorUnits: 2 })).toBe(
      'Rupees One Lakh and One Paisa Only'
    )
  })

  it('writes a currency it has no words for with its code', () => {
    const eur = { currencyCode: 'EUR', minorUnits: 2 }
    expect(amountInWords(4250, eur)).toBe('EUR Forty-Two and 50/100 Only')
    expect(amountInWords(4205, eur)).toBe('EUR Forty-Two and 05/100 Only')
    expect(amountInWords(4200, eur)).toBe('EUR Forty-Two Only')
    expect(amountInWords(-100, eur)).toBe('Minus EUR One Only')
  })

  it('copes with currencies that have no minor unit, or three', () => {
    expect(amountInWords(1250, { currencyCode: 'JPY', minorUnits: 0 })).toBe(
      'JPY One Thousand Two Hundred Fifty Only'
    )
    expect(amountInWords(1_500, { currencyCode: 'KWD', minorUnits: 3 })).toBe(
      'KWD One and 500/1000 Only'
    )
  })
})
