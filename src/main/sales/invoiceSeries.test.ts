import { beforeEach, describe, expect, it } from 'vitest'
import {
  financialYearOf,
  formatInvoiceNumber,
  invoiceNumberLength,
  invoiceSeriesInputSchema,
  seriesLengthProblem
} from '@shared/invoiceSeries'
import { TEST_STORE } from '@shared/test/stores'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

const DAY_MS = 24 * 60 * 60 * 1000

describe('financial year and number format (M13-07)', () => {
  it('starts the financial year on 1 April', () => {
    expect(financialYearOf('2026-03-31')).toBe('25-26')
    expect(financialYearOf('2026-04-01')).toBe('26-27')
    expect(financialYearOf('2026-12-15')).toBe('26-27')
    expect(financialYearOf('2027-03-31')).toBe('26-27')
  })

  it('prints the year only for a series that restarts each year', () => {
    expect(formatInvoiceNumber('INV', 7, 6, null)).toBe('INV000007')
    expect(formatInvoiceNumber('EXP', 7, 6, '26-27')).toBe('EXP26-27-000007')
  })

  it('takes a short prefix of letters and numbers, in capitals', () => {
    const parse = (prefix: string) =>
      invoiceSeriesInputSchema.safeParse({ prefix, resetsYearly: false, active: true })
    expect(parse(' exp ').success && parse(' exp ').data?.prefix).toBe('EXP')
    expect(parse('').success).toBe(false)
    expect(parse('TOO-LONG-PREFIX').success).toBe(false)
    expect(parse('A/B').success).toBe(false)
  })

  it('checks the 16-character GST invoice number limit', () => {
    expect(invoiceNumberLength('SALES', 6, true)).toBe(17)
    expect(invoiceNumberLength('SALE', 6, true)).toBe(16)
    expect(invoiceNumberLength('LONGNAME', 6, false)).toBe(14)

    expect(seriesLengthProblem('SALES', 6, true)).toBe(
      'GST allows at most 16 characters in an invoice number, and SALES26-27-000001 has 17. Use a prefix of at most 4 characters.'
    )
    expect(seriesLengthProblem('SALE', 6, true)).toBeNull()
    expect(seriesLengthProblem('LONGNAME', 6, false)).toBeNull()
  })
})

describe('Invoice number series (M13-07)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number
  let cash: number
  let keys = 0

  const sell = (seriesId?: number | null) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `s-${++keys}`,
      ...(seriesId === undefined ? {} : { seriesId }),
      lines: [{ variantId, quantityMilli: 1_000, unitPriceMinor: 100_00 }],
      payments: [{ paymentMethodId: cash, amountMinor: 100_00, tenderedMinor: 100_00 }]
    })
  const add = (prefix: string, resetsYearly = false) =>
    bed.salesService
      .saveSeries(bed.actor(), { prefix, resetsYearly, active: true })
      .find((s) => s.prefix === prefix)!

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    variantId = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 18%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sellingPriceMinor: 100_00, mrpMinor: null })]
    }).variants[0]!.variantId
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
  })

  it('lists only the standard series until another is added', () => {
    const list = bed.salesService.listSeries()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ seriesId: null, isStandard: true, resetsYearly: false })
    expect(list[0]!.nextNumberText).toMatch(/000001$/)
  })

  it('numbers each series on its own', () => {
    const exp = add('EXP')
    const a = sell()
    const b = sell(exp.seriesId)
    const c = sell(exp.seriesId)
    const d = sell(null)
    expect(a.invoiceNumber.endsWith('000001')).toBe(true)
    expect(b.invoiceNumber).toBe('EXP000001')
    expect(c.invoiceNumber).toBe('EXP000002')
    expect(d.invoiceNumber.endsWith('000002')).toBe(true)
    expect(bed.salesService.listSeries().find((s) => s.prefix === 'EXP')!.nextNumberText).toBe(
      'EXP000003'
    )
  })

  it('refuses a prefix already in use, and a series that is switched off', async () => {
    const exp = add('EXP')
    await expect(
      rejection(() =>
        bed.salesService.saveSeries(bed.actor(), {
          prefix: 'EXP',
          resetsYearly: false,
          active: true
        })
      )
    ).resolves.toBeTruthy()
    bed.salesService.saveSeries(bed.actor(), {
      seriesId: exp.seriesId!,
      prefix: 'EXP',
      resetsYearly: false,
      active: false
    })
    await expect(rejection(() => sell(exp.seriesId))).resolves.toBeTruthy()
  })

  it('does not let the prefix change once a bill carries it', async () => {
    const exp = add('EXP')
    sell(exp.seriesId)
    await expect(
      rejection(() =>
        bed.salesService.saveSeries(bed.actor(), {
          seriesId: exp.seriesId!,
          prefix: 'EXPORT',
          resetsYearly: false,
          active: true
        })
      )
    ).resolves.toBeTruthy()
  })

  it('starts again at 1 in a new financial year, with the year in the number', () => {
    const yearly = add('EXP', true)
    const first = sell(yearly.seriesId)
    const second = sell(yearly.seriesId)
    const fy = financialYearOf(new Date(bed.clock.now()).toISOString().slice(0, 10))
    expect(first.invoiceNumber).toBe(`EXP${fy}-000001`)
    expect(second.invoiceNumber).toBe(`EXP${fy}-000002`)

    bed.clock.time += 366 * DAY_MS
    const next = sell(yearly.seriesId)
    expect(next.invoiceNumber).not.toBe(`EXP${fy}-000003`)
    expect(next.invoiceNumber.endsWith('-000001')).toBe(true)
  })

  it('can restart the standard series each year too, and records the change in the audit log', () => {
    const before = sell()
    bed.salesService.setStandardResetsYearly(bed.actor(), true)
    const during = sell()
    expect(before.invoiceNumber).toMatch(/^[A-Z]+000001$/)
    expect(during.invoiceNumber).toMatch(/^[A-Z]+\d\d-\d\d-000001$/)
    bed.clock.time += 366 * DAY_MS
    expect(sell().invoiceNumber).toMatch(/-000001$/)
    expect(bed.audit().some((e) => e.action === 'invoice_series.changed')).toBe(true)
  })

  it('refuses a new or updated series that passes 16 characters under GST', async () => {
    const tooLongErr = await rejection(() =>
      bed.salesService.saveSeries(bed.actor(), {
        prefix: 'SALES',
        resetsYearly: true,
        active: true
      })
    )
    expect(tooLongErr.code).toBe('VALIDATION_FAILED')
    expect(tooLongErr.details).toEqual([
      {
        path: 'prefix',
        message:
          'GST allows at most 16 characters in an invoice number, and SALES26-27-000001 has 17. Use a prefix of at most 4 characters.'
      }
    ])
    expect(bed.salesService.listSeries().some((s) => s.prefix === 'SALES')).toBe(false)

    const sale = add('SALE', true)
    expect(sale.nextNumberText).toHaveLength(16)
    expect(sale.tooLongForGst).toBe(false)

    const sales = add('SALES', false)
    expect(sales.nextNumberText).toBe('SALES000001')

    const restartErr = await rejection(() =>
      bed.salesService.saveSeries(bed.actor(), {
        seriesId: sales.seriesId!,
        prefix: 'SALES',
        resetsYearly: true,
        active: true
      })
    )
    expect(restartErr.code).toBe('VALIDATION_FAILED')
    expect(restartErr.details).toEqual([
      {
        path: 'prefix',
        message:
          'GST allows at most 16 characters in an invoice number, and SALES26-27-000001 has 17. Use a prefix of at most 4 characters.'
      }
    ])
  })

  it('keeps billing working on a pre-existing long series, marks it, lets it be saved or switched off, and refuses switching it back on', async () => {
    const now = bed.clock.now()
    const seriesId = Number(
      bed.db.run(
        `INSERT INTO invoice_series (prefix, resets_yearly, active, created_at, updated_at)
         VALUES ('SALES', 1, 1, ?, ?)`,
        [now, now]
      ).lastInsertRowid
    )

    const listed = bed.salesService.listSeries()
    expect(listed.find((s) => s.prefix === 'INV')?.tooLongForGst).toBe(false)
    expect(listed.find((s) => s.seriesId === seriesId)?.tooLongForGst).toBe(true)

    const billed = sell(seriesId)
    expect(billed.invoiceNumber).toHaveLength(17)
    expect(billed.invoiceNumber).toMatch(/^SALES\d\d-\d\d-000001$/)

    const unchanged = bed.salesService.saveSeries(bed.actor(), {
      seriesId,
      prefix: 'SALES',
      resetsYearly: true,
      active: true
    })
    expect(unchanged.find((s) => s.seriesId === seriesId)).toMatchObject({
      active: true,
      resetsYearly: true,
      tooLongForGst: true
    })

    const off = bed.salesService.saveSeries(bed.actor(), {
      seriesId,
      prefix: 'SALES',
      resetsYearly: true,
      active: false
    })
    expect(off.find((s) => s.seriesId === seriesId)?.active).toBe(false)

    const onErr = await rejection(() =>
      bed.salesService.saveSeries(bed.actor(), {
        seriesId,
        prefix: 'SALES',
        resetsYearly: true,
        active: true
      })
    )
    expect(onErr.code).toBe('VALIDATION_FAILED')
    expect(onErr.details).toEqual([
      {
        path: 'prefix',
        message:
          'GST allows at most 16 characters in an invoice number, and SALES26-27-000001 has 17. Use a prefix of at most 4 characters.'
      }
    ])
  })

  it('lets a pre-existing long series stop restarting each year and clears tooLongForGst', () => {
    const now = bed.clock.now()
    const seriesId = Number(
      bed.db.run(
        `INSERT INTO invoice_series (prefix, resets_yearly, active, created_at, updated_at)
         VALUES ('SALES', 1, 1, ?, ?)`,
        [now, now]
      ).lastInsertRowid
    )

    const stopped = bed.salesService.saveSeries(bed.actor(), {
      seriesId,
      prefix: 'SALES',
      resetsYearly: false,
      active: true
    })
    expect(stopped.find((s) => s.seriesId === seriesId)).toMatchObject({
      resetsYearly: false,
      active: true,
      tooLongForGst: false,
      nextNumberText: 'SALES000001'
    })
  })

  it('refuses restarting the standard series yearly when its prefix is too long, and allows turning restart off', async () => {
    const enabled = bed.salesService.setStandardResetsYearly(bed.actor(), true)
    expect(enabled.find((s) => s.isStandard)).toMatchObject({
      resetsYearly: true,
      tooLongForGst: false
    })
    const disabled = bed.salesService.setStandardResetsYearly(bed.actor(), false)
    expect(disabled.find((s) => s.isStandard)?.resetsYearly).toBe(false)

    bed.storeService.update(bed.actor(), { ...TEST_STORE, invoicePrefix: 'SALES' })
    const err = await rejection(() => bed.salesService.setStandardResetsYearly(bed.actor(), true))
    expect(err.code).toBe('VALIDATION_FAILED')
    expect(err.details).toEqual([
      {
        path: 'resetsYearly',
        message:
          'GST allows at most 16 characters in an invoice number, and SALES26-27-000001 has 17. Use a prefix of at most 4 characters.'
      }
    ])
    expect(bed.salesService.listSeries().find((s) => s.isStandard)?.resetsYearly).toBe(false)

    bed.sales.setStandardResetsYearly(true)
    expect(bed.salesService.listSeries().find((s) => s.isStandard)?.tooLongForGst).toBe(true)
    const turnedOff = bed.salesService.setStandardResetsYearly(bed.actor(), false)
    expect(turnedOff.find((s) => s.isStandard)).toMatchObject({
      resetsYearly: false,
      tooLongForGst: false
    })
  })
})

describe('Invoice number series without GST (M13-07)', () => {
  const getDb = useMigratedDb()

  it('accepts numbers longer than 16 characters and does not mark them tooLongForGst', async () => {
    const bed = await setUpStore(getDb(), { ...TEST_STORE, taxRegistrationNumber: null })
    const saved = bed.salesService.saveSeries(bed.actor(), {
      prefix: 'SALES',
      resetsYearly: true,
      active: true
    })
    const sales = saved.find((s) => s.prefix === 'SALES')
    expect(sales).toMatchObject({
      prefix: 'SALES',
      resetsYearly: true,
      active: true,
      tooLongForGst: false
    })
    expect(sales?.nextNumberText).toMatch(/^SALES\d\d-\d\d-000001$/)
  })
})
