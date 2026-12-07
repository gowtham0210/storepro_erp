import { describe, expect, it } from 'vitest'
import { AppError } from '@shared/ipc/errors'
import {
  buildReceiptSerials,
  imeiWarningsFrom,
  parseSerialText,
  serialErrorsByLine
} from './serialEntry'

describe('parseSerialText', () => {
  it('takes one device per line and ignores blank lines', () => {
    expect(parseSerialText('SN-1\n\n  SN-2  \r\nSN-3\n')).toEqual([
      { serialPrimary: 'SN-1' },
      { serialPrimary: 'SN-2' },
      { serialPrimary: 'SN-3' }
    ])
  })

  it('reads two IMEI numbers on a line as a Dual-SIM phone', () => {
    expect(
      parseSerialText('356938035643809, 490154203237518\n356938035643817;490154203237526')
    ).toEqual([
      { serialPrimary: '356938035643809', serialSecondary: '490154203237518' },
      { serialPrimary: '356938035643817', serialSecondary: '490154203237526' }
    ])
  })

  it('keeps spaces inside an IMEI typed in groups', () => {
    expect(parseSerialText('35 6938 0356 43809')).toEqual([{ serialPrimary: '35 6938 0356 43809' }])
  })

  it('treats a lone dash as a device with no serial number', () => {
    expect(parseSerialText('SN-1\n-')).toEqual([{ serialPrimary: 'SN-1' }, { serialPrimary: null }])
  })

  it('keeps a line with too many parts whole, so it is refused and never dropped', () => {
    expect(parseSerialText('A,B,C')).toEqual([{ serialPrimary: 'A,B,C' }])
  })

  it('has no entries for empty text', () => {
    expect(parseSerialText('  \n ')).toEqual([])
  })
})

describe('buildReceiptSerials', () => {
  it('sends nothing when no line carries serials', () => {
    expect(buildReceiptSerials({}, [], { placeholderReason: '', confirmImeiWarnings: false })).toBe(
      undefined
    )
  })

  it('builds the lines, with the reason only when a device has no serial', () => {
    const options = { placeholderReason: ' no list ', confirmImeiWarnings: true }
    expect(buildReceiptSerials({ 2: 'SN-1\nSN-2' }, [2], options)).toEqual({
      lines: [{ lineNumber: 2, entries: [{ serialPrimary: 'SN-1' }, { serialPrimary: 'SN-2' }] }],
      confirmImeiWarnings: true
    })
    expect(buildReceiptSerials({ 1: 'SN-1\n-' }, [1], options)).toMatchObject({
      placeholderReason: 'no list'
    })
  })
})

describe('reading a refused save', () => {
  it('finds the first problem for each receipt line', () => {
    const failure = new AppError('VALIDATION_FAILED', 'bad', [
      { path: 'serials.lines.2.entries.1.serialPrimary', message: 'SN-1 is already in StorePro' },
      { path: 'serials.lines.2.entries', message: 'second one' },
      { path: 'serials.lines.1', message: 'Phone X: enter the serial number' },
      { path: 'supplierId', message: 'Choose a supplier' }
    ])
    expect(serialErrorsByLine(failure)).toEqual({
      1: 'Phone X: enter the serial number',
      2: 'SN-1 is already in StorePro'
    })
    expect(serialErrorsByLine(new Error('x'))).toEqual({})
  })

  it('finds IMEI warnings that need a confirmation', () => {
    const failure = new AppError('CONFLICT', 'check', {
      requiresConfirmation: true,
      warnings: ['356938035643808 does not pass the IMEI check digit test']
    })
    expect(imeiWarningsFrom(failure)).toEqual([
      '356938035643808 does not pass the IMEI check digit test'
    ])
    expect(imeiWarningsFrom(new AppError('CONFLICT', 'other'))).toBeNull()
  })
})
