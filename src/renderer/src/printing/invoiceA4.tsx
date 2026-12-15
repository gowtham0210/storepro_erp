import { useQuery } from '@tanstack/react-query'
import type { InvoiceA4Document } from '@shared/invoiceA4'
import { invoke } from '../ipc/client'

/** What the screens need to know about the A4 invoice printer (A4-06). */
export interface InvoicePrinting {
  /** True once the setting is known. */
  settled: boolean
  /** The A4 buttons are shown: A4 invoices are switched on and a printer is chosen (any store). */
  enabled: boolean
  /** "This is my only printer": every bill prints on A4 and the receipt buttons are hidden. */
  onlyPrinter: boolean
  /** Print the invoice as soon as checkout completes. */
  autoPrint: boolean
}

const OFF: InvoicePrinting = { settled: true, enabled: false, onlyPrinter: false, autoPrint: false }

/**
 * The invoice printer setting, for the screens that print. Until A4 invoices are switched on (in any
 * store) `enabled` stays false and the screens look exactly as they did before.
 */
export function useInvoicePrinting(): InvoicePrinting {
  const config = useQuery({
    queryKey: ['printers:get-invoice-config'],
    queryFn: () => invoke('printers:get-invoice-config')
  })
  const settled = !config.isPending
  const data = config.data
  if (!data?.enabled || data.printerName === null) return { ...OFF, settled }
  return {
    settled,
    enabled: true,
    onlyPrinter: data.onlyPrinter,
    autoPrint: data.autoPrintAfterCheckout === 'invoice'
  }
}

/**
 * A4-14: true when a "Save as PDF" request ended because the person closed the save window. The
 * screen then says nothing, because nothing went wrong.
 */
export function isUnsavedPdf(result: unknown): boolean {
  return (
    typeof result === 'object' &&
    result !== null &&
    'savedTo' in result &&
    (result as { printed?: unknown }).printed === false
  )
}

/**
 * The invoice as the page will read, drawn as a small white sheet. The app cannot show the printer's
 * HTML in a frame (its security rules allow no frames and no inline styles), so the screen draws the
 * same text from the invoice document instead.
 */
export function InvoicePagePreview({
  invoice,
  label = 'A4 invoice preview'
}: {
  invoice: InvoiceA4Document
  label?: string
}): React.JSX.Element {
  const codes = invoice.taxSummary?.componentCodes ?? []
  return (
    <div
      role="group"
      aria-label={label}
      className="max-h-96 overflow-auto rounded border border-border bg-white p-4 text-[11px] leading-snug text-black shadow-sm"
    >
      {(invoice.isReprint || invoice.isVoided) && (
        <div className="mb-2 space-y-1">
          {invoice.isReprint && (
            <div className="border-2 border-black py-1 text-center text-xs font-bold tracking-widest">
              DUPLICATE / REPRINT
            </div>
          )}
          {invoice.isVoided && (
            <div className="border-2 border-black py-1 text-center text-xs font-bold tracking-widest">
              {invoice.voidedText}
            </div>
          )}
        </div>
      )}

      <div className="flex justify-between gap-4">
        <div>
          <div className="text-sm font-bold uppercase">{invoice.store.name}</div>
          {invoice.store.addressLines.map((line, at) => (
            <div key={`${at}-${line}`}>{line}</div>
          ))}
          {invoice.store.contactLine && <div>{invoice.store.contactLine}</div>}
          {invoice.store.taxId && (
            <div>
              {invoice.store.taxIdLabel}: {invoice.store.taxId}
            </div>
          )}
        </div>
        <div className="text-right">
          <div className="text-sm font-bold">{invoice.title}</div>
          <div>
            {invoice.numberLabel} {invoice.invoiceNumber}
          </div>
          <div>{invoice.dateText}</div>
          <div>
            {invoice.cashierLabel}: {invoice.cashierName}
          </div>
          {invoice.placeOfSupply && <div>Place of supply: {invoice.placeOfSupply}</div>}
        </div>
      </div>

      <div className="mt-3 rounded border border-black/60 p-2">
        <div className="text-[9px] font-semibold uppercase text-black/60">Bill to</div>
        <div className="font-bold">{invoice.billTo.name}</div>
        {invoice.billTo.addressLines.map((line, at) => (
          <div key={`${at}-${line}`}>{line}</div>
        ))}
        {invoice.billTo.phone && <div>Ph: {invoice.billTo.phone}</div>}
        {invoice.billTo.taxId && (
          <div>
            {invoice.store.taxIdLabel}: {invoice.billTo.taxId}
          </div>
        )}
        {invoice.shipTo && (
          <div className="mt-1 border-t border-dashed border-black/40 pt-1">
            <div className="text-[9px] font-semibold uppercase text-black/60">Ship to</div>
            {invoice.shipTo.map((line, at) => (
              <div key={`${at}-${line}`}>{line}</div>
            ))}
          </div>
        )}
      </div>

      <table aria-label="Invoice lines" className="mt-3 w-full border-collapse text-[10px]">
        <thead>
          <tr className="border-y border-black bg-neutral-100 text-right">
            <th className="p-1 text-left">#</th>
            <th className="p-1 text-left">Description</th>
            <th className="p-1 text-left">HSN</th>
            <th className="p-1">Qty</th>
            <th className="p-1">Rate</th>
            {invoice.showTax && <th className="p-1">Tax</th>}
            <th className="p-1">Amount</th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((line) => (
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
              <td className="p-1 text-left">{line.hsn ?? ''}</td>
              <td className="p-1 whitespace-nowrap">{line.quantityText}</td>
              <td className="p-1 whitespace-nowrap">{line.rateText}</td>
              {invoice.showTax && (
                <td className="p-1 whitespace-nowrap">
                  {line.taxText} ({line.taxRateText})
                </td>
              )}
              <td className="p-1 whitespace-nowrap">{line.totalText}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {invoice.taxSummary && (
        <div className="mt-2 text-[10px] text-black/80">
          Tax summary by HSN:{' '}
          {invoice.taxSummary.rows
            .map(
              (row) =>
                `${row.hsn ?? '-'} · taxable ${row.taxableText} · ${codes
                  .map((code, index) => {
                    const cell = row.cells[index]
                    return cell?.rateText ? `${code} ${cell.rateText} ${cell.amountText}` : null
                  })
                  .filter((part) => part !== null)
                  .join(', ')}`
            )
            .join('; ')}
        </div>
      )}

      <div className="mt-3 ml-auto w-64 space-y-0.5">
        {invoice.totals.map((total) => (
          <div
            key={total.label}
            className={`flex justify-between ${total.strong ? 'border-t border-black pt-1 text-xs font-bold' : ''}`}
          >
            <span>{total.label}</span>
            <span>{total.value}</span>
          </div>
        ))}
      </div>
      <div className="mt-2 font-semibold">{invoice.amountInWords}</div>

      {[...invoice.payments, ...invoice.refunds].length > 0 && (
        <div className="mt-2 border-t border-black/30 pt-1">
          {[...invoice.payments, ...invoice.refunds].map((payment, at) => (
            <div key={`${at}-${payment.label}`}>
              <div className="flex justify-between">
                <span>{payment.label}</span>
                <span>{payment.value}</span>
              </div>
              {payment.note && <div className="text-[9px] text-black/70">{payment.note}</div>}
            </div>
          ))}
        </div>
      )}

      <div className="mt-3 space-y-0.5 text-[10px] text-black/80">
        {invoice.notes.map((note, at) => (
          <p key={`${at}-${note}`}>{note}</p>
        ))}
      </div>
      {invoice.terms.length > 0 && (
        <div className="mt-3 text-[9px] text-black/80">
          <div className="font-semibold uppercase text-black/60">Terms and conditions</div>
          {invoice.terms.map((line, at) => (
            <p key={`${at}-${line}`}>{line}</p>
          ))}
        </div>
      )}
      <div className="mt-6 flex items-end justify-between text-[10px] text-black/70">
        <span>{invoice.autoNote}</span>
        {invoice.receivedBy && (
          <span className="border-t border-black px-6 pt-0.5 text-center">
            Received by
            <br />
            Name, signature and date
          </span>
        )}
        <span className="border-t border-black px-6 pt-0.5 text-center">
          {invoice.signatory}
          <br />
          {invoice.signatoryTitle}
        </span>
      </div>
    </div>
  )
}
