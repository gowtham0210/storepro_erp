import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { PackageMinus, Receipt, Undo2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type {
  SupplierBill,
  SupplierCreditNote,
  SupplierCreditNoteDetail,
  SupplierSummary
} from '@shared/ipc/contract'
import { formatMoney, parseMoney, toDecimalString } from '@shared/money'
import { formatQuantity } from '@shared/quantity'
import { formatBusinessDate } from '@shared/supplierDocuments'
import { useCan } from '../auth/permissions'
import { useManagerApproval } from '../auth/ManagerApproval'
import {
  Alert,
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Money,
  NumberInput,
  Spinner,
  TextInput,
  useCurrency,
  useToast,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { refreshSupplierReturns } from './refresh'
import { SendGoodsBackDialog, SupplierCreditNoteDialog } from './SupplierReturnForms'

const noteKind = (note: Pick<SupplierCreditNote, 'kind'>): string =>
  note.kind === 'return' ? 'Goods sent back' : 'Credit note'

function NoteStatus({ note }: { note: SupplierCreditNote }): React.JSX.Element {
  if (note.reversed) return <Badge tone="danger">Reversed</Badge>
  if (note.availableMinor === 0) return <Badge tone="success">Used on bills</Badge>
  if (note.allocatedMinor > 0) return <Badge tone="warning">Part used</Badge>
  return <Badge>Credit to use</Badge>
}

/**
 * M15-13, M15-14: a supplier's returns and credit notes. Send goods back, record a credit
 * note, open one to see its lines, set the credit against bills, or reverse it.
 */
export function SupplierReturnsDialog({
  supplier,
  onClose
}: {
  supplier: SupplierSummary
  onClose: () => void
}): React.JSX.Element {
  const can = useCan()
  const canRecord = can('purchase.return') && supplier.active
  const [sending, setSending] = useState(false)
  const [adding, setAdding] = useState(false)
  const [openId, setOpenId] = useState<number | null>(null)

  const notes = useQuery({
    queryKey: ['suppliers:list-credit-notes', { supplierId: supplier.supplierId }],
    queryFn: () => invoke('suppliers:list-credit-notes', { supplierId: supplier.supplierId }),
    placeholderData: keepPreviousData
  })

  const columns: Column<SupplierCreditNote>[] = [
    {
      id: 'number',
      header: 'Document',
      cell: (n) => (
        <div>
          <span className="font-medium">{n.creditNoteNumber}</span>
          <div className="text-sm text-fg-muted">
            {noteKind(n)}
            {n.supplierReference && ` · Supplier ref. ${n.supplierReference}`}
          </div>
        </div>
      )
    },
    { id: 'date', header: 'Date', cell: (n) => formatBusinessDate(n.issuedOn) },
    {
      id: 'amount',
      header: 'Amount',
      align: 'right',
      cell: (n) => <Money minor={n.totalMinor} />
    },
    {
      id: 'credit',
      header: 'Credit left',
      align: 'right',
      cell: (n) =>
        n.availableMinor > 0 ? (
          <Money minor={n.availableMinor} />
        ) : (
          <span className="text-fg-muted">–</span>
        )
    },
    { id: 'status', header: 'Status', cell: (n) => <NoteStatus note={n} /> },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      cell: (n) => (
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Details of ${n.creditNoteNumber}`}
          onClick={() => setOpenId(n.supplierCreditNoteId)}
        >
          Details
        </Button>
      )
    }
  ]

  return (
    <>
      <Dialog
        open
        size="lg"
        onClose={onClose}
        title={`Returns and credit notes: ${supplier.name}`}
        description="Goods sent back to this supplier, and credit they have given you."
        footer={<Button onClick={onClose}>Close</Button>}
      >
        <div className="space-y-4">
          {canRecord && (
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" icon={<PackageMinus />} onClick={() => setSending(true)}>
                Send goods back
              </Button>
              <Button icon={<Receipt />} onClick={() => setAdding(true)}>
                Add credit note
              </Button>
            </div>
          )}
          {notes.error ? (
            <Alert tone="danger">{describeError(notes.error).message}</Alert>
          ) : (
            <DataTable
              caption={`Returns and credit notes: ${supplier.name}`}
              columns={columns}
              rows={notes.data?.items ?? []}
              getRowId={(n) => n.supplierCreditNoteId}
              loading={notes.isPending}
              empty={
                <EmptyState
                  icon={<PackageMinus />}
                  title="No returns or credit notes yet"
                  description="Goods sent back and credit from this supplier will appear here."
                />
              }
            />
          )}
        </div>
      </Dialog>
      {sending && <SendGoodsBackDialog supplier={supplier} onClose={() => setSending(false)} />}
      {adding && <SupplierCreditNoteDialog supplier={supplier} onClose={() => setAdding(false)} />}
      {openId !== null && (
        <CreditNoteDetailDialog
          supplierCreditNoteId={openId}
          supplier={supplier}
          onClose={() => setOpenId(null)}
        />
      )}
    </>
  )
}

function CreditNoteDetailDialog({
  supplierCreditNoteId,
  supplier,
  onClose
}: {
  supplierCreditNoteId: number
  supplier: SupplierSummary
  onClose: () => void
}): React.JSX.Element {
  const can = useCan()
  const currency = useCurrency()
  const [using, setUsing] = useState(false)
  const [reversing, setReversing] = useState(false)
  const note = useQuery({
    queryKey: ['suppliers:get-credit-note', { supplierCreditNoteId }],
    queryFn: () => invoke('suppliers:get-credit-note', { supplierCreditNoteId })
  })
  const data = note.data
  const canUse = can('purchase.return') && !data?.reversed
  // Someone without purchase.return may still ask a manager to approve a reversal.
  const canReverse = (can('purchase.return') || can('supplier.manage')) && !data?.reversed

  return (
    <>
      <Dialog
        open
        size="md"
        onClose={onClose}
        title={data ? `${data.creditNoteNumber} · ${noteKind(data)}` : 'Credit note'}
        description={supplier.name}
        footer={
          <>
            {data && canReverse && (
              <Button variant="danger" icon={<Undo2 />} onClick={() => setReversing(true)}>
                Reverse
              </Button>
            )}
            {data && canUse && <Button onClick={() => setUsing(true)}>Use against bills</Button>}
            <Button onClick={onClose}>Close</Button>
          </>
        }
      >
        {note.error ? (
          <Alert tone="danger">{describeError(note.error).message}</Alert>
        ) : !data ? (
          <Spinner label="Loading" />
        ) : (
          <div className="space-y-4">
            <p>
              <NoteStatus note={data} /> {formatBusinessDate(data.issuedOn)}
              {data.supplierReference && ` · Supplier ref. ${data.supplierReference}`}
              {data.reason && <span className="block text-fg-muted">{data.reason}</span>}
            </p>
            <table className="w-full text-sm">
              <caption className="sr-only">Lines</caption>
              <thead>
                <tr className="text-left text-fg-muted">
                  <th scope="col" className="py-1 font-normal">
                    What
                  </th>
                  <th scope="col" className="py-1 text-right font-normal">
                    Amount
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.lines.map((line) => (
                  <tr key={line.lineNumber} className="border-t border-border">
                    <td className="py-1">
                      {line.description}
                      {line.quantityMilli !== null && (
                        <span className="block text-fg-muted">
                          {formatQuantity(line.quantityMilli)} {line.unitCode}
                          {line.unitCostMinor !== null && (
                            <>
                              {' '}
                              × <Money minor={line.unitCostMinor} />
                            </>
                          )}
                          {line.receiptNumber && ` · from ${line.receiptNumber}`}
                        </span>
                      )}
                      {line.devices.length > 0 && (
                        <ul className="mt-1 text-sm text-fg-muted">
                          {line.devices.map((device) => (
                            <li key={device.serialPrimary}>
                              <span className="font-mono">{device.serialPrimary}</span>
                              {device.serialSecondary && (
                                <span className="font-mono"> / {device.serialSecondary}</span>
                              )}
                              {device.faulty && ' · faulty, stock was not lowered'}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="py-1 text-right">
                      <Money minor={line.amountMinor} />
                      {line.gstMinor !== 0 && (
                        <span className="block text-fg-muted tabular">
                          includes GST {formatMoney(line.gstMinor, currency)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-border font-medium">
                  <td className="py-1">Total</td>
                  <td className="py-1 text-right">
                    <Money minor={data.totalMinor} />
                  </td>
                </tr>
              </tfoot>
            </table>

            {data.reversed && data.reversal ? (
              <Alert tone="warning" title="This was reversed">
                {data.reversal.reason}
                {data.kind === 'return' && ' The goods are back in stock.'}
              </Alert>
            ) : (
              <>
                <h3 className="font-medium">Set against bills</h3>
                {data.allocations.length === 0 ? (
                  <p className="text-fg-muted">
                    None yet. <Money minor={data.availableMinor} /> is credit you can use on a bill.
                  </p>
                ) : (
                  <ul className="text-sm">
                    {data.allocations.map((a) => (
                      <li key={a.goodsReceiptId}>
                        {a.receiptNumber}
                        {a.supplierInvoiceNumber && ` · Bill ${a.supplierInvoiceNumber}`}:{' '}
                        <Money minor={a.amountMinor} />
                      </li>
                    ))}
                    {data.availableMinor > 0 && (
                      <li className="text-fg-muted">
                        <Money minor={data.availableMinor} /> still to use
                      </li>
                    )}
                  </ul>
                )}
              </>
            )}
          </div>
        )}
      </Dialog>
      {using && data && <UseCreditDialog note={data} onClose={() => setUsing(false)} />}
      {reversing && data && <ReverseNoteDialog note={data} onClose={() => setReversing(false)} />}
    </>
  )
}

/**
 * Set a credit note against bills. Each bill shows what is still owed on it; type how much
 * of the credit goes to it. What the note leaves over stays as credit for a later bill.
 */
function UseCreditDialog({
  note,
  onClose
}: {
  note: SupplierCreditNoteDetail
  onClose: () => void
}): React.JSX.Element {
  const currency = useCurrency()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const existing = useMemo(
    () => new Map(note.allocations.map((a) => [a.goodsReceiptId, a.amountMinor])),
    [note.allocations]
  )
  const [amounts, setAmounts] = useState<Record<number, string>>(() =>
    Object.fromEntries(
      note.allocations.map((a) => [
        a.goodsReceiptId,
        toDecimalString(a.amountMinor, currency.minorUnits)
      ])
    )
  )

  const bills = useQuery({
    queryKey: ['suppliers:list-bills', { supplierId: note.supplierId, status: 'all' }],
    queryFn: () => invoke('suppliers:list-bills', { supplierId: note.supplierId, status: 'all' })
  })
  // What a bill can take: what is still owed, plus what this note already covers there.
  const rows = useMemo(
    () =>
      (bills.data ?? [])
        .map((bill) => ({
          bill,
          cap: bill.outstandingMinor + (existing.get(bill.goodsReceiptId) ?? 0)
        }))
        .filter(({ cap }) => cap > 0),
    [bills.data, existing]
  )

  const amountOf = (bill: SupplierBill): number => {
    const text = amounts[bill.goodsReceiptId]?.trim() ?? ''
    if (text === '') return 0
    try {
      return parseMoney(text, currency.minorUnits)
    } catch {
      return 0
    }
  }
  const total = rows.reduce((sum, { bill }) => sum + amountOf(bill), 0)

  const save = async (): Promise<void> => {
    setError(null)
    for (const { bill, cap } of rows) {
      if (amountOf(bill) > cap) {
        setError(`Only ${formatMoney(cap, currency)} can be set against ${bill.receiptNumber}.`)
        return
      }
    }
    if (total > note.totalMinor) {
      setError(`That is more than the credit note of ${formatMoney(note.totalMinor, currency)}.`)
      return
    }
    setBusy(true)
    try {
      await invoke('suppliers:set-credit-note-allocations', {
        supplierCreditNoteId: note.supplierCreditNoteId,
        allocations: rows
          .filter(({ bill }) => amountOf(bill) > 0)
          .map(({ bill }) => ({ goodsReceiptId: bill.goodsReceiptId, amountMinor: amountOf(bill) }))
      })
      toast.success(`${note.creditNoteNumber} was updated.`)
      await refreshSupplierReturns(queryClient)
      onClose()
    } catch (failure) {
      setError(describeError(failure).message)
      await queryClient.invalidateQueries({ queryKey: ['suppliers:list-bills'] })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      size="md"
      onClose={onClose}
      title={`Use ${note.creditNoteNumber} against bills`}
      description={`Credit note of ${formatMoney(note.totalMinor, currency)}. What you do not use stays as credit for a later bill.`}
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
        className="space-y-3"
      >
        {error && <Alert tone="danger">{error}</Alert>}
        {bills.error ? (
          <Alert tone="danger">{describeError(bills.error).message}</Alert>
        ) : bills.data === undefined ? (
          <Spinner label="Loading bills" />
        ) : rows.length === 0 ? (
          <p className="text-fg-muted">There are no unpaid bills to set it against.</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {rows.map(({ bill, cap }) => (
              <li key={bill.goodsReceiptId} className="flex items-center gap-3 p-2">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{bill.receiptNumber}</span>
                  {bill.supplierInvoiceNumber && (
                    <span className="text-fg-muted"> · Bill {bill.supplierInvoiceNumber}</span>
                  )}
                  <span className="block text-sm text-fg-muted">
                    Can take up to <Money minor={cap} />
                  </span>
                </span>
                <div className="w-36">
                  <Field label={`Amount for ${bill.receiptNumber}`}>
                    <NumberInput
                      value={amounts[bill.goodsReceiptId] ?? ''}
                      onValueChange={(value) =>
                        setAmounts({ ...amounts, [bill.goodsReceiptId]: value })
                      }
                      decimals={currency.minorUnits}
                      inputMode="decimal"
                    />
                  </Field>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p role="status" className="text-fg-muted">
          <Money minor={total} /> set against bills,{' '}
          <Money minor={Math.max(0, note.totalMinor - total)} /> kept as credit.
        </p>
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

function ReverseNoteDialog({
  note,
  onClose
}: {
  note: SupplierCreditNoteDetail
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
        invoke('suppliers:reverse-credit-note', {
          supplierCreditNoteId: note.supplierCreditNoteId,
          reason: reason.trim(),
          ...(overrideId === undefined ? {} : { overrideId })
        })
      )
      if (done === null) return
      toast.success(`${note.creditNoteNumber} was reversed.`)
      await refreshSupplierReturns(queryClient)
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
      title={`Reverse ${note.creditNoteNumber}?`}
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Keep it</Button>
          <Button variant="danger" loading={busy} onClick={() => void reverse()}>
            Reverse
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
          This adds <Money minor={note.totalMinor} className="font-semibold" /> back to what you owe
          {note.kind === 'return' ? ', and the goods come back into your stock' : ''}. Any bills it
          was set against show as unpaid again. It stays in the statement, marked as reversed. It
          can&apos;t be undone.
        </p>
        <Field
          label="Reason"
          required
          error={reasonError}
          hint="For example, supplier refused the goods"
        >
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
