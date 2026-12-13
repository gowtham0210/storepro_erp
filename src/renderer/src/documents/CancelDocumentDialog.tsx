import { useState } from 'react'
import type { SalesDocumentSummary } from '@shared/ipc/contract'
import { Alert, Button, Dialog, Field, TextInput, useToast } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'

/** Cancel a quotation, order or challan, with the reason written down. */
export function CancelDocumentDialog({
  document,
  label,
  onClose,
  onDone
}: {
  document: SalesDocumentSummary
  label: string
  onClose: () => void
  onDone: () => void
}): React.JSX.Element {
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (): Promise<void> => {
    if (reason.trim() === '') {
      setError('Say why it is cancelled.')
      return
    }
    setBusy(true)
    try {
      await invoke('documents:cancel', {
        salesDocumentId: document.salesDocumentId,
        reason: reason.trim()
      })
      toast.success(`${document.documentNumber} was cancelled.`)
      onDone()
      onClose()
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Cancel ${label} ${document.documentNumber}?`}
      description="It stays in the list as cancelled. It can't be opened again."
      footer={
        <>
          <Button onClick={onClose}>Keep it</Button>
          <Button variant="danger" loading={busy} onClick={() => void submit()}>
            Cancel {label}
          </Button>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
        className="space-y-3"
      >
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Reason" required>
          <TextInput
            value={reason}
            maxLength={200}
            autoFocus
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
