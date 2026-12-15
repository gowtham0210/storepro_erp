import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { FileDown, FileText, Printer, Undo2 } from 'lucide-react'
import { useState } from 'react'
import type {
  CustomerInvoice,
  CustomerReceipt,
  CustomerStatementEntry,
  CustomerStatementInput,
  CustomerSummary
} from '@shared/ipc/contract'
import { businessDateOf, isBusinessDate } from '@shared/storeTime'
import { describeAccountEntry } from '@shared/customerDocuments'
import { formatBusinessDate } from '@shared/supplierDocuments'
import { useCan } from '../auth/permissions'
import {
  Alert,
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Money,
  Spinner,
  TextInput,
  useToast,
  type Column
} from '../components/ui'
import { CustomerDevicesSection } from '../electronics/CustomerDevicesSection'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { useBusinessToday } from '../lib/useBusinessToday'
import { isUnsavedPdf, useInvoicePrinting } from '../printing/invoiceA4'
import { useStoreTimeZone } from '../store/storeContext'
import { ReverseRepaymentDialog } from './ReverseRepaymentDialog'

const DAY_MS = 24 * 60 * 60 * 1000

/** Whole days from one business date to another. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)
}

/** M17-15: print, and say how it went; printing never changes the account. */
function usePrint(): {
  printing: string | null
  print: (job: string, run: () => Promise<unknown>, done: string) => Promise<void>
} {
  const toast = useToast()
  const [printing, setPrinting] = useState<string | null>(null)
  return {
    printing,
    print: async (job, run, done) => {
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
  }
}

/** What is owed reads as a plain amount; credit held for the customer says so. */
function Balance({ minor }: { minor: number }): React.JSX.Element {
  if (minor >= 0) return <Money minor={minor} />
  return (
    <span className="whitespace-nowrap">
      <Money minor={-minor} /> <span className="text-sm text-fg-muted">credit held</span>
    </span>
  )
}

/**
 * M17-13: a customer's account: what they owe against their limit, the
 * invoices still unpaid and how old they are, their repayments, and every
 * entry with the running balance for a range of dates.
 */
export function CustomerAccountDialog({
  customer,
  onClose
}: {
  customer: CustomerSummary
  onClose: () => void
}): React.JSX.Element {
  const customerId = customer.customerId
  const status = useQuery({
    queryKey: ['customers:get-credit-status', customerId],
    queryFn: () => invoke('customers:get-credit-status', { customerId })
  })

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={`Account for ${customer.name}`}
      description="What they owe, the invoices still unpaid, their repayments and every entry on the account."
      footer={
        <Button variant="primary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-6">
        {status.error ? (
          <Alert tone="danger">{describeError(status.error).message}</Alert>
        ) : !status.data ? (
          <Spinner label="Loading" />
        ) : (
          <section aria-label="Account summary">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-md border border-border p-3 sm:grid-cols-3">
              <div>
                <dt className="text-sm text-fg-muted">
                  {status.data.balanceMinor < 0 ? 'Credit held for them' : 'Owes'}
                </dt>
                <dd className="font-medium">
                  <Money minor={Math.abs(status.data.balanceMinor)} />
                </dd>
              </div>
              <div>
                <dt className="text-sm text-fg-muted">Credit limit</dt>
                <dd>
                  {!status.data.allowCredit ? (
                    'No credit'
                  ) : status.data.limitMinor === null ? (
                    '–'
                  ) : (
                    <>
                      <Money minor={status.data.limitMinor} />
                      {status.data.usesDefaultLimit && (
                        <span className="text-sm text-fg-muted"> default</span>
                      )}
                    </>
                  )}
                </dd>
              </div>
              {status.data.allowCredit && status.data.availableMinor !== null && (
                <div>
                  <dt className="text-sm text-fg-muted">More allowed</dt>
                  <dd>
                    <Money minor={status.data.availableMinor} />
                  </dd>
                </div>
              )}
            </dl>
          </section>
        )}
        <UnpaidInvoices customerId={customerId} />
        <Repayments customerId={customerId} customerName={customer.name} />
        <CustomerDevicesSection customerId={customerId} />
        <Statement customerId={customerId} customerName={customer.name} />
      </div>
    </Dialog>
  )
}

function UnpaidInvoices({ customerId }: { customerId: number }): React.JSX.Element {
  const timeZone = useStoreTimeZone()
  const today = useBusinessToday(timeZone)
  const invoices = useQuery({
    queryKey: ['customers:list-invoices', { customerId }],
    queryFn: () => invoke('customers:list-invoices', { customerId })
  })
  const columns: Column<CustomerInvoice>[] = [
    {
      id: 'date',
      header: 'Date',
      cell: (i) => formatBusinessDate(businessDateOf(i.completedAt, timeZone))
    },
    {
      id: 'invoice',
      header: 'Invoice',
      cell: (i) => (
        <span>
          <span className="font-mono">{i.invoiceNumber}</span>{' '}
          {i.dueOn && <span className="text-fg-muted">Due {formatBusinessDate(i.dueOn)}</span>}
          {i.overdue && <Badge tone="danger">Overdue</Badge>}
        </span>
      )
    },
    {
      id: 'age',
      header: 'Age',
      align: 'right',
      cell: (i) => {
        const days = daysBetween(businessDateOf(i.completedAt, timeZone), today)
        return days === 0 ? 'Today' : days === 1 ? '1 day' : `${days} days`
      }
    },
    {
      id: 'charged',
      header: 'On account',
      align: 'right',
      cell: (i) => <Money minor={i.chargedMinor} />
    },
    {
      id: 'outstanding',
      header: 'Still owed',
      align: 'right',
      cell: (i) => <Money minor={i.outstandingMinor} className="font-medium" />
    }
  ]
  return (
    <section aria-labelledby="unpaid-invoices">
      <h3 id="unpaid-invoices" className="mb-2 font-medium">
        Unpaid invoices
      </h3>
      {invoices.error ? (
        <Alert tone="danger">{describeError(invoices.error).message}</Alert>
      ) : (
        <DataTable
          caption="Unpaid invoices"
          columns={columns}
          rows={invoices.data ?? []}
          getRowId={(i) => i.saleId}
          loading={invoices.isPending}
          empty={<EmptyState title="No unpaid invoices" />}
        />
      )}
    </section>
  )
}

function Repayments({
  customerId,
  customerName
}: {
  customerId: number
  customerName: string
}): React.JSX.Element {
  const can = useCan()
  // credit.override reverses directly; someone with credit.collect asks a manager (M17-11).
  const canReverse = can('credit.override') || can('credit.collect')
  const [reversing, setReversing] = useState<CustomerReceipt | null>(null)
  const { printing, print } = usePrint()
  // A4-10: with the A4 printer on there is a receipt on A4; as the only printer it is the only one.
  const a4 = useInvoicePrinting()
  const receiptsOff = a4.enabled && a4.onlyPrinter
  const repayments = useQuery({
    queryKey: ['customers:list-repayments', { customerId }],
    queryFn: () => invoke('customers:list-repayments', { customerId, limit: 200 })
  })
  const columns: Column<CustomerReceipt>[] = [
    { id: 'date', header: 'Date', cell: (r) => formatBusinessDate(r.receivedOn) },
    {
      id: 'number',
      header: 'Repayment',
      cell: (r) => (
        <div>
          <span className="font-mono">{r.receiptNumber}</span>{' '}
          {r.reversed && <Badge>Reversed</Badge>}
          <div className="text-sm text-fg-muted">
            {[r.methodName, r.reference].filter(Boolean).join(' ')}
          </div>
        </div>
      )
    },
    {
      id: 'amount',
      header: 'Amount',
      align: 'right',
      cell: (r) => <Money minor={r.amountMinor} />
    },
    {
      id: 'onAccount',
      header: 'On account',
      align: 'right',
      cell: (r) =>
        r.reversed ? (
          <span className="text-fg-muted">–</span>
        ) : (
          <Money minor={r.amountMinor - r.allocatedMinor} />
        )
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      cell: (r) => (
        <span className="inline-flex gap-1">
          {!receiptsOff && (
            <Button
              size="sm"
              variant="ghost"
              icon={<Printer />}
              aria-label={`Print receipt ${r.receiptNumber}`}
              loading={printing === `receipt-${r.customerReceiptId}`}
              onClick={() =>
                void print(
                  `receipt-${r.customerReceiptId}`,
                  () =>
                    invoke('customers:print-repayment-receipt', {
                      customerReceiptId: r.customerReceiptId
                    }),
                  `Receipt ${r.receiptNumber} sent to the printer.`
                )
              }
            >
              Receipt
            </Button>
          )}
          {a4.enabled && (
            <Button
              size="sm"
              variant="ghost"
              icon={<Printer />}
              aria-label={`Print ${receiptsOff ? '' : 'A4 '}receipt ${r.receiptNumber}`}
              loading={printing === `receipt-a4-${r.customerReceiptId}`}
              onClick={() =>
                void print(
                  `receipt-a4-${r.customerReceiptId}`,
                  () =>
                    invoke('customers:print-repayment-receipt-a4', {
                      customerReceiptId: r.customerReceiptId
                    }),
                  `Receipt ${r.receiptNumber} sent to the A4 printer.`
                )
              }
            >
              {receiptsOff ? 'Receipt' : 'A4 receipt'}
            </Button>
          )}
          {a4.enabled && (
            <Button
              size="sm"
              variant="ghost"
              icon={<FileDown />}
              aria-label={`Save receipt ${r.receiptNumber} as PDF`}
              loading={printing === `receipt-pdf-${r.customerReceiptId}`}
              onClick={() =>
                void print(
                  `receipt-pdf-${r.customerReceiptId}`,
                  () =>
                    invoke('customers:print-repayment-receipt-a4', {
                      customerReceiptId: r.customerReceiptId,
                      pdf: true
                    }),
                  `Receipt ${r.receiptNumber} saved as a PDF.`
                )
              }
            >
              PDF
            </Button>
          )}
          {canReverse && !r.reversed && (
            <Button
              size="sm"
              variant="ghost"
              icon={<Undo2 />}
              aria-label={`Reverse repayment ${r.receiptNumber}`}
              onClick={() => setReversing(r)}
            >
              Reverse
            </Button>
          )}
        </span>
      )
    }
  ]
  return (
    <section aria-labelledby="repayments">
      <h3 id="repayments" className="mb-2 font-medium">
        Repayments
      </h3>
      {repayments.error ? (
        <Alert tone="danger">{describeError(repayments.error).message}</Alert>
      ) : (
        <DataTable
          caption="Repayments"
          columns={columns}
          rows={repayments.data?.items ?? []}
          getRowId={(r) => r.customerReceiptId}
          loading={repayments.isPending}
          empty={<EmptyState title="No repayments yet" />}
        />
      )}
      {reversing && (
        <ReverseRepaymentDialog
          customerReceiptId={reversing.customerReceiptId}
          receiptNumber={reversing.receiptNumber}
          customerName={customerName}
          amountMinor={reversing.amountMinor}
          onClose={() => setReversing(null)}
        />
      )}
    </section>
  )
}

function Statement({
  customerId,
  customerName
}: {
  customerId: number
  customerName: string
}): React.JSX.Element {
  const timeZone = useStoreTimeZone()
  const [today] = useState(() => businessDateOf(Date.now(), timeZone))
  const [from, setFrom] = useState('')
  const [to, setTo] = useState(today)
  const fromValid = from === '' || isBusinessDate(from)
  const toValid = to === '' || isBusinessDate(to)
  const rangeError =
    fromValid && toValid && from !== '' && to !== '' && from > to
      ? 'The end date is before the start date'
      : null
  const ready = fromValid && toValid && rangeError === null
  const input: CustomerStatementInput = {
    customerId,
    ...(from ? { from } : {}),
    ...(to ? { to } : {})
  }
  const statement = useQuery({
    queryKey: ['customers:get-statement', input],
    queryFn: () => invoke('customers:get-statement', input),
    enabled: ready,
    placeholderData: keepPreviousData
  })
  const data = statement.data
  const { printing, print } = usePrint()
  // A4-09: with the A4 printer on there is a statement on A4; as the only printer it is the only one.
  const a4 = useInvoicePrinting()
  const receiptsOff = a4.enabled && a4.onlyPrinter

  const columns: Column<CustomerStatementEntry>[] = [
    {
      id: 'date',
      header: 'Date',
      cell: (e) => <span className="whitespace-nowrap">{formatBusinessDate(e.date)}</span>
    },
    {
      id: 'entry',
      header: 'Entry',
      cell: (e) => {
        const { title, detail } = describeAccountEntry(e)
        return (
          <div>
            <span className="font-medium">{title}</span> {e.reversed && <Badge>Reversed</Badge>}
            {detail && <div className="text-sm text-fg-muted">{detail}</div>}
          </div>
        )
      }
    },
    {
      id: 'more',
      header: 'Owes more',
      align: 'right',
      cell: (e) => (e.amountMinor > 0 ? <Money minor={e.amountMinor} /> : null)
    },
    {
      id: 'less',
      header: 'Owes less',
      align: 'right',
      cell: (e) => (e.amountMinor < 0 ? <Money minor={-e.amountMinor} /> : null)
    },
    {
      id: 'balance',
      header: 'Balance',
      align: 'right',
      cell: (e) => <Balance minor={e.balanceMinor} />
    }
  ]

  return (
    <section aria-labelledby="account-statement">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 id="account-statement" className="font-medium">
          Account statement
        </h3>
        <div className="flex gap-2">
          {!receiptsOff && (
            <Button
              size="sm"
              icon={<Printer />}
              disabled={!ready || !data}
              loading={printing === 'statement'}
              onClick={() =>
                void print(
                  'statement',
                  () => invoke('customers:print-statement', input),
                  'Statement sent to the printer.'
                )
              }
            >
              Print statement
            </Button>
          )}
          {a4.enabled && (
            <Button
              size="sm"
              icon={<Printer />}
              disabled={!ready || !data}
              loading={printing === 'statement-a4'}
              onClick={() =>
                void print(
                  'statement-a4',
                  () => invoke('customers:print-statement-a4', input),
                  'Statement sent to the A4 printer.'
                )
              }
            >
              {receiptsOff ? 'Print statement' : 'Print A4 statement'}
            </Button>
          )}
          {a4.enabled && (
            <Button
              size="sm"
              icon={<FileDown />}
              disabled={!ready || !data}
              loading={printing === 'statement-pdf'}
              aria-label="Save statement as PDF"
              onClick={() =>
                void print(
                  'statement-pdf',
                  () => invoke('customers:print-statement-a4', { ...input, pdf: true }),
                  'Statement saved as a PDF.'
                )
              }
            >
              Save as PDF
            </Button>
          )}
        </div>
      </div>
      <form
        aria-label="Statement dates"
        onSubmit={(event) => event.preventDefault()}
        className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2"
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
        <Alert tone="danger">{describeError(statement.error).message}</Alert>
      ) : (
        <>
          {data && (
            <p className="mb-2 text-sm text-fg-muted">
              {data.from ? `Before ${formatBusinessDate(data.from)}: ` : 'Starting balance: '}
              <Balance minor={data.broughtForwardMinor} />
              {' · '}At the end of {formatBusinessDate(data.to)}:{' '}
              <Balance minor={data.closingBalanceMinor} />
            </p>
          )}
          <DataTable
            caption={`Account statement for ${customerName}`}
            columns={columns}
            rows={data?.entries ?? []}
            getRowId={(e) => e.key}
            loading={statement.isPending && ready}
            empty={
              <EmptyState
                icon={<FileText />}
                title="Nothing in these dates"
                description="No sales on account, repayments or other entries for this customer between these dates."
              />
            }
          />
        </>
      )}
    </section>
  )
}
