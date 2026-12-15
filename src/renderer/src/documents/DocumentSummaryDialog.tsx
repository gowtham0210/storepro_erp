import type { SalesDocumentDetail } from '@shared/ipc/contract'
import { formatQuantity } from '@shared/quantity'
import { formatStoreTime } from '@shared/storeTime'
import { Alert, Badge, Button, Dialog, Money } from '../components/ui'
import { useStoreTimeZone } from '../store/storeContext'
import { DOCUMENT_WORDS } from './documentWords'

const STATUS: Record<SalesDocumentDetail['status'], string> = {
  open: 'Open',
  partial: 'Part invoiced',
  closed: 'Invoiced',
  cancelled: 'Cancelled'
}

/**
 * Phase C, M31-07: a quotation, sale order or challan that can no longer be changed, because some of
 * it is on an invoice or it was cancelled. It shows what it holds, how much is invoiced, and the
 * invoices it is on.
 */
export function DocumentSummaryDialog({
  document,
  onClose
}: {
  document: SalesDocumentDetail
  onClose: () => void
}): React.JSX.Element {
  const timeZone = useStoreTimeZone()
  const words = DOCUMENT_WORDS[document.kind]
  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={`${words.singular} ${document.documentNumber}`}
      description={`${document.customerName ?? 'No customer'} · ${formatStoreTime(document.issuedAt, timeZone, 'date')} · ${STATUS[document.status]}`}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      <div className="space-y-4">
        {document.status === 'cancelled' ? (
          <Alert tone="danger" title="Cancelled">
            {document.cancelReason ?? 'No reason was written down.'}
          </Alert>
        ) : (
          <Alert tone="info">
            {`This ${words.singular.toLowerCase()} has been put on an invoice, so it can't be changed or cancelled. Void the invoice to open it again.`}
          </Alert>
        )}

        <table aria-label="Items" className="w-full text-left text-sm">
          <thead className="text-fg-muted">
            <tr>
              <th className="py-1">Item</th>
              <th className="py-1 text-right">Quantity</th>
              <th className="py-1 text-right">Invoiced</th>
              <th className="py-1 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {document.lines.map((line) => (
              <tr key={line.documentItemId} className="border-t border-border">
                <td className="py-1">{line.description}</td>
                <td className="py-1 text-right">
                  {formatQuantity(line.quantityMilli)} {line.unitCode}
                </td>
                <td className="py-1 text-right">{formatQuantity(line.invoicedMilli)}</td>
                <td className="py-1 text-right">
                  <Money minor={line.totalMinor} />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-border font-medium">
              <td className="py-1" colSpan={3}>
                Total
              </td>
              <td className="py-1 text-right">
                <Money minor={document.grandTotalMinor} />
              </td>
            </tr>
          </tfoot>
        </table>

        <div>
          <div className="mb-1 font-medium">Invoices</div>
          {document.invoices.length === 0 ? (
            <p className="text-fg-muted">Not on any invoice.</p>
          ) : (
            <ul
              aria-label="Invoices"
              className="divide-y divide-border rounded-md border border-border"
            >
              {document.invoices.map((invoice) => (
                <li key={invoice.saleId} className="flex items-center gap-3 p-2">
                  <span className="font-mono">{invoice.invoiceNumber}</span>
                  <span className="text-fg-muted">
                    {formatStoreTime(invoice.completedAt, timeZone, 'date')}
                  </span>
                  <span>{formatQuantity(invoice.quantityMilli)} of the goods</span>
                  {invoice.voided && <Badge tone="warning">Voided</Badge>}
                </li>
              ))}
            </ul>
          )}
        </div>

        {document.advances.length > 0 && (
          <div>
            <div className="mb-1 font-medium">Advances</div>
            <ul
              aria-label="Advances"
              className="divide-y divide-border rounded-md border border-border"
            >
              {document.advances.map((advance) => (
                <li key={advance.customerReceiptId} className="flex items-center gap-3 p-2">
                  <span className="font-mono">{advance.receiptNumber}</span>
                  <span className="text-fg-muted">{advance.methodName}</span>
                  <Money minor={advance.amountMinor} />
                  {advance.reversed && <Badge tone="warning">Reversed</Badge>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Dialog>
  )
}
