import { useQuery } from '@tanstack/react-query'
import { FileDown, Mail, MessageCircle } from 'lucide-react'
import { useState } from 'react'
import type { ShareTarget } from '@shared/ipc/contract'
import {
  Alert,
  Button,
  Dialog,
  Field,
  Spinner,
  TextArea,
  TextInput,
  useToast
} from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError, fieldErrorsFrom } from '../lib/describeError'
import { isUnsavedPdf, useInvoicePrinting } from '../printing/invoiceA4'

/**
 * Phase D, M33-01 and M33-02: send a document to a customer by WhatsApp or email. There is no online
 * service: the message is put into WhatsApp or the mail program with the customer's number or
 * address, and the person sends it. The PDF is saved first and attached by hand, so the page is
 * exactly what would be printed.
 */
export function ShareDialog({
  target,
  onClose
}: {
  target: ShareTarget
  onClose: () => void
}): React.JSX.Element {
  const toast = useToast()
  const a4 = useInvoicePrinting()
  const preview = useQuery({
    queryKey: ['share:compose', target],
    queryFn: () => invoke('share:compose', target)
  })
  // What the person typed over the message, the number or the address.
  const [text, setText] = useState<string | null>(null)
  const [phone, setPhone] = useState<string | null>(null)
  const [email, setEmail] = useState<string | null>(null)
  const [busy, setBusy] = useState<'pdf' | 'whatsapp' | 'email' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const data = preview.data
  const message = text ?? data?.text ?? ''
  const number = phone ?? data?.phone ?? ''
  const address = email ?? data?.email ?? ''
  const label = data?.pdfName ?? 'Payment reminder'

  const savePdf = async (): Promise<void> => {
    setBusy('pdf')
    setError(null)
    try {
      const result =
        target.kind === 'invoice'
          ? await invoke('invoices:print', { saleId: target.saleId, pdf: true })
          : target.kind === 'document'
            ? await invoke('documents:print-a4', {
                salesDocumentId: target.salesDocumentId,
                pdf: true
              })
            : null
      if (result !== null && !isUnsavedPdf(result)) {
        setSaved(true)
        toast.success('The PDF was saved. Attach it to the message.')
      }
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setBusy(null)
    }
  }

  const open = async (via: 'whatsapp' | 'email'): Promise<void> => {
    if (!data) return
    setBusy(via)
    setError(null)
    try {
      await invoke('share:open', {
        via,
        phone: number.trim() === '' ? null : number,
        email: address.trim() === '' ? null : address,
        subject: data.subject,
        text: message,
        label
      })
      toast.info(
        via === 'whatsapp'
          ? 'WhatsApp is open with the message. Attach the PDF and send it.'
          : 'Your mail program is open with the message. Attach the PDF and send it.'
      )
    } catch (failure) {
      // A number or address that cannot be used comes back as a field message: show its words.
      const fields = fieldErrorsFrom(failure)
      setError(
        fields && Object.keys(fields).length > 0
          ? [...new Set(Object.values(fields))].join(' ')
          : describeError(failure).message
      )
    } finally {
      setBusy(null)
    }
  }

  const hasPage = data !== undefined && data.pdfName !== null
  return (
    <Dialog
      open
      size="md"
      onClose={onClose}
      title={`Send ${label}`}
      description="Save the PDF, then open WhatsApp or your mail program. The message is filled in for you."
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {preview.error ? (
        <Alert tone="danger">{describeError(preview.error).message}</Alert>
      ) : !data ? (
        <Spinner label="Writing the message" />
      ) : (
        <div className="space-y-4">
          {error && <Alert tone="danger">{error}</Alert>}
          {hasPage && (
            <div className="space-y-1">
              <Button
                icon={<FileDown />}
                loading={busy === 'pdf'}
                disabled={!a4.enabled}
                onClick={() => void savePdf()}
              >
                {saved ? 'Save the PDF again' : '1. Save the PDF'}
              </Button>
              {!a4.enabled && (
                <p className="text-sm text-fg-muted">
                  Switch on A4 invoices in Settings to save a PDF. You can still send the message.
                </p>
              )}
            </div>
          )}
          <Field label="Message">
            <TextArea
              rows={5}
              maxLength={1500}
              value={message}
              onChange={(e) => setText(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="WhatsApp number" hint="10 digits, or with the country code">
              <TextInput
                type="tel"
                value={number}
                maxLength={30}
                onChange={(e) => setPhone(e.target.value)}
              />
            </Field>
            <Field label="Email address">
              <TextInput
                type="email"
                value={address}
                maxLength={120}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              icon={<MessageCircle />}
              loading={busy === 'whatsapp'}
              disabled={busy !== null || number.trim() === '' || message.trim() === ''}
              onClick={() => void open('whatsapp')}
            >
              Open WhatsApp
            </Button>
            <Button
              icon={<Mail />}
              loading={busy === 'email'}
              disabled={busy !== null || address.trim() === '' || message.trim() === ''}
              onClick={() => void open('email')}
            >
              Open email
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  )
}
