import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { DeviceStatusFilter, DeviceStockRow } from '@shared/ipc/contract'
import { businessDateOf } from '@shared/storeTime'
import { formatBusinessDate } from '@shared/supplierDocuments'
import {
  Alert,
  Badge,
  Card,
  DataTable,
  EmptyState,
  Field,
  Select,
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
import { useStoreTimeZone } from '../store/storeContext'
import { statusLabel } from './serialWords'

const PAGE_SIZE = 100

const STATUS_OPTIONS: { value: DeviceStatusFilter; label: string }[] = [
  { value: 'IN_STOCK', label: 'In stock' },
  { value: 'FAULTY', label: 'Faulty (returned and set aside)' },
  { value: 'WRITTEN_OFF', label: 'Written off' },
  { value: 'SOLD', label: 'Sold' },
  { value: 'WITH_SUPPLIER', label: 'With supplier (sent back)' },
  { value: 'all', label: 'Every device' }
]

/**
 * M19-16: each device with its serial number, when it came in and from which supplier. Faulty
 * devices (returned and set aside, not for sale) have their own filter, and a device still on
 * a placeholder number is marked. As of now, so it has no period.
 */
export function DevicesInStockTab(): React.JSX.Element {
  const timeZone = useStoreTimeZone()
  const [search, setSearch] = useState('')
  const settled = useSettled(search.trim())
  const [status, setStatus] = useState<DeviceStatusFilter>('IN_STOCK')
  const [placeholdersOnly, setPlaceholdersOnly] = useState(false)
  const [page, setPage] = useState(0)
  const filter = {
    ...(settled ? { search: settled } : {}),
    status,
    ...(placeholdersOnly ? { placeholdersOnly: true } : {}),
    offset: page * PAGE_SIZE,
    limit: PAGE_SIZE
  }
  const devices = useQuery({
    queryKey: ['reports:devices-in-stock', filter],
    queryFn: () => invoke('reports:devices-in-stock', filter),
    placeholderData: keepPreviousData
  })

  const columns: Column<DeviceStockRow>[] = [
    {
      id: 'device',
      header: 'Device',
      cell: (r) => (
        <div>
          <span className="font-medium">
            {r.productName}
            {r.variantName ? ` (${r.variantName})` : ''}
          </span>
          <div className="text-sm text-fg-muted">{r.sku}</div>
        </div>
      )
    },
    {
      id: 'serial',
      header: 'Serial number',
      cell: (r) => (
        <div>
          <span className="font-mono">{r.serialPrimary}</span>{' '}
          {r.isPlaceholder && <Badge tone="warning">No real serial number yet</Badge>}
          {r.serialSecondary && (
            <div className="font-mono text-sm text-fg-muted">{r.serialSecondary}</div>
          )}
        </div>
      )
    },
    {
      id: 'status',
      header: 'Status',
      cell: (r) => {
        const label = statusLabel(r.status)
        return <Badge tone={label.tone}>{label.text}</Badge>
      }
    },
    {
      id: 'received',
      header: 'Received',
      cell: (r) =>
        r.receivedAt === null ? (
          <span className="text-fg-muted">–</span>
        ) : (
          formatBusinessDate(businessDateOf(r.receivedAt, timeZone))
        )
    },
    {
      id: 'supplier',
      header: 'Supplier',
      cell: (r) =>
        r.supplierName ? (
          <div>
            {r.supplierName}
            <div className="font-mono text-sm text-fg-muted">{r.receiptNumber}</div>
          </div>
        ) : (
          <span className="text-fg-muted">Stock adjustment</span>
        )
    }
  ]
  const totals = devices.data?.totals

  return (
    <div className="space-y-4">
      {totals && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Stat
            label="In stock"
            value={totals.inStock}
            definition="Devices on the shelf that can be sold. It equals the stock count of items that track serial numbers."
          />
          <Stat
            label="Faulty"
            value={totals.faulty}
            definition="Returned faulty and set aside. Not for sale, and not counted in stock."
            tone={totals.faulty > 0 ? 'danger' : 'default'}
          />
          <Stat label="Sold" value={totals.sold} definition="Devices now with a customer." />
          <Stat
            label="No real serial number yet"
            value={totals.placeholdersOpen}
            definition="Devices in stock or sold under a PENDING-SERIAL number. Fill in the real number."
            tone={totals.placeholdersOpen > 0 ? 'danger' : 'default'}
          />
        </div>
      )}
      <form
        role="search"
        aria-label="Find devices"
        onSubmit={(event) => event.preventDefault()}
        className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[2fr_1fr_auto]"
      >
        <Field label="Search" hint="Serial number, IMEI, name or SKU">
          <TextInput
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setPage(0)
            }}
          />
        </Field>
        <Field label="Show">
          <Select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as DeviceStatusFilter)
              setPage(0)
            }}
            options={STATUS_OPTIONS}
          />
        </Field>
        <label className="flex items-center gap-2 pb-2 text-sm font-medium">
          <input
            type="checkbox"
            className="size-4"
            checked={placeholdersOnly}
            onChange={(event) => {
              setPlaceholdersOnly(event.target.checked)
              setPage(0)
            }}
          />
          Only devices with no real serial number
        </label>
      </form>
      {devices.error ? (
        <Alert tone="danger" title={describeError(devices.error).title}>
          {describeError(devices.error).message}
        </Alert>
      ) : !devices.data ? (
        <Spinner label="Loading the devices" />
      ) : (
        <>
          <Card
            title="Devices"
            flush
            actions={
              <ExportButton
                request={{
                  report: 'devices-in-stock',
                  ...(settled ? { search: settled } : {}),
                  status,
                  ...(placeholdersOnly ? { placeholdersOnly: true } : {})
                }}
              />
            }
          >
            <DataTable
              caption="Devices"
              columns={columns}
              rows={devices.data.items}
              getRowId={(r) => r.serialUnitId}
              density="compact"
              empty={
                <EmptyState
                  title="No devices match"
                  description="Try other words, or choose another status."
                />
              }
            />
          </Card>
          <Pager page={page} pageSize={PAGE_SIZE} total={devices.data.total} onPage={setPage} />
        </>
      )}
    </div>
  )
}
