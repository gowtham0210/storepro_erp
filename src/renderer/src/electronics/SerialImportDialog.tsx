import { useQueryClient } from '@tanstack/react-query'
import { Download, FileSpreadsheet, Upload } from 'lucide-react'
import { useState } from 'react'
import type { SerialImportPreview } from '@shared/ipc/contract'
import { Alert, Button, Dialog, Field, TextArea, useConfirm, useToast } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { imeiWarningsFrom } from './serialEntry'

const TEMPLATE =
  'sku,serial_primary,serial_secondary\nPHONE-X,356938035643809,\nPHONE-X,490154203237518,356938035643809\nTV-55,SN-0001,\n'

function downloadTemplate(): void {
  const blob = new Blob([TEMPLATE], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'storepro-serial-numbers-template.csv'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

/**
 * M25-05: bring in the serial numbers of devices already on the shelf from a CSV file, as
 * opening stock. The file is checked first and every problem is listed with its row. One bad
 * row stops the whole file, so nothing is ever half imported.
 */
export function SerialImportDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const [csv, setCsv] = useState('')
  const [preview, setPreview] = useState<SerialImportPreview | null>(null)
  const [checking, setChecking] = useState(false)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const check = async (text: string): Promise<void> => {
    if (!text.trim()) {
      setError('Choose a CSV file or paste its rows first.')
      return
    }
    setError(null)
    setChecking(true)
    try {
      setPreview(await invoke('serials:import-preview', { csv: text }))
    } catch (failure) {
      setError(describeError(failure).message)
      setPreview(null)
    } finally {
      setChecking(false)
    }
  }

  const chooseFile = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    if (!file) return
    try {
      const text = await file.text()
      setCsv(text)
      await check(text)
    } catch (failure) {
      setError(describeError(failure).message)
    }
  }

  const importFile = async (confirmImeiWarnings = false): Promise<void> => {
    setError(null)
    setImporting(true)
    try {
      const result = await invoke('serials:import-commit', {
        csv,
        ...(confirmImeiWarnings ? { confirmImeiWarnings: true } : {})
      })
      await Promise.all(
        [
          'inventory:list',
          'inventory:movements',
          'inventory:list-adjustments',
          'products:list'
        ].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))
      )
      toast.success(
        `${result.deviceCount} ${result.deviceCount === 1 ? 'device was' : 'devices were'} added to stock (${result.adjustmentNumber}).`
      )
      onClose()
    } catch (failure) {
      const warnings = imeiWarningsFrom(failure)
      if (warnings && !confirmImeiWarnings) {
        setImporting(false)
        const keep = await confirm({
          title: 'Keep these IMEI numbers?',
          description: `${warnings.join('. ')}. They may have been typed wrongly. Keep them only if you have checked the numbers on the devices.`,
          confirmLabel: 'Keep and import'
        })
        if (keep) await importFile(true)
        return
      }
      setError(describeError(failure).message)
    } finally {
      setImporting(false)
    }
  }

  return (
    <Dialog
      open
      title="Import serial numbers from a file"
      description="Add devices that are already on the shelf, as opening stock. The whole file is checked first. If one row is wrong, nothing is imported."
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button onClick={onClose} disabled={importing}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon={<Upload />}
            loading={importing}
            disabled={!preview?.canImport || checking}
            onClick={() => void importFile()}
          >
            {preview?.canImport
              ? `Import ${preview.deviceCount} ${preview.deviceCount === 1 ? 'device' : 'devices'}`
              : 'Import devices'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-bg-subtle p-3 text-sm">
          <span className="text-fg-muted">
            One row for each device: the product&apos;s SKU or barcode, the serial number, and a
            second IMEI for a Dual-SIM phone.
          </span>
          <Button size="sm" icon={<Download />} onClick={downloadTemplate}>
            Download CSV template
          </Button>
        </div>

        {error && <Alert tone="danger">{error}</Alert>}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
          <Field label="Choose CSV file (.csv)">
            <input
              type="file"
              accept=".csv,text/csv"
              aria-label="Choose CSV file"
              onChange={(event) => void chooseFile(event)}
              className="block w-full text-sm text-fg file:mr-3 file:rounded-md file:border file:border-border file:bg-bg-subtle file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-fg"
            />
          </Field>
          <div className="flex items-end">
            <Button
              icon={<FileSpreadsheet />}
              loading={checking}
              disabled={!csv.trim()}
              onClick={() => void check(csv)}
            >
              Check the file
            </Button>
          </div>
        </div>

        <Field
          label="CSV content"
          hint="You can also paste or edit the rows here, then check them."
        >
          <TextArea
            rows={4}
            spellCheck={false}
            className="font-mono"
            value={csv}
            placeholder="sku,serial_primary,serial_secondary"
            onChange={(event) => {
              setCsv(event.target.value)
              setPreview(null)
            }}
          />
        </Field>

        {preview && (
          <div className="space-y-3" role="status">
            {preview.errors.length > 0 ? (
              <Alert tone="danger" title="Fix these before importing">
                <p>
                  {preview.errors.length} {preview.errors.length === 1 ? 'problem' : 'problems'} in{' '}
                  {preview.rowCount} {preview.rowCount === 1 ? 'row' : 'rows'}. Nothing is imported
                  until the file is right.
                </p>
                <ul className="mt-2 space-y-0.5 text-sm">
                  {preview.errors.map((issue, index) => (
                    <li key={index}>
                      <strong className="font-medium">Row {issue.rowNumber}:</strong>{' '}
                      {issue.message}
                    </li>
                  ))}
                </ul>
              </Alert>
            ) : preview.rowCount === 0 ? (
              <Alert tone="warning">The file has no devices.</Alert>
            ) : (
              <Alert tone="success" title="The file is good">
                {`${preview.deviceCount} ${preview.deviceCount === 1 ? 'device' : 'devices'} ready to import: `}
                {preview.products.map((p) => `${p.name} (${p.count})`).join(', ')}.
              </Alert>
            )}
            {preview.warnings.length > 0 && (
              <Alert tone="warning" title="Check these IMEI numbers">
                <ul className="space-y-0.5 text-sm">
                  {preview.warnings.map((issue, index) => (
                    <li key={index}>
                      <strong className="font-medium">Row {issue.rowNumber}:</strong>{' '}
                      {issue.message}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-sm">You are asked to confirm before these are imported.</p>
              </Alert>
            )}
          </div>
        )}
      </div>
    </Dialog>
  )
}
