import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { FileDown, FileText, Printer, Undo2 } from 'lucide-react'
import { useState } from 'react'
import type {
  SupplierStatementEntry,
  SupplierStatementInput,
  SupplierSummary
} from '@shared/ipc/contract'
import { businessDateOf, isBusinessDate } from '@shared/storeTime'
import { describeStatementEntry, formatBusinessDate } from '@shared/supplierDocuments'
import {
  Alert,
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Money,
  TextInput,
  useToast,
  type Column
} from '../components/ui'
import { useCan } from '../auth/permissions'
import { invoke } from '../ipc/client'
import { isUnsavedPdf, useInvoicePrinting } from '../printing/invoiceA4'
import { ReversePaymentDialog } from './ReversePaymentDialog'
import { describeError } from '../lib/describeError'
import { useStoreTimeZone } from '../store/storeContext'

/** What is owed reads as a plain amount; an advance says so, never a minus sign. */
function Balance({ minor }: { minor: number }): React.JSX.Element {
  if (minor >= 0) return <Money minor={minor} />
  return (
    <span className="whitespace-nowrap">
      <Money minor={-minor} /> <span className="text-sm text-fg-muted">advance</span>
    </span>
  )
}

/**
 * M15-16: everything on a supplier's account for a range of dates, with the
 * balance after each line. The balance before the first date is brought
 * forward, so the closing balance always agrees with the account.
 */
export function SupplierStatementDialog({
  supplier,
  onClose
}: {
  supplier: SupplierSummary
  onClose: () => void
}): React.JSX.Element {
  const timeZone = useStoreTimeZone()
  const [today] = useState(() => businessDateOf(Date.now(), timeZone))
  const [from, setFrom] = useState('')
  const [to, setTo] = useState(today)
  const can = useCan()
  // supplier.pay reverses directly; an inventory operator asks a manager (M15-12).
  const canReverse = can('supplier.pay') || can('supplier.manage')
  const [reversing, setReversing] = useState<SupplierStatementEntry | null>(null)
  const toast = useToast()
  const [printing, setPrinting] = useState<string | null>(null)
  // A4-10: with the A4 printer on there are A4 buttons; as the only printer they are the only ones.
  const a4 = useInvoicePrinting()
  const receiptsOff = a4.enabled && a4.onlyPrinter

  /** M15-18: printing never changes the account, so a failure only needs saying. */
  const print = async (job: string, run: () => Promise<unknown>, done: string): Promise<void> => {
    setPrinting(job)
    try {
      const result = await run()
      // A closed "Save as PDF" window saves nothing and says nothing.
      if (isUnsavedPdf(result)) return
      toast.success(done)
    } catch (failure) {
      toast.error(
        `${job.includes('pdf') ? 'Could not save the PDF' : 'Could not print'}: ${describeError(failure).message}`
      )
    } finally {
      setPrinting(null)
    }
  }

  const fromValid = from === '' || isBusinessDate(from)
  const toValid = to === '' || isBusinessDate(to)
  const rangeError =
    fromValid && toValid && from !== '' && to !== '' && from > to
      ? 'The end date is before the start date'
      : null
  const ready = fromValid && toValid && rangeError === null

  const input: SupplierStatementInput = {
    supplierId: supplier.supplierId,
    ...(from ? { from } : {}),
    ...(to ? { to } : {})
  }
  const statement = useQuery({
    queryKey: ['suppliers:get-statement', input],
    queryFn: () => invoke('suppliers:get-statement', input),
    enabled: ready,
    placeholderData: keepPreviousData
  })
  const data = statement.data

  const columns: Column<SupplierStatementEntry>[] = [
    {
      id: 'date',
      header: 'Date',
      cell: (e) => <span className="whitespace-nowrap">{formatBusinessDate(e.date)}</span>
    },
    {
      id: 'entry',
      header: 'Entry',
      cell: (e) => {
        const { title, detail } = describeStatementEntry(e)
        return (
          <div>
            <span className="font-medium">{title}</span> {e.reversed && <Badge>Reversed</Badge>}
            {detail && <div className="text-sm text-fg-muted">{detail}</div>}
          </div>
        )
      }
    },
    {
      id: 'increase',
      header: 'Owed more',
      align: 'right',
      cell: (e) => (e.amountMinor > 0 ? <Money minor={e.amountMinor} /> : null)
    },
    {
      id: 'decrease',
      header: 'Owed less',
      align: 'right',
      cell: (e) => (e.amountMinor < 0 ? <Money minor={-e.amountMinor} /> : null)
    },
    {
      id: 'balance',
      header: 'Balance',
      align: 'right',
      cell: (e) => <Balance minor={e.balanceMinor} />
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      cell: (e) => {
        const paymentId = e.kind === 'payment' ? e.supplierPaymentId : null
        if (paymentId === null) return null
        const job = `voucher-${paymentId}`
        return (
          <span className="inline-flex gap-1">
            {!receiptsOff && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Printer />}
                aria-label={`Print voucher ${e.documentNumber ?? ''}`}
                loading={printing === job}
                onClick={() =>
                  void print(
                    job,
                    () =>
                      invoke('suppliers:print-payment-voucher', { supplierPaymentId: paymentId }),
                    `Voucher ${e.documentNumber ?? ''} sent to the printer.`
                  )
                }
              >
                Voucher
              </Button>
            )}
            {a4.enabled && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Printer />}
                aria-label={`Print ${receiptsOff ? '' : 'A4 '}voucher ${e.documentNumber ?? ''}`}
                loading={printing === `${job}-a4`}
                onClick={() =>
                  void print(
                    `${job}-a4`,
                    () =>
                      invoke('suppliers:print-payment-voucher-a4', {
                        supplierPaymentId: paymentId
                      }),
                    `Voucher ${e.documentNumber ?? ''} sent to the A4 printer.`
                  )
                }
              >
                {receiptsOff ? 'Voucher' : 'A4 voucher'}
              </Button>
            )}
            {a4.enabled && (
              <Button
                size="sm"
                variant="ghost"
                icon={<FileDown />}
                aria-label={`Save voucher ${e.documentNumber ?? ''} as PDF`}
                loading={printing === `${job}-pdf`}
                onClick={() =>
                  void print(
                    `${job}-pdf`,
                    () =>
                      invoke('suppliers:print-payment-voucher-a4', {
                        supplierPaymentId: paymentId,
                        pdf: true
                      }),
                    `Voucher ${e.documentNumber ?? ''} saved as a PDF.`
                  )
                }
              >
                PDF
              </Button>
            )}
            {canReverse && !e.reversed && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Undo2 />}
                aria-label={`Reverse payment ${e.documentNumber ?? ''}`}
                onClick={() => setReversing(e)}
              >
                Reverse
              </Button>
            )}
          </span>
        )
      }
    }
  ]

  const summary = data && [
    {
      id: 'start',
      label: data.from ? `Balance before ${formatBusinessDate(data.from)}` : 'Starting balance',
      minor: data.broughtForwardMinor,
      balance: true
    },
    { id: 'bills', label: 'Bills', minor: data.totals.billedMinor },
    { id: 'payments', label: 'Payments', minor: data.totals.paidMinor },
    ...(data.totals.creditedMinor !== 0
      ? [
          {
            id: 'credit-notes',
            label: 'Returns and credit notes',
            minor: data.totals.creditedMinor
          }
        ]
      : []),
    ...(data.totals.otherMinor !== 0
      ? [{ id: 'other', label: 'Opening balance and adjustments', minor: data.totals.otherMinor }]
      : []),
    {
      id: 'end',
      label: `Balance at the end of ${formatBusinessDate(data.to)}`,
      minor: data.closingBalanceMinor,
      balance: true
    }
  ]

  return (
    <>
      <Dialog
        open
        size="lg"
        onClose={onClose}
        title={`Statement for ${supplier.name}`}
        description="Bills, payments and other entries, with what you owe after each one."
        footer={
          <>
            {!receiptsOff && (
              <Button
                icon={<Printer />}
                disabled={!ready || !data}
                loading={printing === 'statement'}
                onClick={() =>
                  void print(
                    'statement',
                    () => invoke('suppliers:print-statement', input),
                    'Statement sent to the printer.'
                  )
                }
              >
                Print statement
              </Button>
            )}
            {a4.enabled && (
              <Button
                icon={<Printer />}
                disabled={!ready || !data}
                loading={printing === 'statement-a4'}
                onClick={() =>
                  void print(
                    'statement-a4',
                    () => invoke('suppliers:print-statement-a4', input),
                    'Statement sent to the A4 printer.'
                  )
                }
              >
                {receiptsOff ? 'Print statement' : 'Print A4 statement'}
              </Button>
            )}
            {a4.enabled && (
              <Button
                icon={<FileDown />}
                disabled={!ready || !data}
                loading={printing === 'statement-pdf'}
                aria-label="Save statement as PDF"
                onClick={() =>
                  void print(
                    'statement-pdf',
                    () => invoke('suppliers:print-statement-a4', { ...input, pdf: true }),
                    'Statement saved as a PDF.'
                  )
                }
              >
                Save as PDF
              </Button>
            )}
            <Button variant="primary" onClick={onClose}>
              Close
            </Button>
          </>
        }
      >
        <form
          aria-label="Statement dates"
          onSubmit={(event) => event.preventDefault()}
          className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <Field
            label="From"
            hint="Leave empty to start from the first entry"
            error={fromValid ? undefined : 'Enter a real date'}
          >
            <TextInput
              type="date"
              value={from}
              max={today}
              onChange={(e) => setFrom(e.target.value)}
            />
          </Field>
          <Field label="To" error={toValid ? (rangeError ?? undefined) : 'Enter a real date'}>
            <TextInput type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </form>

        {statement.error ? (
          <Alert tone="danger" title={describeError(statement.error).title}>
            {describeError(statement.error).message}
          </Alert>
        ) : (
          <>
            {summary && (
              <section aria-label="Statement summary" className="mb-4">
                <dl className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-md border border-border p-3 sm:grid-cols-3">
                  {summary.map((item) => (
                    <div key={item.id}>
                      <dt className="text-sm text-fg-muted">{item.label}</dt>
                      <dd className={item.balance ? 'font-medium' : undefined}>
                        {item.balance ? (
                          <Balance minor={item.minor} />
                        ) : (
                          <Money minor={item.minor} />
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
            <DataTable
              caption={`Statement for ${supplier.name}`}
              columns={columns}
              rows={data?.entries ?? []}
              getRowId={(e) => e.key}
              loading={statement.isPending && ready}
              empty={
                <EmptyState
                  icon={<FileText />}
                  title="Nothing in these dates"
                  description="There are no bills, payments or other entries for this supplier between these dates."
                />
              }
            />
          </>
        )}
      </Dialog>
      {reversing && reversing.supplierPaymentId !== null && (
        <ReversePaymentDialog
          supplierPaymentId={reversing.supplierPaymentId}
          paymentNumber={reversing.documentNumber ?? ''}
          amountMinor={-reversing.amountMinor}
          onClose={() => setReversing(null)}
        />
      )}
    </>
  )
}
