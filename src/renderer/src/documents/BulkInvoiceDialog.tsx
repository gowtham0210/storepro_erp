import { useQueries } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import type { SalesDocumentKind, SalesDocumentSummary } from '@shared/ipc/contract'
import { formatStoreTime } from '@shared/storeTime'
import { useCan } from '../auth/permissions'
import { Alert, Badge, Button, Dialog, Money, Spinner } from '../components/ui'
import { CustomerBar, CustomerPickerDialog, type PickedCustomer } from '../customers/CustomerPicker'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { useStoreTimeZone } from '../store/storeContext'
import { DOCUMENT_WORDS } from './documentWords'

const KINDS: SalesDocumentKind[] = ['sale_order', 'delivery_challan']

/**
 * Phase C, M31-06: pick a customer, tick the open sale orders and delivery challans to put on one
 * invoice, and open Billing with all of them. Different prices, states or delivery addresses are
 * pointed out on the bill.
 */
export function BulkInvoiceDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const timeZone = useStoreTimeZone()
  const navigate = useNavigate()
  const can = useCan()
  const kinds = KINDS.filter((kind) => can(DOCUMENT_WORDS[kind].permission))
  const [customer, setCustomer] = useState<PickedCustomer | null>(null)
  const [picking, setPicking] = useState(true)
  const [chosen, setChosen] = useState<number[]>([])

  const lists = useQueries({
    queries: kinds.map((kind) => ({
      queryKey: ['documents:list', 'bulk', kind, customer?.customerId],
      queryFn: () =>
        invoke('documents:list', {
          kind,
          customerId: customer?.customerId ?? 0,
          status: 'unfinished',
          limit: 100
        }),
      enabled: customer !== null
    }))
  })
  const rows: SalesDocumentSummary[] = lists
    .flatMap((q) => q.data?.items ?? [])
    .sort((a, b) => a.issuedAt - b.issuedAt)
  const loading = customer !== null && lists.some((q) => q.isPending)
  const failed = lists.find((q) => q.error)?.error

  const toggle = (id: number, on: boolean): void =>
    setChosen(on ? [...chosen, id] : chosen.filter((x) => x !== id))

  return (
    <>
      <Dialog
        open
        size="lg"
        onClose={onClose}
        title="One invoice from several documents"
        description="Choose a customer, then the sale orders and delivery challans to put on one invoice."
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button
              variant="primary"
              disabled={chosen.length === 0}
              onClick={() => {
                navigate('/billing', { state: { fromDocumentIds: chosen } })
                onClose()
              }}
            >
              Make invoice
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <CustomerBar
            customer={customer}
            onChoose={() => setPicking(true)}
            onClear={() => {
              setCustomer(null)
              setChosen([])
            }}
          />
          {failed ? (
            <Alert tone="danger">{describeError(failed).message}</Alert>
          ) : customer === null ? (
            <p className="text-fg-muted">Choose the customer first.</p>
          ) : loading ? (
            <Spinner label="Loading their documents" />
          ) : rows.length === 0 ? (
            <p className="text-fg-muted">
              {customer.name} has no open sale orders or delivery challans.
            </p>
          ) : (
            <fieldset>
              <legend className="mb-1 font-medium">Open documents of {customer.name}</legend>
              <ul className="divide-y divide-border rounded-md border border-border">
                {rows.map((doc) => (
                  <li key={doc.salesDocumentId}>
                    <label className="flex cursor-pointer items-center gap-3 p-2">
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={chosen.includes(doc.salesDocumentId)}
                        onChange={(event) => toggle(doc.salesDocumentId, event.target.checked)}
                      />
                      <span className="font-mono">{doc.documentNumber}</span>
                      <Badge>{DOCUMENT_WORDS[doc.kind].singular}</Badge>
                      <span className="text-fg-muted">
                        {formatStoreTime(doc.issuedAt, timeZone, 'date')}
                      </span>
                      {doc.status === 'partial' && <Badge tone="info">Part invoiced</Badge>}
                      <span className="ml-auto">
                        <Money minor={doc.grandTotalMinor} />
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          )}
        </div>
      </Dialog>
      {picking && (
        <CustomerPickerDialog
          onPick={(picked) => {
            setCustomer(picked)
            setChosen([])
            setPicking(false)
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  )
}
