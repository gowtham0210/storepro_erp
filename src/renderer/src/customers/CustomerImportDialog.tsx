import { useQueryClient } from '@tanstack/react-query'
import { Download, FileSpreadsheet, Upload } from 'lucide-react'
import { useState } from 'react'
import type { CustomerImportPreview, CustomerImportRowPreview } from '@shared/ipc/contract'
import {
  Alert,
  Badge,
  Button,
  DataTable,
  Dialog,
  Field,
  Money,
  TextArea,
  useToast,
  type Column
} from '../components/ui'
import { refreshCustomerCredit } from '../credit/refresh'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'

function triggerCsvDownload(filename: string, csvText: string): void {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

const COLUMNS: Column<CustomerImportRowPreview>[] = [
  { id: 'row', header: 'Row', align: 'right', cell: (r) => r.rowNumber },
  {
    id: 'customer',
    header: 'Customer',
    cell: (r) => (
      <div>
        <span className="font-medium">{r.name || '(no name)'}</span>
        <div className="text-sm text-fg-muted">
          {[r.phone, r.email].filter(Boolean).join(' · ')}
        </div>
      </div>
    )
  },
  {
    id: 'opening',
    header: 'Opening balance',
    align: 'right',
    cell: (r) =>
      r.openingBalanceMinor === null ? (
        <span className="text-fg-muted">–</span>
      ) : (
        <span>
          <Money minor={Math.abs(r.openingBalanceMinor)} />
          {r.openingBalanceMinor < 0 && <span className="text-sm text-fg-muted"> credit</span>}
        </span>
      )
  },
  {
    id: 'credit',
    header: 'Credit',
    cell: (r) =>
      !r.allowCredit ? (
        <span className="text-fg-muted">No credit</span>
      ) : r.creditLimitMinor === null ? (
        'Store default limit'
      ) : (
        <>
          Up to <Money minor={r.creditLimitMinor} />
        </>
      )
  },
  {
    id: 'status',
    header: 'Check',
    cell: (r) =>
      r.valid ? (
        <Badge tone="success">Ready</Badge>
      ) : (
        <ul className="text-sm text-danger">
          {r.issues.map((issue) => (
            <li key={`${issue.field}-${issue.message}`}>{issue.message}</li>
          ))}
        </ul>
      )
  }
]

/**
 * M17-17: import customers with their credit and opening balances from CSV.
 * Every row is checked and shown first; a file with any bad row can't be
 * imported, and a good one is saved all at once.
 */
export function CustomerImportDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [csvText, setCsvText] = useState('')
  const [preview, setPreview] = useState<CustomerImportPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [importing, setImporting] = useState(false)

  const check = async (text: string): Promise<void> => {
    setError(null)
    setPreview(null)
    if (!text.trim()) return
    setChecking(true)
    try {
      setPreview(await invoke('import:customers-preview', { csvText: text }))
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setChecking(false)
    }
  }

  const importAll = async (): Promise<void> => {
    setImporting(true)
    try {
      const result = await invoke('import:customers-commit', { csvText })
      toast.success(
        `${result.importedCount} ${result.importedCount === 1 ? 'customer was' : 'customers were'} imported.`
      )
      await refreshCustomerCredit(queryClient)
      onClose()
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setImporting(false)
    }
  }

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title="Import customers"
      description="Add customers from a CSV file, with what they already owe and whether they may buy on credit. Nothing is saved until every row is right."
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            icon={<Upload />}
            loading={importing}
            disabled={!preview || preview.totalRows === 0 || preview.errorRowCount > 0}
            onClick={() => void importAll()}
          >
            Import customers
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-fg-muted">
            Columns: name, phone, email, address, gstin, opening_balance, opening_balance_date,
            allow_credit, credit_limit.
          </p>
          <Button
            size="sm"
            icon={<Download />}
            onClick={() =>
              void invoke('import:customers-template')
                .then((tpl) => triggerCsvDownload(tpl.filename, tpl.csvText))
                .catch((failure: unknown) => toast.error(describeError(failure).message))
            }
          >
            Download CSV template
          </Button>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Choose CSV file (.csv)">
          <input
            type="file"
            accept=".csv,text/csv"
            aria-label="Choose CSV file"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (!file) return
              void file.text().then((text) => {
                setCsvText(text)
                return check(text)
              })
            }}
            className="block w-full text-sm text-fg file:mr-3 file:rounded-md file:border file:border-border file:bg-bg-subtle file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-fg"
          />
        </Field>
        <Field label="Or paste the CSV">
          <TextArea rows={4} value={csvText} onChange={(event) => setCsvText(event.target.value)} />
        </Field>
        <Button
          icon={<FileSpreadsheet />}
          loading={checking}
          disabled={!csvText.trim()}
          onClick={() => void check(csvText)}
        >
          Check the file
        </Button>

        {preview && (
          <section aria-label="Import check" className="space-y-3">
            <p role="status">
              {preview.errorRowCount > 0
                ? `${preview.errorRowCount} of ${preview.totalRows} rows need fixing. Fix them in the file and check it again.`
                : `All ${preview.totalRows} rows are ready.`}{' '}
              {preview.openingBalanceTotalMinor !== 0 && (
                <>
                  Opening balances add up to <Money minor={preview.openingBalanceTotalMinor} />.
                </>
              )}
            </p>
            <DataTable
              caption="Customers in the file"
              columns={COLUMNS}
              rows={preview.rows}
              getRowId={(r) => r.rowNumber}
            />
          </section>
        )}
      </div>
    </Dialog>
  )
}
