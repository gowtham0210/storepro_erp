import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCsv } from '@shared/csv'
import { customerBalance } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore } from '../test/store'

const csv = (...lines: string[]): { csvText: string } => ({ csvText: lines.join('\n') })

const GOOD = csv(
  'Name,Mobile,Email,Opening Balance,Opening Balance Date,Allow Credit,Credit Limit',
  'Meena Stores,98400 12345,meena@example.com,"1,250.00",2026-10-01,yes,5000',
  'Ravi Kumar,9840098400,,-300,,no,',
  'Anand Traders,,,,,,'
)

describe('CustomerImportService: customers with opening balances from CSV (M17-17)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>

  const preview = (input: { csvText: string }) =>
    bed.customerImportService.preview(bed.actor(), input)
  const commit = (input: { csvText: string }) =>
    bed.customerImportService.commit(bed.actor(), input)
  const customerNamed = (name: string) =>
    bed.customerService.list(bed.actor(), { search: name }).items[0]!

  beforeEach(async () => {
    bed = await setUpStore(getDb())
  })

  it('offers a template that the importer reads back', () => {
    const template = bed.customerImportService.getTemplate(bed.actor())
    expect(template.filename).toBe('storepro-customers-template.csv')
    expect(template.columns.map((c) => c.header)).toEqual([
      'name',
      'phone',
      'email',
      'address',
      'gstin',
      'opening_balance',
      'opening_balance_date',
      'allow_credit',
      'credit_limit'
    ])
    bed.creditService.setSettings(bed.actor(), { defaultLimitMinor: 2_000_00, overdueDays: 30 })
    expect(preview({ csvText: template.csvText })).toMatchObject({ totalRows: 2, errorRowCount: 0 })
    expect(parseCsv(template.csvText).rows).toHaveLength(2)
  })

  it('previews every row, then imports them with credit and opening balances, all at once', () => {
    const shown = preview(GOOD)
    expect(shown).toMatchObject({
      totalRows: 3,
      validRowCount: 3,
      errorRowCount: 0,
      openingBalanceTotalMinor: 950_00
    })
    expect(
      shown.rows.map((r) => [
        r.rowNumber,
        r.name,
        r.phone,
        r.allowCredit,
        r.creditLimitMinor,
        r.openingBalanceMinor,
        r.openingBalanceDate
      ])
    ).toEqual([
      [2, 'Meena Stores', '9840012345', true, 5_000_00, 1_250_00, '2026-10-01'],
      [3, 'Ravi Kumar', '9840098400', false, null, -300_00, '2026-10-19'],
      [4, 'Anand Traders', null, false, null, null, null]
    ])
    expect(getDb().get('SELECT count(*) AS n FROM customers')).toEqual({ n: 0 })

    expect(commit(GOOD)).toEqual({ importedCount: 3, withOpeningBalance: 2, allowedCredit: 1 })
    const meena = customerNamed('Meena')
    expect(meena).toMatchObject({
      phone: '9840012345',
      email: 'meena@example.com',
      allowCredit: true,
      creditLimitMinor: 5_000_00,
      balanceMinor: 1_250_00
    })
    expect(customerBalance(getDb(), customerNamed('Ravi').customerId)).toBe(-300_00)
    expect(
      bed.creditService.getOpeningBalance(bed.actor(), { customerId: meena.customerId })
    ).toMatchObject({ amountMinor: 1_250_00, asOfDate: '2026-10-01' })
    expect(
      JSON.parse(
        bed.audit().findLast((e) => e.action === 'data.customers_imported')?.details ?? '{}'
      )
    ).toEqual({
      customers: 3,
      withOpeningBalance: 2,
      openingBalanceTotal: '₹950.00',
      allowedCredit: 1
    })
  })

  it('shows every problem, and imports nothing while any row is wrong', async () => {
    bed.customerService.create(bed.actor(), {
      name: 'Existing',
      phone: '9840012345',
      email: null,
      address: null,
      taxRegistrationNumber: null
    })
    const bad = csv(
      'name,phone,opening_balance,opening_balance_date,allow_credit,credit_limit',
      ',123,abc,,maybe,0',
      'Meena Stores,9840012345,100,2026-12-01,yes,',
      'Ravi,9840098400,,2026-10-01,,',
      'Ravi Again,9840098400,0,,,'
    )
    const shown = preview(bad)
    expect(shown).toMatchObject({ totalRows: 4, validRowCount: 0, errorRowCount: 4 })
    expect(shown.rows.map((r) => r.issues.map((i) => `${i.field}: ${i.message}`))).toEqual([
      [
        'name: Enter the customer name',
        'phone: Enter a phone number with 7 to 15 digits',
        'opening_balance: Enter an amount, like 1250.00',
        'allow_credit: Enter yes or no',
        'credit_limit: Enter a limit above zero'
      ],
      [
        'phone: Existing already has this phone number',
        "opening_balance_date: The date can't be in the future",
        'credit_limit: Enter a limit, or set a default limit for the store in Settings first'
      ],
      ['opening_balance_date: There is no opening balance for this date'],
      [
        'phone: Row 4 has the same phone number',
        'opening_balance: Leave it empty for no opening balance'
      ]
    ])
    const refused = await rejection(() => commit(bad))
    expect(refused.message).toContain('4 of 4 row(s) have errors')
    expect(getDb().get('SELECT count(*) AS n FROM customers')).toEqual({ n: 1 })
  })

  it('needs a name column, and rows', async () => {
    expect((await rejection(() => preview(csv('phone', '9840012345')))).message).toContain(
      'needs a "name" column'
    )
    expect(await rejection(() => commit(csv('name')))).toMatchObject({
      message: 'The CSV file has no customer rows to import.'
    })
  })

  it('saves nothing when the audit entry cannot be written', () => {
    vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(() => commit(GOOD)).toThrow('disk full')
    expect(getDb().get('SELECT count(*) AS n FROM customers')).toEqual({ n: 0 })
    expect(getDb().get('SELECT count(*) AS n FROM customer_credit_entries')).toEqual({ n: 0 })
  })

  it('is for administrators: it needs data.import and credit.override', async () => {
    const ipc = createRealIpc(bed)
    await bed.signInAs('manager')
    expect(await ipc.send('import:customers-preview', GOOD)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' }
    })
  })
})
