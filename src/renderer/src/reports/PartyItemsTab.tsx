import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { PartyItemRow, PartyItemsFilter, PartyItemSide } from '@shared/ipc/contract'
import { REPORT_METRICS } from '@shared/reports'
import {
  Alert,
  Card,
  DataTable,
  EmptyState,
  Field,
  Money,
  Quantity,
  Select,
  Spinner,
  TextInput,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { useSettled } from '../lib/useSettled'
import { useStore } from '../store/storeContext'
import { ExportButton } from './ExportButton'
import { Pager } from './Pager'
import { Stat } from './Stat'
import type { ReportRangeState } from './useReportRange'

const PAGE_SIZE = 100

/**
 * Quantities and amounts bought or sold by each customer or supplier and item over the period.
 */
export function PartyItemsTab({ range }: { range: ReportRangeState }): React.JSX.Element {
  const [side, setSide] = useState<PartyItemSide>('sales')
  // Bumping this when Show changes ensures a delayed settled value from the other side is ignored.
  const [sideVersion, setSideVersion] = useState(0)
  const [partySearch, setPartySearch] = useState('')
  const [itemSearch, setItemSearch] = useState('')
  const partyPrefix = `${sideVersion}\0`
  const settledPartyKey = useSettled(`${partyPrefix}${partySearch.trim()}`)
  const settledParty = settledPartyKey.startsWith(partyPrefix)
    ? settledPartyKey.slice(partyPrefix.length)
    : ''
  const settledItem = useSettled(itemSearch.trim())
  const { from, to } = range
  const period = `${from}|${to}`
  const [pageState, setPageState] = useState({ period, page: 0 })
  const page = pageState.period === period ? pageState.page : 0
  const setPage = (nextPage: number): void => setPageState({ period, page: nextPage })

  const filter: PartyItemsFilter = {
    side,
    from,
    to,
    ...(settledParty ? { partySearch: settledParty } : {}),
    ...(settledItem ? { itemSearch: settledItem } : {}),
    offset: page * PAGE_SIZE,
    limit: PAGE_SIZE
  }
  const report = useQuery({
    queryKey: ['reports:party-items', filter],
    queryFn: () => invoke('reports:party-items', filter),
    placeholderData: keepPreviousData,
    enabled: range.error === null
  })

  // While the other side loads, its predecessor's rows must not show under the new headings.
  const data = report.data?.side === side ? report.data : undefined

  const store = useStore()
  const takesGst = store.countryCode === 'IN' && Boolean(store.taxRegistrationNumber)
  const partyLabel = side === 'sales' ? 'Customer' : 'Supplier'
  const tableTitle = side === 'sales' ? 'Items by customer' : 'Items by supplier'
  const metric = side === 'sales' ? REPORT_METRICS.partyItemsSold : REPORT_METRICS.partyItemsBought
  const beforeGstNote = side === 'purchases' && takesGst
  const totalLabel = beforeGstNote ? `${metric.label} (before GST)` : metric.label

  const columns: Column<PartyItemRow>[] = [
    {
      id: 'party',
      header: partyLabel,
      cell: (r) => r.partyName
    },
    {
      id: 'item',
      header: 'Item',
      cell: (r) => (
        <div>
          <span className="font-medium">{r.itemName}</span>
          <div className="text-sm text-fg-muted">{r.sku}</div>
        </div>
      )
    },
    {
      id: 'quantity',
      header: 'Quantity',
      align: 'right',
      cell: (r) => (
        <Quantity
          milli={r.quantityMilli}
          unit={r.unitCode}
          className={r.quantityMilli < 0 ? 'text-danger' : ''}
        />
      )
    },
    {
      id: 'amount',
      header: beforeGstNote ? 'Amount (before GST)' : 'Amount',
      align: 'right',
      cell: (r) => (
        <Money
          minor={r.amountMinor}
          className={r.amountMinor < 0 ? 'font-medium text-danger' : 'font-medium'}
        />
      )
    }
  ]

  return (
    <div className="space-y-4">
      <form
        role="search"
        aria-label="Filter items by party"
        onSubmit={(event) => event.preventDefault()}
        className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3"
      >
        <Field label="Show">
          <Select
            value={side}
            onChange={(event) => {
              setSide(event.target.value as PartyItemSide)
              setSideVersion((v) => v + 1)
              setPartySearch('')
              setPage(0)
            }}
            options={[
              { value: 'sales', label: 'Items sold to customers' },
              { value: 'purchases', label: 'Items bought from suppliers' }
            ]}
          />
        </Field>
        <Field label={partyLabel} hint="Part of the name">
          <TextInput
            type="search"
            value={partySearch}
            onChange={(event) => {
              setPartySearch(event.target.value)
              setPage(0)
            }}
          />
        </Field>
        <Field label="Item" hint="Name, SKU or barcode">
          <TextInput
            type="search"
            value={itemSearch}
            onChange={(event) => {
              setItemSearch(event.target.value)
              setPage(0)
            }}
          />
        </Field>
      </form>
      {range.error ? null : report.error ? (
        <Alert tone="danger" title={describeError(report.error).title}>
          {describeError(report.error).message}
        </Alert>
      ) : !data ? (
        <Spinner label="Loading the figures" />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Stat label={totalLabel} minor={data.totalAmountMinor} definition={metric.definition} />
          </div>
          <Card
            title={tableTitle}
            flush
            actions={
              <ExportButton
                request={{
                  report: 'party-items',
                  side,
                  from,
                  to,
                  ...(settledParty ? { partySearch: settledParty } : {}),
                  ...(settledItem ? { itemSearch: settledItem } : {})
                }}
              />
            }
          >
            <DataTable
              caption={tableTitle}
              columns={columns}
              rows={data.items}
              getRowId={(r) => `${data.side}-${r.partyId ?? 'walkin'}-${r.variantId}`}
              density="compact"
              empty={
                <EmptyState
                  title="No items match"
                  description="Try other words, or clear the filters."
                />
              }
            />
          </Card>
          <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />
        </>
      )}
    </div>
  )
}
