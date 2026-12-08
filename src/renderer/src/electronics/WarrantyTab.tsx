import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { WarrantyReportRow } from '@shared/ipc/contract'
import { businessDateOf } from '@shared/storeTime'
import { formatBusinessDate } from '@shared/supplierDocuments'
import { Alert, Button, Card, DataTable, EmptyState, Spinner, type Column } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { ExportButton } from '../reports/ExportButton'
import { Stat } from '../reports/Stat'
import { useStoreTimeZone } from '../store/storeContext'

const WINDOWS = [30, 60, 90] as const

/**
 * M19-17: warranties that end from today up to 30, 60 or 90 days ahead, soonest first, so the
 * shop can tell customers before it ends. As of now, so it has no period.
 */
export function WarrantyTab(): React.JSX.Element {
  const timeZone = useStoreTimeZone()
  const [withinDays, setWithinDays] = useState<(typeof WINDOWS)[number]>(30)
  const report = useQuery({
    queryKey: ['reports:warranty', withinDays],
    queryFn: () => invoke('reports:warranty', { withinDays })
  })

  const columns: Column<WarrantyReportRow>[] = [
    {
      id: 'ends',
      header: 'Warranty ends',
      cell: (r) => (
        <div>
          <span className="font-medium">{formatBusinessDate(r.endsOn)}</span>
          <div className="text-sm text-fg-muted">
            {r.daysLeft === 0
              ? 'Last day today'
              : r.daysLeft === 1
                ? '1 day left'
                : `${r.daysLeft} days left`}
          </div>
        </div>
      )
    },
    {
      id: 'device',
      header: 'Device',
      cell: (r) => (
        <div>
          {r.productName}
          {r.variantName ? ` (${r.variantName})` : ''}
          <div className="font-mono text-sm text-fg-muted">
            {r.serialPrimary}
            {r.serialSecondary ? ` / ${r.serialSecondary}` : ''}
          </div>
        </div>
      )
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: (r) =>
        r.customerName ? (
          <div>
            {r.customerName}
            {r.customerPhone && <div className="text-sm text-fg-muted">{r.customerPhone}</div>}
          </div>
        ) : (
          <span className="text-fg-muted">Walk-in</span>
        )
    },
    {
      id: 'invoice',
      header: 'Bought on',
      cell: (r) => (
        <div>
          <span className="font-mono">{r.invoiceNumber}</span>
          <div className="text-sm text-fg-muted">
            {formatBusinessDate(businessDateOf(r.soldAt, timeZone))} · {r.warrantyMonths}{' '}
            {r.warrantyMonths === 1 ? 'month' : 'months'}
          </div>
        </div>
      )
    }
  ]
  const counts = report.data?.counts

  return (
    <div className="space-y-4">
      {counts && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Stat label="Ending in 30 days" value={counts.within30} definition="Including today." />
          <Stat label="Ending in 60 days" value={counts.within60} definition="Including the 30." />
          <Stat label="Ending in 90 days" value={counts.within90} definition="Including the 60." />
        </div>
      )}
      <div role="group" aria-label="Warranties ending within" className="flex flex-wrap gap-2">
        {WINDOWS.map((days) => (
          <Button
            key={days}
            aria-pressed={withinDays === days}
            variant={withinDays === days ? 'primary' : 'secondary'}
            onClick={() => setWithinDays(days)}
          >
            {`Next ${days} days`}
          </Button>
        ))}
      </div>
      {report.error ? (
        <Alert tone="danger" title={describeError(report.error).title}>
          {describeError(report.error).message}
        </Alert>
      ) : !report.data ? (
        <Spinner label="Loading the warranties" />
      ) : (
        <Card
          title="Warranties ending soon"
          flush
          actions={<ExportButton request={{ report: 'warranty', withinDays }} />}
        >
          <DataTable
            caption="Warranties ending soon"
            columns={columns}
            rows={report.data.items}
            getRowId={(r) => r.serialUnitId}
            density="compact"
            empty={
              <EmptyState
                title="No warranties end in this time"
                description="A device that was returned or whose sale was voided has no warranty left."
              />
            }
          />
        </Card>
      )}
    </div>
  )
}
