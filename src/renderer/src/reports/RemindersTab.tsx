import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { CreditReminderRow } from '@shared/ipc/contract'
import { formatBusinessDate } from '@shared/supplierDocuments'
import {
  Alert,
  Card,
  DataTable,
  EmptyState,
  Field,
  Money,
  NumberInput,
  Spinner,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'
import { ExportButton } from './ExportButton'
import { Stat } from './Stat'
import { RemindersChart } from './TabCharts'

const date = (value: string | null): React.ReactNode =>
  value === null ? <span className="text-fg-muted">–</span> : formatBusinessDate(value)

/**
 * M17-16: customers who have owed money for longer than a number of days, with
 * their phone numbers, to call or message. StorePro sends nothing itself; the
 * list can be saved as CSV.
 */
export function RemindersTab(): React.JSX.Element {
  const settings = useIpcQuery('credit:get-settings')
  const [daysText, setDaysText] = useState<string | null>(null)
  const days = daysText ?? String(settings.data?.overdueDays ?? '')
  const olderThanDays = Number(days)
  const valid = Number.isInteger(olderThanDays) && olderThanDays >= 1 && olderThanDays <= 365

  const report = useQuery({
    queryKey: ['reports:credit-reminders', { olderThanDays }],
    queryFn: () => invoke('reports:credit-reminders', { olderThanDays }),
    enabled: valid,
    placeholderData: keepPreviousData
  })

  const columns: Column<CreditReminderRow>[] = [
    {
      id: 'customer',
      header: 'Customer',
      cell: (r) => (
        <div>
          <span className="font-medium">{r.name}</span>
          <div className="text-sm text-fg-muted">
            {[r.phone, r.email].filter(Boolean).join(' · ') || 'No phone or email'}
          </div>
        </div>
      )
    },
    { id: 'owes', header: 'Owes', align: 'right', cell: (r) => <Money minor={r.balanceMinor} /> },
    {
      id: 'older',
      header: `More than ${valid ? olderThanDays : '…'} days`,
      align: 'right',
      cell: (r) => <Money minor={r.olderMinor} className="font-medium text-danger" />
    },
    { id: 'repaid', header: 'Last repayment', cell: (r) => date(r.lastRepaymentOn) },
    { id: 'sold', header: 'Last sale on account', cell: (r) => date(r.lastSaleOnAccountOn) }
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field
          label="Owed for more than"
          hint="Repayments are counted against the oldest money first."
          error={days !== '' && !valid ? 'Enter a whole number of days from 1 to 365' : undefined}
        >
          <NumberInput value={days} onValueChange={setDaysText} decimals={0} suffix="days" />
        </Field>
        <ExportButton
          request={{ report: 'credit-reminders', olderThanDays }}
          disabled={!valid || (report.data?.items.length ?? 0) === 0}
        />
      </div>
      {report.error ? (
        <Alert tone="danger" title={describeError(report.error).title}>
          {describeError(report.error).message}
        </Alert>
      ) : !report.data ? (
        valid ? (
          <Spinner label="Loading the list" />
        ) : null
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Stat
              label="Customers to remind"
              value={report.data.items.length}
              definition={`Customers who still owe money from more than ${report.data.olderThanDays} days ago, as of ${formatBusinessDate(report.data.asOf)}.`}
            />
            <Stat
              label="Owed for longer"
              minor={report.data.totalOlderMinor}
              definition="The part of what they owe that is older than that. No interest or fee is added."
            />
          </div>
          <RemindersChart
            rows={report.data.items.map((i) => ({
              id: i.customerId,
              name: i.name,
              amountMinor: i.olderMinor
            }))}
            days={report.data.olderThanDays}
          />
          <Card title="Customers to remind" flush>
            <DataTable
              caption="Customers to remind"
              columns={columns}
              rows={report.data.items}
              getRowId={(r) => r.customerId}
              empty={<EmptyState title="Nobody has owed money that long" />}
            />
          </Card>
        </>
      )}
    </div>
  )
}
