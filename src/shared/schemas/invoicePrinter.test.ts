import { describe, expect, it } from 'vitest'
import { invoicePrinterConfigSchema } from './printing'

const OFF = {
  enabled: false,
  printerName: null,
  paperSize: 'A4',
  onlyPrinter: false,
  autoPrintAfterCheckout: 'none'
}

describe('invoice printer setting (A4-02)', () => {
  it('accepts the setting switched off with no printer', () => {
    expect(invoicePrinterConfigSchema.parse(OFF)).toEqual(OFF)
  })

  it('accepts A4 invoices switched on with a printer chosen', () => {
    const on = { ...OFF, enabled: true, printerName: 'HP LaserJet' }
    expect(invoicePrinterConfigSchema.parse(on)).toEqual(on)
  })

  it('refuses to switch on without a printer, and says why', () => {
    const result = invoicePrinterConfigSchema.safeParse({ ...OFF, enabled: true })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toBe(
      'Choose the invoice printer before you switch A4 invoices on'
    )
  })

  it('treats a blank printer name as no printer', () => {
    const result = invoicePrinterConfigSchema.safeParse({
      ...OFF,
      enabled: true,
      printerName: '   '
    })
    expect(result.success).toBe(false)
    expect(invoicePrinterConfigSchema.parse({ ...OFF, printerName: '  ' }).printerName).toBeNull()
  })

  it('refuses "only printer" while A4 invoices are off', () => {
    const result = invoicePrinterConfigSchema.safeParse({ ...OFF, onlyPrinter: true })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toBe(
      'Switch A4 invoices on before you make this the only printer'
    )
  })

  it('always prints the invoice at checkout when it is the only printer', () => {
    const saved = invoicePrinterConfigSchema.parse({
      ...OFF,
      enabled: true,
      printerName: 'HP LaserJet',
      onlyPrinter: true,
      autoPrintAfterCheckout: 'none'
    })
    expect(saved.autoPrintAfterCheckout).toBe('invoice')
  })

  it('keeps the checkout choice when it is not the only printer', () => {
    const saved = invoicePrinterConfigSchema.parse({
      ...OFF,
      enabled: true,
      printerName: 'HP LaserJet',
      autoPrintAfterCheckout: 'invoice'
    })
    expect(saved.onlyPrinter).toBe(false)
    expect(saved.autoPrintAfterCheckout).toBe('invoice')
  })

  it('refuses any paper size other than A4', () => {
    expect(invoicePrinterConfigSchema.safeParse({ ...OFF, paperSize: 'A5' }).success).toBe(false)
    expect(invoicePrinterConfigSchema.safeParse({ ...OFF, paperSize: 80 }).success).toBe(false)
  })
})
