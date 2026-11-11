import { parseCsv, toCsv } from '@shared/csv'
import type {
  CustomerImportCommitResult,
  CustomerImportInput,
  CustomerImportPreview,
  CustomerImportRowPreview,
  ProductImportRowIssue,
  ProductImportTemplate
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { formatMoney, parseMoney, type CurrencyFormat } from '@shared/money'
import { MAX_CREDIT_LIMIT_MINOR } from '@shared/schemas/credit'
import { customerInputSchema } from '@shared/schemas/customers'
import { businessDateOf, isBusinessDate, startOfBusinessDay } from '@shared/storeTime'
import type { AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import type { CreditSettingsRepository } from '../credit/creditSettingsRepository'
import type { CustomerLedgerRepository } from '../credit/customerLedgerRepository'
import type { Database } from '../db/database'
import type { Clock } from '../lib/clock'
import type { CustomerRepository } from './customerRepository'

export interface CustomerImportServiceDeps {
  db: Database
  customers: CustomerRepository
  ledger: CustomerLedgerRepository
  creditSettings: CreditSettingsRepository
  audit: AuditLog
  clock: Clock
  currency: () => CurrencyFormat
  timeZone: () => string
}

/** The columns, and other headings people use for them. Headings match ignoring case and spaces. */
const COLUMNS = {
  name: ['name', 'customer', 'customer_name', 'customername'],
  phone: ['phone', 'mobile', 'phone_number', 'mobile_number', 'contact'],
  email: ['email', 'email_address'],
  address: ['address'],
  gstin: ['gstin', 'tax_number', 'tax_registration_number', 'gst'],
  openingBalance: ['opening_balance', 'balance', 'owes', 'outstanding', 'due'],
  openingBalanceDate: ['opening_balance_date', 'balance_date', 'as_of', 'as_of_date'],
  allowCredit: ['allow_credit', 'credit', 'credit_allowed'],
  creditLimit: ['credit_limit', 'limit']
} as const

type Column = keyof typeof COLUMNS

const TEMPLATE_COLUMNS: {
  column: Column
  header: string
  required: boolean
  description: string
  example: string
}[] = [
  {
    column: 'name',
    header: 'name',
    required: true,
    description: 'The customer’s name',
    example: 'Meena Stores'
  },
  {
    column: 'phone',
    header: 'phone',
    required: false,
    description: '7 to 15 digits. Each phone can belong to one customer only',
    example: '9840012345'
  },
  { column: 'email', header: 'email', required: false, description: 'Email address', example: '' },
  {
    column: 'address',
    header: 'address',
    required: false,
    description: 'Address',
    example: 'Adyar, Chennai'
  },
  {
    column: 'gstin',
    header: 'gstin',
    required: false,
    description: 'GSTIN or tax number',
    example: ''
  },
  {
    column: 'openingBalance',
    header: 'opening_balance',
    required: false,
    description:
      'What they already owe the store. A minus sign means credit the store holds for them. Leave empty for none',
    example: '1250.00'
  },
  {
    column: 'openingBalanceDate',
    header: 'opening_balance_date',
    required: false,
    description: 'The date it was owed on (YYYY-MM-DD). Empty means today',
    example: '2026-10-01'
  },
  {
    column: 'allowCredit',
    header: 'allow_credit',
    required: false,
    description: 'yes or no (default no): whether they may buy on credit',
    example: 'yes'
  },
  {
    column: 'creditLimit',
    header: 'credit_limit',
    required: false,
    description: 'Their own credit limit. Empty means the store default',
    example: '5000.00'
  }
]

interface ValidRow {
  rowNumber: number
  name: string
  phone: string | null
  email: string | null
  address: string | null
  taxRegistrationNumber: string | null
  allowCredit: boolean
  creditLimitMinor: number | null
  openingBalanceMinor: number | null
  openingBalanceDate: string | null
}

const normalise = (header: string): string =>
  header
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')

/**
 * M17-17: import customers with their credit settings and opening balances
 * from CSV, extending the product importer (M22): every row is checked and
 * shown before anything is saved, a batch with any bad row is refused (no row
 * is ever dropped silently), and a good batch is saved in one transaction with
 * one audit entry. Only new customers are created; a phone that already
 * belongs to a customer is an error, never an update.
 */
export class CustomerImportService {
  constructor(private readonly deps: CustomerImportServiceDeps) {}

  getTemplate(actor: Actor): ProductImportTemplate {
    assertCan(actor, 'data.import')
    const csvText = toCsv([
      TEMPLATE_COLUMNS.map((c) => c.header),
      TEMPLATE_COLUMNS.map((c) => c.example),
      ['Ravi Kumar', '9840098400', '', '', '', '', '', 'yes', '']
    ])
    return {
      filename: 'storepro-customers-template.csv',
      csvText,
      columns: TEMPLATE_COLUMNS.map(({ header, required, description, example }) => ({
        header,
        required,
        description,
        example
      }))
    }
  }

  preview(actor: Actor, input: CustomerImportInput): CustomerImportPreview {
    this.assertAllowed(actor)
    return this.evaluate(input).preview
  }

  commit(actor: Actor, input: CustomerImportInput): CustomerImportCommitResult {
    this.assertAllowed(actor)
    const { db, customers, ledger, audit } = this.deps
    return db.transaction(() => {
      const { preview, valid } = this.evaluate(input)
      if (preview.totalRows === 0) {
        throw new AppError('VALIDATION_FAILED', 'The CSV file has no customer rows to import.')
      }
      if (preview.errorRowCount > 0) {
        throw new AppError(
          'VALIDATION_FAILED',
          `Cannot import: ${preview.errorRowCount} of ${preview.totalRows} row(s) have errors. Fix them and check the file again.`
        )
      }
      const timeZone = this.deps.timeZone()
      let withOpeningBalance = 0
      let allowedCredit = 0
      for (const row of valid) {
        const customerId = customers.create({
          name: row.name,
          phone: row.phone,
          email: row.email,
          address: row.address,
          taxRegistrationNumber: row.taxRegistrationNumber
        })
        if (row.allowCredit || row.creditLimitMinor !== null) {
          customers.setCredit(customerId, {
            allowCredit: row.allowCredit,
            creditLimitMinor: row.creditLimitMinor
          })
          if (row.allowCredit) allowedCredit++
        }
        if (row.openingBalanceMinor !== null && row.openingBalanceDate !== null) {
          ledger.insertOpeningBalance({
            customerId,
            amountMinor: row.openingBalanceMinor,
            occurredAt: startOfBusinessDay(row.openingBalanceDate, timeZone),
            userId: actor.userId
          })
          withOpeningBalance++
        }
      }
      audit.change({
        action: 'data.customers_imported',
        actor,
        details: {
          customers: valid.length,
          withOpeningBalance,
          openingBalanceTotal: formatMoney(preview.openingBalanceTotalMinor, this.deps.currency()),
          allowedCredit
        }
      })
      return { importedCount: valid.length, withOpeningBalance, allowedCredit }
    })
  }

  /** Importing customers needs data.import; their credit and balances need credit.override too. */
  private assertAllowed(actor: Actor): void {
    assertCan(actor, 'data.import')
    assertCan(actor, 'credit.override')
  }

  private evaluate(input: CustomerImportInput): {
    preview: CustomerImportPreview
    valid: ValidRow[]
  } {
    let parsed
    try {
      parsed = parseCsv(input.csvText)
    } catch (error) {
      throw new AppError('VALIDATION_FAILED', error instanceof Error ? error.message : 'Bad CSV')
    }
    const headerFor = new Map<Column, string>()
    for (const header of parsed.headers) {
      const key = normalise(header)
      for (const [column, names] of Object.entries(COLUMNS) as [Column, readonly string[]][]) {
        if (!headerFor.has(column) && names.includes(key)) headerFor.set(column, header)
      }
    }
    if (parsed.rows.length > 0 && !headerFor.has('name')) {
      throw new AppError(
        'VALIDATION_FAILED',
        'The CSV needs a "name" column. Download the template to see the columns.'
      )
    }

    const currency = this.deps.currency()
    const timeZone = this.deps.timeZone()
    const today = businessDateOf(this.deps.clock.now(), timeZone)
    const defaultLimit = this.deps.creditSettings.get().defaultLimitMinor
    const phonesInFile = new Map<string, number>()
    const rows: CustomerImportRowPreview[] = []
    const valid: ValidRow[] = []

    for (const raw of parsed.rows) {
      const cell = (column: Column): string => {
        const header = headerFor.get(column)
        return header === undefined ? '' : (raw.values[header] ?? '').trim()
      }
      const issues: ProductImportRowIssue[] = []
      const problem = (field: string, message: string): void => {
        issues.push({ field, message })
      }

      const details = customerInputSchema.safeParse({
        name: cell('name'),
        phone: cell('phone'),
        email: cell('email'),
        address: cell('address'),
        taxRegistrationNumber: cell('gstin')
      })
      if (!details.success) {
        for (const issue of details.error.issues) {
          problem(String(issue.path[0] ?? 'name'), issue.message)
        }
      }
      const phone = details.success ? details.data.phone : null
      if (phone !== null) {
        const owner = this.deps.customers.findByPhone(phone)
        if (owner) problem('phone', `${owner.name} already has this phone number`)
        const earlier = phonesInFile.get(phone)
        if (earlier !== undefined) problem('phone', `Row ${earlier} has the same phone number`)
        else phonesInFile.set(phone, raw.rowNumber)
      }

      const money = (column: Column, field: string): number | null => {
        const text = cell(column).replace(/[₹,\s]/g, '')
        if (text === '') return null
        try {
          return parseMoney(text, currency.minorUnits)
        } catch {
          problem(field, 'Enter an amount, like 1250.00')
          return null
        }
      }

      const openingBalanceMinor = money('openingBalance', 'opening_balance')
      if (openingBalanceMinor === 0)
        problem('opening_balance', 'Leave it empty for no opening balance')
      if (openingBalanceMinor !== null && Math.abs(openingBalanceMinor) > MAX_CREDIT_LIMIT_MINOR) {
        problem('opening_balance', 'The amount is too large')
      }
      let openingBalanceDate: string | null = null
      if (openingBalanceMinor !== null) {
        openingBalanceDate = cell('openingBalanceDate') || today
        if (!isBusinessDate(openingBalanceDate)) {
          problem('opening_balance_date', 'Enter a real date as YYYY-MM-DD')
        } else if (openingBalanceDate > today) {
          problem('opening_balance_date', "The date can't be in the future")
        }
      } else if (cell('openingBalanceDate') !== '') {
        problem('opening_balance_date', 'There is no opening balance for this date')
      }

      const allowText = cell('allowCredit').toLowerCase()
      let allowCredit = false
      if (['yes', 'y', 'true', '1'].includes(allowText)) allowCredit = true
      else if (!['', 'no', 'n', 'false', '0'].includes(allowText)) {
        problem('allow_credit', 'Enter yes or no')
      }
      const creditLimitMinor = money('creditLimit', 'credit_limit')
      if (
        creditLimitMinor !== null &&
        (creditLimitMinor <= 0 || creditLimitMinor > MAX_CREDIT_LIMIT_MINOR)
      ) {
        problem('credit_limit', 'Enter a limit above zero')
      }
      if (allowCredit && creditLimitMinor === null && defaultLimit === null) {
        problem(
          'credit_limit',
          'Enter a limit, or set a default limit for the store in Settings first'
        )
      }

      const row: CustomerImportRowPreview = {
        rowNumber: raw.rowNumber,
        valid: issues.length === 0,
        name: cell('name'),
        phone,
        email: details.success ? details.data.email : cell('email') || null,
        allowCredit,
        creditLimitMinor,
        openingBalanceMinor,
        openingBalanceDate,
        issues
      }
      rows.push(row)
      if (row.valid && details.success) {
        valid.push({
          rowNumber: raw.rowNumber,
          name: details.data.name,
          phone,
          email: details.data.email,
          address: details.data.address,
          taxRegistrationNumber: details.data.taxRegistrationNumber,
          allowCredit,
          creditLimitMinor,
          openingBalanceMinor,
          openingBalanceDate
        })
      }
    }

    return {
      preview: {
        totalRows: rows.length,
        validRowCount: valid.length,
        errorRowCount: rows.length - valid.length,
        openingBalanceTotalMinor: valid.reduce((sum, r) => sum + (r.openingBalanceMinor ?? 0), 0),
        rows
      },
      valid
    }
  }
}
