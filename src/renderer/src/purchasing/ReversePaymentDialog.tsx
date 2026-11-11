import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useManagerApproval } from '../auth/ManagerApproval'
import { Alert, Button, Dialog, Field, Money, TextInput, useToast } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { refreshSupplierDues } from './refresh'

/**
 * M15-12, M15-17: undo a supplier payment entered by mistake. It needs a
 * reason; someone without `supplier.pay` asks a manager to approve it.
 */
export function ReversePaymentDialog({
  supplierPaymentId,
  paymentNumber,
  amountMinor,
  onClose
}: {
  supplierPaymentId: number
  paymentNumber: string
  amountMinor: number
  onClose: () => void
}): React.JSX.Element {
  const toast = useToast()
  const queryClient = useQueryClient()
  const withApproval = useManagerApproval()
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string | undefined>()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const reverse = async (): Promise<void> => {
    setError(null)
    if (reason.trim() === '') {
      setReasonError('Enter a reason')
      return
    }
    setReasonError(undefined)
    setBusy(true)
    try {
      const done = await withApproval((overrideId) =>
        invoke('suppliers:reverse-payment', {
          supplierPaymentId,
          reason: reason.trim(),
          ...(overrideId === undefined ? {} : { overrideId })
        })
      )
      if (done === null) return
      toast.success(`Payment ${paymentNumber} was reversed.`)
      await refreshSupplierDues(queryClient)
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
      size="sm"
      onClose={onClose}
      title={`Reverse payment ${paymentNumber}?`}
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Keep it</Button>
          <Button variant="danger" loading={busy} onClick={() => void reverse()}>
            Reverse payment
          </Button>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void reverse()
        }}
        className="space-y-4"
      >
        {error && <Alert tone="danger">{error}</Alert>}
        <p>
          This adds <Money minor={amountMinor} className="font-semibold" /> back to what you owe,
          and the bills it paid show as unpaid again. The payment stays in the statement, marked as
          reversed. It can&apos;t be undone.
        </p>
        <Field label="Reason" required error={reasonError} hint="For example, cheque bounced">
          <TextInput
            value={reason}
            maxLength={200}
            autoFocus
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
