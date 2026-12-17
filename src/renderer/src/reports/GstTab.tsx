import { useQuery } from '@tanstack/react-query'
import { FileSpreadsheet } from 'lucide-react'
import { useState } from 'react'
import type { GstTaxFigures } from '@shared/ipc/contract'
import { useCan } from '../auth/permissions'
import {
  Alert,
  Button,
  Card,
  DataTable,
  Money,
  Spinner,
  useToast,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { Stat } from './Stat'
import type { ReportRangeState } from './useReportRange'
import { GstChart } from './TabCharts'

interface Row {
  label: string
  figures: GstTaxFigures
  strong?: boolean
}

const MONEY = (pick: (f: GstTaxFigures) => number) => (r: Row) => (
  <Money minor={pick(r.figures)} className={r.strong ? 'font-semibold' : ''} />
)

const COLUMNS: Column<Row>[] = [
  {
    id: 'label',
    header: '',
    cell: (r) => <span className={r.strong ? 'font-semibold' : ''}>{r.label}</span>
  },
  { id: 'taxable', header: 'Taxable value', align: 'right', cell: MONEY((f) => f.taxableMinor) },
  { id: 'cgst', header: 'CGST', align: 'right', cell: MONEY((f) => f.cgstMinor) },
  { id: 'sgst', header: 'SGST', align: 'right', cell: MONEY((f) => f.sgstMinor) },
  { id: 'igst', header: 'IGST', align: 'right', cell: MONEY((f) => f.igstMinor) },
  { id: 'cess', header: 'Cess', align: 'right', cell: MONEY((f) => f.cessMinor) }
]

/** GST data for the auditor: the main figures for the period, and one Excel file with everything behind them. */
export function GstTab({ range }: { range: ReportRangeState }): React.JSX.Element {
  const { from, to } = range
  const canExport = useCan()('data.export')
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const summary = useQuery({
    queryKey: ['reports:gst-summary', { from, to }],
    queryFn: () => invoke('reports:gst-summary', { from, to }),
    enabled: range.error === null
  })
  if (range.error) return <></>
  if (summary.error) {
    return (
      <Alert tone="danger" title={describeError(summary.error).title}>
        {describeError(summary.error).message}
      </Alert>
    )
  }
  const s = summary.data
  if (!s) return <Spinner label="Loading the GST figures" />

  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      const result = await invoke('reports:gst-export', { from, to })
      if (result.status === 'saved') toast.success(`Saved ${result.fileName}.`)
    } catch (failure) {
      toast.error(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  const rows: Row[] = [
    { label: 'Sales (invoices)', figures: s.sales },
    { label: 'Less: credit notes (returns)', figures: s.creditNotes },
    { label: 'Net outward supplies', figures: s.net, strong: true }
  ]

  return (
    <div className="space-y-5">
      <Card
        title="GST data for your auditor"
        actions={
          canExport ? (
            <Button
              variant="primary"
              icon={<FileSpreadsheet />}
              loading={busy}
              onClick={() => void save()}
            >
              Export to Excel
            </Button>
          ) : undefined
        }
      >
        <p className="text-sm text-fg-muted">
          One Excel file for {from === to ? from : `${from} to ${to}`} with the sales to registered
          buyers (B2B), other sales (B2C), credit notes, HSN summaries, documents issued, the
          GSTR-3B outward supplies table and a line-by-line sales register.
        </p>
        <p className="mt-2 text-sm text-fg-muted">
          {s.storeGstin ? (
            <>
              Store GSTIN {s.storeGstin}
              {s.storeState ? ` (${s.storeState})` : ''}.
            </>
          ) : (
            'No store GSTIN is saved in Settings yet.'
          )}
        </p>
      </Card>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Invoices" value={s.invoiceCount} definition="Completed, not voided." />
        <Stat
          label="To registered buyers"
          value={s.b2bInvoiceCount}
          definition="Invoices where the customer has a valid GSTIN (B2B)."
        />
        <Stat
          label="Credit notes"
          value={s.creditNoteCount}
          definition="Returns taken against an invoice in the period."
        />
        <Stat
          label="Voided invoices"
          value={s.voidedCount}
          definition="Left out of every figure. Listed as cancelled in documents issued."
        />
      </div>

      <GstChart byRate={s.byRate} />

      <Card title="Outward supplies and tax" flush>
        <DataTable
          caption="Outward supplies and tax"
          columns={COLUMNS}
          rows={rows}
          getRowId={(r) => r.label}
        />
      </Card>

      <Card title="Input tax credit from purchases">
        <p className="text-sm text-fg-muted">
          From {s.purchases.receiptCount} posted goods{' '}
          {s.purchases.receiptCount === 1 ? 'receipt' : 'receipts'} in this period. Tax is worked
          out from the GST rate entered on each received line, for suppliers with a valid GSTIN.
        </p>
        <dl className="mt-3 grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm">
          <dt>CGST</dt>
          <dd className="text-right">
            <Money minor={s.purchases.itc.cgstMinor} />
          </dd>
          <dt>SGST</dt>
          <dd className="text-right">
            <Money minor={s.purchases.itc.sgstMinor} />
          </dd>
          <dt>IGST</dt>
          <dd className="text-right">
            <Money minor={s.purchases.itc.igstMinor} />
          </dd>
          <dt className="font-semibold">Tax credit available</dt>
          <dd className="text-right font-semibold">
            <Money
              minor={
                s.purchases.itc.cgstMinor +
                s.purchases.itc.sgstMinor +
                s.purchases.itc.igstMinor +
                s.purchases.itc.cessMinor
              }
            />
          </dd>
        </dl>
        {(s.purchases.rateMissingLines > 0 || s.purchases.unregisteredTaxableMinor > 0) && (
          <p className="mt-3 text-sm text-warning-fg">
            {s.purchases.rateMissingLines > 0 &&
              `${s.purchases.rateMissingLines} received ${s.purchases.rateMissingLines === 1 ? 'line has' : 'lines have'} no GST rate, so no credit is counted. `}
            {s.purchases.unregisteredTaxableMinor > 0 &&
              'Some goods came from suppliers with no valid GSTIN, so no credit is counted for them.'}
          </p>
        )}
      </Card>

      <Card title="By GST rate" flush>
        <DataTable
          caption="Net outward supplies by GST rate"
          columns={[
            { id: 'rate', header: 'Rate', cell: (r) => `${r.rateBp / 100}%` },
            {
              id: 'taxable',
              header: 'Taxable value',
              align: 'right',
              cell: (r) => <Money minor={r.taxableMinor} />
            },
            {
              id: 'tax',
              header: 'Tax',
              align: 'right',
              cell: (r) => <Money minor={r.taxMinor} />
            }
          ]}
          rows={s.byRate}
          getRowId={(r) => r.rateBp}
        />
      </Card>

      <Card title="What to know before you use it">
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-fg-muted">
          {s.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </Card>
    </div>
  )
}
