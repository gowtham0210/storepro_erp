import { useQuery } from '@tanstack/react-query'
import { FileDown, Printer } from 'lucide-react'
import { useState } from 'react'
import type { SalesDocumentSummary } from '@shared/ipc/contract'
import { Alert, Button, Dialog, Spinner, useToast } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { InvoicePagePreview, isUnsavedPdf } from '../printing/invoiceA4'

/** Phase C: see the A4 page of a quotation, order or challan, then print it or save it as a PDF. */
export function DocumentPrintDialog({
  document,
  onClose
}: {
  document: SalesDocumentSummary
  onClose: () => void
}): React.JSX.Element {
  const toast = useToast()
  const [busy, setBusy] = useState<'print' | 'pdf' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const preview = useQuery({
    queryKey: ['documents:preview-a4', document.salesDocumentId],
    queryFn: () => invoke('documents:preview-a4', { salesDocumentId: document.salesDocumentId })
  })

  const send = async (pdf: boolean): Promise<void> => {
    setBusy(pdf ? 'pdf' : 'print')
    setError(null)
    try {
      const result = await invoke('documents:print-a4', {
        salesDocumentId: document.salesDocumentId,
        pdf
      })
      if (isUnsavedPdf(result)) return
      toast.success(
        pdf
          ? `${document.documentNumber} was saved as a PDF.`
          : `${document.documentNumber} was sent to ${result.printerName}.`
      )
      onClose()
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={`Print ${document.documentNumber}`}
      description="This is how the page will look on A4 paper."
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button
            icon={<FileDown />}
            loading={busy === 'pdf'}
            disabled={busy !== null || !preview.data}
            onClick={() => void send(true)}
          >
            Save as PDF
          </Button>
          <Button
            variant="primary"
            icon={<Printer />}
            loading={busy === 'print'}
            disabled={busy !== null || !preview.data}
            onClick={() => void send(false)}
          >
            Print
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="danger">{error}</Alert>}
        {preview.data ? (
          <InvoicePagePreview invoice={preview.data.document} label="A4 page preview" />
        ) : preview.isError ? (
          <Alert tone="danger">{describeError(preview.error).message}</Alert>
        ) : (
          <Spinner label="Loading the page" />
        )}
      </div>
    </Dialog>
  )
}
