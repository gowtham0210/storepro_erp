import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { FileText, Undo2 } from 'lucide-react'
import { useState } from 'react'
import type {
  SupplierStatementEntry,
  SupplierStatementInput,
  SupplierSummary
} from '@shared/ipc/contract'
import { SUPPLIER_PAYMENT_METHOD_LABELS } from '@shared/schemas/purchasing'
import { businessDateOf, isBusinessDate } from '@shared/storeTime'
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
  type Column
} from '../components/ui'
import { useCan } from '../auth/permissions'
import { invoke } from '../ipc/client'
import { ReversePaymentDialog } from './ReversePaymentDialog'
import { describeError } from '../lib/describeError'
import { useStoreTimeZone } from '../store/storeContext'

function formatDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  })
}

const KIND_LABELS: Record<SupplierStatementEntry['of'], string> = {
  opening: 'Opening balance',
  adjustment: 'Adjustment',
  bill: 'Bill',
  payment: 'Payment',
  credit_note: 'Credit note'
}

/** "Bill GRN000012", "Payment PV000003", "Opening balance". */
function nameOf(entry: SupplierStatementEntry): string {
  const label = KIND_LABELS[entry.of]
  return entry.documentNumber ? `${label} ${entry.documentNumber}` : label
}

function describeEntry(entry: SupplierStatementEntry): { title: string; detail: string | null } {
  if (entry.kind === 'reversal') {
    return { title: `${nameOf(entry)} reversed`, detail: entry.note }
  }
  const details: string[] = []
  if (entry.kind === 'bill' && entry.reference) details.push(`Supplier bill ${entry.reference}`)
  if (entry.kind === 'payment' && entry.method) {
    details.push(
      [SUPPLIER_PAYMENT_METHOD_LABELS[entry.method], entry.reference].filter(Boolean).join(' ')
    )
  }
  if (entry.kind === 'credit_note' && entry.reference) {
    details.push(`Supplier ref. ${entry.reference}`)
  }
  if (entry.note) details.push(entry.note)
  return { title: nameOf(entry), detail: details.length > 0 ? details.join(' · ') : null }
}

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
      cell: (e) => <span className="whitespace-nowrap">{formatDate(e.date)}</span>
    },
    {
      id: 'entry',
      header: 'Entry',
      cell: (e) => {
        const { title, detail } = describeEntry(e)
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
    ...(canReverse
      ? [
          {
            id: 'actions',
            header: 'Actions',
            align: 'right' as const,
            cell: (e: SupplierStatementEntry) =>
              e.kind === 'payment' && !e.reversed && e.supplierPaymentId !== null ? (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Undo2 />}
                  aria-label={`Reverse payment ${e.documentNumber ?? ''}`}
                  onClick={() => setReversing(e)}
                >
                  Reverse
                </Button>
              ) : null
          }
        ]
      : [])
  ]

  const summary = data && [
    {
      label: data.from ? `Balance on ${formatDate(data.from)}` : 'Starting balance',
      minor: data.broughtForwardMinor,
      balance: true
    },
    { label: 'Bills', minor: data.totals.billedMinor },
    { label: 'Payments', minor: data.totals.paidMinor },
    ...(data.totals.creditedMinor !== 0
      ? [{ label: 'Credit notes', minor: data.totals.creditedMinor }]
      : []),
    ...(data.totals.otherMinor !== 0
      ? [{ label: 'Opening balance and adjustments', minor: data.totals.otherMinor }]
      : []),
    { label: `Balance on ${formatDate(data.to)}`, minor: data.closingBalanceMinor, balance: true }
  ]

  return (
    <>
      <Dialog
        open
        size="lg"
        onClose={onClose}
        title={`Statement for ${supplier.name}`}
        description="Bills, payments and other entries, with what you owe after each one."
        footer={<Button onClick={onClose}>Close</Button>}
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
                    <div key={item.label}>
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
