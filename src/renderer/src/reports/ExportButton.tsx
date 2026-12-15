import { Download } from 'lucide-react'
import { useState } from 'react'
import type { ReportExportRequest } from '@shared/ipc/contract'
import { useCan } from '../auth/permissions'
import { Button, useToast } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'

/**
 * Save the report on screen as a CSV file (M22-03). The person picks where it
 * goes. Shown only to people who may export data.
 */
export function ExportButton({
  request,
  disabled = false
}: {
  request: ReportExportRequest
  disabled?: boolean
}): React.JSX.Element | null {
  const canExport = useCan()('data.export')
  const toast = useToast()
  const [busy, setBusy] = useState<'csv' | 'xlsx' | 'pdf' | null>(null)
  if (!canExport) return null

  const save = async (format: 'csv' | 'xlsx' | 'pdf'): Promise<void> => {
    setBusy(format)
    try {
      const result =
        format === 'csv'
          ? await invoke('reports:export', request)
          : await invoke('reports:export-as', { request, format })
      if (result.status === 'saved') {
        toast.success(
          `Saved ${result.fileName} (${result.rows} ${result.rows === 1 ? 'row' : 'rows'}).`
        )
      }
    } catch (failure) {
      toast.error(describeError(failure).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        icon={<Download />}
        loading={busy === 'csv'}
        disabled={disabled || busy !== null}
        onClick={() => void save('csv')}
      >
        Export CSV
      </Button>
      <Button
        size="sm"
        icon={<Download />}
        loading={busy === 'xlsx'}
        disabled={disabled || busy !== null}
        onClick={() => void save('xlsx')}
      >
        Export Excel
      </Button>
      <Button
        size="sm"
        icon={<Download />}
        loading={busy === 'pdf'}
        disabled={disabled || busy !== null}
        onClick={() => void save('pdf')}
      >
        Export PDF
      </Button>
    </div>
  )
}
