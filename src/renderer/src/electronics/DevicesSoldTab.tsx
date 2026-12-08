import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { DeviceSoldRow } from '@shared/ipc/contract'
import { formatStoreTime } from '@shared/storeTime'
import { formatBusinessDate } from '@shared/supplierDocuments'
import {
  Alert,
  Badge,
  Card,
  DataTable,
  EmptyState,
  Field,
  Spinner,
  TextInput,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { useSettled } from '../lib/useSettled'
import { ExportButton } from '../reports/ExportButton'
import { Pager } from '../reports/Pager'
import { Stat } from '../reports/Stat'
import type { ReportRangeState } from '../reports/useReportRange'
import { useStoreTimeZone } from '../store/storeContext'

const PAGE_SIZE = 100

/**
 * M19-18: the devices sold in the period with the buyer, invoice and warranty end, and how many
 * were sold each day and of each product. A device on a voided sale is left out; one that came
 * back is marked.
 */
export function DevicesSoldTab({ range }: { range: ReportRangeState }): React.JSX.Element {
  const timeZone = useStoreTimeZone()
  const [search, setSearch] = useState('')
  const settled = useSettled(search.trim())
  const [page, setPage] = useState(0)
  const { from, to } = range
  const filter = {
    from,
    to,
    ...(settled ? { search: settled } : {}),
    offset: page * PAGE_SIZE,
    limit: PAGE_SIZE
  }
  const sold = useQuery({
    queryKey: ['reports:devices-sold', filter],
    queryFn: () => invoke('reports:devices-sold', filter),
    placeholderData: keepPreviousData,
    enabled: range.error === null
  })

  const columns: Column<DeviceSoldRow>[] = [
    {
      id: 'when',
      header: 'Sold',
      cell: (r) => <span className="text-fg-muted">{formatStoreTime(r.soldAt, timeZone)}</span>
    },
    {
      id: 'device',
      header: 'Device',
      cell: (r) => (
        <div>
          <span className="font-medium">
            {r.productName}
            {r.variantName ? ` (${r.variantName})` : ''}
          </span>
          <div className="text-sm">
            <span className="font-mono">{r.serialPrimary}</span>
            {r.serialSecondary && (
              <span className="font-mono text-fg-muted"> / {r.serialSecondary}</span>
            )}{' '}
            {r.isPlaceholder && <Badge tone="warning">No real serial number yet</Badge>}
          </div>
        </div>
      )
    },
    {
      id: 'invoice',
      header: 'Invoice',
      cell: (r) => (
        <span>
          <span className="font-mono">{r.invoiceNumber}</span>{' '}
          {r.returned && <Badge tone="warning">Came back</Badge>}
        </span>
      )
    },
    {
      id: 'buyer',
      header: 'Buyer',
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
      id: 'warranty',
      header: 'Warranty ends',
      cell: (r) =>
        r.warrantyEndsOn ? (
          formatBusinessDate(r.warrantyEndsOn)
        ) : (
          <span className="text-fg-muted">No warranty</span>
        )
    }
  ]
  const data = sold.data

  return (
    <div className="space-y-4">
      {data && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Stat
            label="Devices sold"
            value={data.totals.sold}
            definition="Each device counted once for each sale it was on. Voided sales are left out."
          />
          <Stat
            label="Came back"
            value={data.totals.returned}
            definition="Of these, devices the customer returned."
          />
          <Stat
            label="No real serial number yet"
            value={data.totals.placeholders}
            definition="Sold under a PENDING-SERIAL number. Fill in the real number."
            tone={data.totals.placeholders > 0 ? 'danger' : 'default'}
          />
        </div>
      )}
      <Field label="Search" hint="Serial number, invoice, product or customer" className="max-w-md">
        <TextInput
          type="search"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value)
            setPage(0)
          }}
        />
      </Field>
      {range.error ? null : sold.error ? (
        <Alert tone="danger" title={describeError(sold.error).title}>
          {describeError(sold.error).message}
        </Alert>
      ) : !data ? (
        <Spinner label="Loading the devices" />
      ) : (
        <>
          <Card
            title="Devices sold"
            flush
            actions={
              <ExportButton
                request={{
                  report: 'devices-sold',
                  from,
                  to,
                  ...(settled ? { search: settled } : {})
                }}
              />
            }
          >
            <DataTable
              caption="Devices sold"
              columns={columns}
              rows={data.items}
              getRowId={(r) => `${r.serialUnitId}-${r.saleId}`}
              density="compact"
              empty={
                <EmptyState
                  title="No devices sold in this period"
                  description="Try another period, or clear the search."
                />
              }
            />
          </Card>
          <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card title="By day" flush>
              <DataTable
                caption="Devices sold by day"
                columns={[
                  {
                    id: 'day',
                    header: 'Day',
                    cell: (d: { date: string; count: number }) => formatBusinessDate(d.date)
                  },
                  {
                    id: 'count',
                    header: 'Devices',
                    align: 'right',
                    cell: (d: { date: string; count: number }) => d.count
                  }
                ]}
                rows={data.byDay}
                getRowId={(d) => d.date}
                density="compact"
                empty={<EmptyState title="Nothing sold" />}
              />
            </Card>
            <Card title="By product" flush>
              <DataTable
                caption="Devices sold by product"
                columns={[
                  {
                    id: 'product',
                    header: 'Product',
                    cell: (p: { productName: string; variantName: string | null; count: number }) =>
                      `${p.productName}${p.variantName ? ` (${p.variantName})` : ''}`
                  },
                  {
                    id: 'count',
                    header: 'Devices',
                    align: 'right',
                    cell: (p: { productName: string; variantName: string | null; count: number }) =>
                      p.count
                  }
                ]}
                rows={data.byProduct}
                getRowId={(p) => `${p.productName}-${p.variantName ?? ''}`}
                density="compact"
                empty={<EmptyState title="Nothing sold" />}
              />
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
