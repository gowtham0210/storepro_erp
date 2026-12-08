import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { CreditNoteA4Document } from '@shared/creditNoteA4'
import { useManagerApproval } from '../auth/ManagerApproval'
import { Alert, Button, Spinner, useToast } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'

/** Which return a credit note is for: one on an invoice, or one without. */
export type CreditNoteRef = { saleReturnId: number } | { noInvoiceReturnId: number }

/**
 * The credit note as the page will read, drawn as a small white sheet. Like the invoice preview
 * it is drawn from the document, because the app's security rules allow no frames (A4-06).
 */
export function CreditNotePagePreview({
  note,
  label = 'A4 credit note preview'
}: {
  note: CreditNoteA4Document
  label?: string
}): React.JSX.Element {
  return (
    <div
      role="group"
      aria-label={label}
      className="max-h-96 overflow-auto rounded border border-border bg-white p-4 text-[11px] leading-snug text-black shadow-sm"
    >
      {note.isReprint && (
        <div className="mb-2 border-2 border-black py-1 text-center text-xs font-bold tracking-widest">
          DUPLICATE / REPRINT
        </div>
      )}

      <div className="flex justify-between gap-4">
        <div>
          <div className="text-sm font-bold uppercase">{note.store.name}</div>
          {note.store.addressLines.map((line, at) => (
            <div key={`${at}-${line}`}>{line}</div>
          ))}
          {note.store.contactLine && <div>{note.store.contactLine}</div>}
          {note.store.taxId && (
            <div>
              {note.store.taxIdLabel}: {note.store.taxId}
            </div>
          )}
        </div>
        <div className="text-right">
          <div className="text-sm font-bold">{note.title}</div>
          <div>Credit note no. {note.creditNoteNumber}</div>
          <div>{note.dateText}</div>
          <div>Against invoice: {note.againstText}</div>
          <div>Handled by: {note.handledBy}</div>
          {note.approvedBy && <div>Approved by: {note.approvedBy}</div>}
          {note.placeOfSupply && <div>Place of supply: {note.placeOfSupply}</div>}
        </div>
      </div>

      <div className="mt-3 rounded border border-black/60 p-2">
        <div className="text-[9px] font-semibold uppercase text-black/60">Credit to</div>
        <div className="font-bold">{note.creditTo.name}</div>
        {note.creditTo.addressLines.map((line, at) => (
          <div key={`${at}-${line}`}>{line}</div>
        ))}
        {note.creditTo.phone && <div>Ph: {note.creditTo.phone}</div>}
        {note.creditTo.taxId && (
          <div>
            {note.store.taxIdLabel}: {note.creditTo.taxId}
          </div>
        )}
      </div>

      <table aria-label="Items returned" className="mt-3 w-full border-collapse text-[10px]">
        <thead>
          <tr className="border-y border-black bg-neutral-100 text-right">
            <th className="p-1 text-left">#</th>
            <th className="p-1 text-left">Item returned</th>
            <th className="p-1">Qty</th>
            <th className="p-1">Rate</th>
            {note.showTax && <th className="p-1">Tax</th>}
            <th className="p-1">Credit</th>
          </tr>
        </thead>
        <tbody>
          {note.lines.map((line) => (
            <tr key={line.number} className="border-b border-black/20 align-top text-right">
              <td className="p-1 text-left">{line.number}</td>
              <td className="p-1 text-left">
                {line.description}
                {line.detailLines.map((detail, at) => (
                  <div key={`${at}-${detail}`} className="text-[9px] text-black/70">
                    {detail}
                  </div>
                ))}
              </td>
              <td className="p-1 whitespace-nowrap">{line.quantityText}</td>
              <td className="p-1 whitespace-nowrap">{line.rateText}</td>
              {note.showTax && <td className="p-1 whitespace-nowrap">{line.taxText}</td>}
              <td className="p-1 whitespace-nowrap">{line.creditText}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-3 ml-auto w-64 space-y-0.5">
        {note.totals.map((total) => (
          <div
            key={total.label}
            className={`flex justify-between ${total.strong ? 'border-t border-black pt-1 text-xs font-bold' : ''}`}
          >
            <span>{total.label}</span>
            <span>{total.value}</span>
          </div>
        ))}
      </div>
      <div className="mt-2 font-semibold">{note.amountInWords}</div>

      {note.refunds.length > 0 && (
        <div className="mt-2 border-t border-black/30 pt-1">
          {note.refunds.map((refund, at) => (
            <div key={`${at}-${refund.label}`}>
              <div className="flex justify-between">
                <span>{refund.label}</span>
                <span>{refund.value}</span>
              </div>
              {refund.note && <div className="text-[9px] text-black/70">{refund.note}</div>}
            </div>
          ))}
        </div>
      )}

      <div className="mt-3 space-y-0.5 text-[10px] text-black/80">
        {note.notes.map((text, at) => (
          <p key={`${at}-${text}`}>{text}</p>
        ))}
      </div>
      <div className="mt-6 flex items-end justify-between text-[10px] text-black/70">
        <span>This is a computer-generated credit note.</span>
        <span className="border-t border-black px-6 pt-0.5 text-center">
          {note.signatory}
          <br />
          Authorised signatory
        </span>
      </div>
    </div>
  )
}

/**
 * Printing the A4 credit note of one return (A4-08). The screen decides whether this print is the
 * original or a duplicate, because it knows whether the receipt was already printed; this hook asks
 * a manager when a duplicate needs approval, and says when the return is saved but the page did not
 * print.
 */
export function useCreditNoteA4({
  target,
  returnNumber,
  asReprint,
  onOriginalPrinted
}: {
  target: CreditNoteRef
  returnNumber: string | undefined
  asReprint: boolean
  onOriginalPrinted: () => void
}) {
  const toast = useToast()
  const withApproval = useManagerApproval()
  const [printing, setPrinting] = useState(false)
  const [savingPdf, setSavingPdf] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showPreview, setShowPreview] = useState(false)

  const preview = useQuery({
    queryKey: ['returns:preview-credit-note', target, asReprint],
    queryFn: () => invoke('returns:preview-credit-note', { ...target, isReprint: asReprint }),
    enabled: showPreview
  })

  /** Prints the credit note, or (A4-14) saves the same page as a PDF file. */
  const send = async (pdf: boolean): Promise<void> => {
    setError(null)
    if (pdf) setSavingPdf(true)
    else setPrinting(true)
    try {
      const result = await withApproval((overrideId) =>
        invoke('returns:print-credit-note', {
          ...target,
          isReprint: asReprint,
          ...(pdf ? { pdf: true } : {}),
          ...(overrideId === undefined ? {} : { overrideId })
        })
      )
      if (!result) return
      // A closed save window saves nothing and says nothing.
      if (!result.printed) return
      if (!asReprint) onOriginalPrinted()
      setShowPreview(true)
      toast.success(
        pdf
          ? `Credit note ${returnNumber ?? ''} saved as a PDF${asReprint ? ' (Duplicate)' : ''}.`
          : asReprint
            ? `Reprinted credit note ${returnNumber ?? ''} on A4 (Duplicate).`
            : `Printed credit note ${returnNumber ?? ''} on A4.`
      )
    } catch (failure) {
      setError(
        pdf
          ? `The return is saved, but the PDF was not saved. ${describeError(failure).message}`
          : `The return is saved, but the credit note did not print. ${describeError(failure).message}`
      )
    } finally {
      setPrinting(false)
      setSavingPdf(false)
    }
  }
  const print = (): Promise<void> => send(false)
  const savePdf = (): Promise<void> => send(true)

  return { print, printing, savePdf, savingPdf, error, showPreview, setShowPreview, preview }
}

/** The "Show credit note" button and the page it opens. */
export function CreditNotePreviewSection({
  state
}: {
  state: ReturnType<typeof useCreditNoteA4>
}): React.JSX.Element {
  const { showPreview, setShowPreview, preview } = state
  return (
    <div>
      <Button size="sm" variant="ghost" onClick={() => setShowPreview(!showPreview)}>
        {showPreview ? 'Hide A4 credit note' : 'Show A4 credit note'}
      </Button>
      {showPreview &&
        (preview.data ? (
          <CreditNotePagePreview
            note={preview.data.document}
            label={
              preview.data.isReprint ? 'Duplicate A4 credit note preview' : 'A4 credit note preview'
            }
          />
        ) : preview.error ? (
          <Alert tone="danger">{describeError(preview.error).message}</Alert>
        ) : (
          <Spinner label="Loading credit note" />
        ))}
    </div>
  )
}
