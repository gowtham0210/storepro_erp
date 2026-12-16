import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { StockDetailFilter, StockDetailRow } from '@shared/ipc/contract'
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
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'
import { useSettled } from '../lib/useSettled'
import { ExportButton } from './ExportButton'
import { Pager } from './Pager'
import { Stat } from './Stat'
import type { ReportRangeState } from './useReportRange'

const PAGE_SIZE = 100

/**
 * Opening, in, out and closing stock for each item over the period, with closing value at
 * current cost.
 */
export function StockDetailTab({ range }: { range: ReportRangeState }): React.JSX.Element {
  const [search, setSearch] = useState('')
  const settled = useSettled(search.trim())
  const [categoryId, setCategoryId] = useState('')
  const [movedOnly, setMovedOnly] = useState(false)
  const { from, to } = range
  const period = `${from}|${to}`
  const [pageState, setPageState] = useState({ period, page: 0 })
  const page = pageState.period === period ? pageState.page : 0
  const setPage = (nextPage: number): void => setPageState({ period, page: nextPage })

  const categories = useIpcQuery('catalog:list-categories')

  const filter: StockDetailFilter = {
    from,
    to,
    ...(settled ? { search: settled } : {}),
    ...(categoryId ? { categoryId: Number(categoryId) } : {}),
    ...(movedOnly ? { movedOnly: true } : {}),
    offset: page * PAGE_SIZE,
    limit: PAGE_SIZE
  }
  const report = useQuery({
    queryKey: ['reports:stock-detail', filter],
    queryFn: () => invoke('reports:stock-detail', filter),
    placeholderData: keepPreviousData,
    enabled: range.error === null
  })

  const columns: Column<StockDetailRow>[] = [
    {
      id: 'item',
      header: 'Item',
      cell: (r) => (
        <div>
          <span className="font-medium">{r.name}</span>
          <div className="text-sm text-fg-muted">
            {r.sku}
            {r.categoryName ? ` · ${r.categoryName}` : ''}
          </div>
        </div>
      )
    },
    {
      id: 'opening',
      header: 'Opening',
      align: 'right',
      cell: (r) => <Quantity milli={r.openingMilli} unit={r.unitCode} />
    },
    {
      id: 'in',
      header: 'In',
      align: 'right',
      cell: (r) => <Quantity milli={r.inMilli} unit={r.unitCode} />
    },
    {
      id: 'out',
      header: 'Out',
      align: 'right',
      cell: (r) => <Quantity milli={r.outMilli} unit={r.unitCode} />
    },
    {
      id: 'closing',
      header: 'Closing',
      align: 'right',
      cell: (r) => <Quantity milli={r.closingMilli} unit={r.unitCode} className="font-medium" />
    },
    {
      id: 'closing-value',
      header: 'Closing value',
      align: 'right',
      cell: (r) =>
        r.closingValueMinor === null ? (
          <span className="text-fg-muted">–</span>
        ) : (
          <Money minor={r.closingValueMinor} className="font-medium" />
        )
    }
  ]

  return (
    <div className="space-y-4">
      <form
        role="search"
        aria-label="Find stock"
        onSubmit={(event) => event.preventDefault()}
        className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[2fr_1fr_auto]"
      >
        <Field label="Search" hint="Name, SKU or barcode">
          <TextInput
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setPage(0)
            }}
          />
        </Field>
        <Field label="Category">
          <Select
            value={categoryId}
            onChange={(event) => {
              setCategoryId(event.target.value)
              setPage(0)
            }}
            placeholder="All categories"
            options={(categories.data ?? []).map((c) => ({
              value: String(c.categoryId),
              label: c.active ? c.name : `${c.name} (archived)`
            }))}
          />
        </Field>
        <label className="flex items-center gap-2 pb-2 text-sm font-medium">
          <input
            type="checkbox"
            className="size-4"
            checked={movedOnly}
            onChange={(event) => {
              setMovedOnly(event.target.checked)
              setPage(0)
            }}
          />
          Only items that moved
        </label>
      </form>
      {range.error ? null : report.error ? (
        <Alert tone="danger" title={describeError(report.error).title}>
          {describeError(report.error).message}
        </Alert>
      ) : !report.data ? (
        <Spinner label="Loading the figures" />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Stat
              label="Items"
              value={report.data.totals.itemCount}
              definition="Items that track stock. Archived items are listed only if they had stock or moved."
            />
            <Stat
              label={REPORT_METRICS.closingStockValue.label}
              minor={report.data.totals.closingValueMinor}
              definition={REPORT_METRICS.closingStockValue.definition}
            />
            <Stat
              label="In stock without a cost price"
              value={report.data.totals.itemsWithoutCost}
              definition="These items are left out of the value. Set their cost price, or record a purchase."
            />
          </div>
          <Card
            title="Stock detail"
            flush
            actions={
              <ExportButton
                request={{
                  report: 'stock-detail',
                  from,
                  to,
                  ...(settled ? { search: settled } : {}),
                  ...(categoryId ? { categoryId: Number(categoryId) } : {}),
                  ...(movedOnly ? { movedOnly: true } : {})
                }}
              />
            }
          >
            <DataTable
              caption="Stock detail"
              columns={columns}
              rows={report.data.items}
              getRowId={(r) => r.variantId}
              density="compact"
              empty={
                <EmptyState
                  title="No items match"
                  description="Try other words, or clear the filters."
                />
              }
            />
            <p className="border-t border-divider px-5 py-3 text-sm text-fg-subtle">
              <strong className="font-medium text-fg-muted">{REPORT_METRICS.stockIn.label}:</strong>{' '}
              {REPORT_METRICS.stockIn.definition}{' '}
              <strong className="font-medium text-fg-muted">
                {REPORT_METRICS.stockOut.label}:
              </strong>{' '}
              {REPORT_METRICS.stockOut.definition} Choosing a past To date shows the stock at the
              end of that day.
            </p>
          </Card>
          <Pager
            page={page}
            pageSize={PAGE_SIZE}
            total={report.data.totals.itemCount}
            onPage={setPage}
          />
        </>
      )}
    </div>
  )
}
