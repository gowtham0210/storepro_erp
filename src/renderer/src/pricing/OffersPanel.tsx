import { useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus } from 'lucide-react'
import { useState } from 'react'
import type { ItemLookup, Offer } from '@shared/ipc/contract'
import { formatMoney, parseMoney, toDecimalString } from '@shared/money'
import {
  Alert,
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  NumberInput,
  RadioGroup,
  Select,
  TextInput,
  useCurrency,
  useToast,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'
import { ProductSearchDialog } from '../sales/BillingDialogs'
import { LowPriceAlert, useLowPrice } from './lowPrice'

const STATE_LABEL: Record<Offer['state'], string> = {
  active: 'On now',
  upcoming: 'Starts later',
  ended: 'Ended',
  archived: 'Archived'
}

async function refreshOffers(queryClient: ReturnType<typeof useQueryClient>): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: ['offers:list'] })
}

/** "10% off" or "₹5.00 off each". */
function useOfferWords(): (offer: Pick<Offer, 'kind' | 'value'>) => string {
  const currency = useCurrency()
  return (offer) => {
    if (offer.kind === 'amount') return `${formatMoney(offer.value, currency)} off each`
    const percent = offer.value / 100
    return `${Number.isInteger(percent) ? percent : percent.toFixed(2).replace(/0$/, '')}% off`
  }
}

/**
 * M10-14: date-limited offers. An offer takes a percentage, or an amount for each unit, off a
 * product or a category between two days. Offers do not stack unless marked "can combine".
 */
export function OffersPanel(): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const words = useOfferWords()
  const [showArchived, setShowArchived] = useState(false)
  const offers = useIpcQuery('offers:list', { includeArchived: showArchived })
  const [dialog, setDialog] = useState<{ offer: Offer | null } | null>(null)

  const setArchived = async (offer: Offer, archived: boolean): Promise<void> => {
    try {
      await invoke('offers:set-archived', { offerId: offer.offerId, archived })
      await refreshOffers(queryClient)
      toast.success(archived ? 'Offer archived.' : 'Offer restored.')
    } catch (failure) {
      toast.error(describeError(failure).message)
    }
  }

  const columns: Column<Offer>[] = [
    {
      id: 'name',
      header: 'Offer',
      cell: (offer) => (
        <span className={offer.archived ? 'text-fg-muted line-through' : 'font-medium'}>
          {offer.name}
        </span>
      )
    },
    { id: 'what', header: 'Takes off', cell: (offer) => words(offer) },
    {
      id: 'for',
      header: 'On',
      cell: (offer) =>
        offer.productName ? offer.productName : `All of ${offer.categoryName ?? 'a category'}`
    },
    { id: 'days', header: 'Days', cell: (offer) => `${offer.validFrom} to ${offer.validTo}` },
    {
      id: 'combine',
      header: 'Combines',
      cell: (offer) => (offer.canCombine ? 'Yes' : 'No')
    },
    {
      id: 'state',
      header: 'Now',
      cell: (offer) => (
        <Badge tone={offer.state === 'active' ? 'success' : 'neutral'}>
          {STATE_LABEL[offer.state]}
        </Badge>
      )
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      cell: (offer) => (
        <span className="flex justify-end gap-2">
          {!offer.archived && (
            <Button
              size="sm"
              icon={<Pencil />}
              aria-label={`Change offer ${offer.name}`}
              onClick={() => setDialog({ offer })}
            >
              Change
            </Button>
          )}
          <Button
            size="sm"
            aria-label={`${offer.archived ? 'Restore' : 'Archive'} offer ${offer.name}`}
            onClick={() => void setArchived(offer, !offer.archived)}
          >
            {offer.archived ? 'Restore' : 'Archive'}
          </Button>
        </span>
      )
    }
  ]

  return (
    <section aria-label="Offers" className="space-y-3">
      <p className="text-sm text-fg-muted">
        An offer takes a percentage, or an amount off each unit, off a product or a whole category
        between two days. It works on the price the lists give. Offers do not stack: a bill line
        gets the one offer that takes off the most, except offers marked “can combine”, which add up
        with each other.
      </p>
      <div className="flex flex-wrap items-center gap-4">
        <Button variant="primary" icon={<Plus />} onClick={() => setDialog({ offer: null })}>
          Add offer
        </Button>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(event) => setShowArchived(event.target.checked)}
          />
          Show archived offers
        </label>
      </div>
      {offers.error ? (
        <Alert tone="danger">{describeError(offers.error).message}</Alert>
      ) : (
        <DataTable
          caption="Offers"
          columns={columns}
          rows={offers.data ?? []}
          getRowId={(offer) => offer.offerId}
          loading={offers.isLoading}
          empty={
            <EmptyState
              title="No offers yet"
              description="Add an offer to sell a product, or a whole category, for less for a few days."
            />
          }
        />
      )}
      {dialog && <OfferDialog offer={dialog.offer} onClose={() => setDialog(null)} />}
    </section>
  )
}

function OfferDialog({
  offer,
  onClose
}: {
  offer: Offer | null
  onClose: () => void
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const currency = useCurrency()
  const { minorUnits } = currency
  const categories = useIpcQuery('catalog:list-categories')
  const [name, setName] = useState(offer?.name ?? '')
  const [kind, setKind] = useState<'percent' | 'amount'>(offer?.kind ?? 'percent')
  const [value, setValue] = useState(
    offer
      ? offer.kind === 'percent'
        ? String(offer.value / 100)
        : toDecimalString(offer.value, minorUnits)
      : ''
  )
  const [scope, setScope] = useState<'product' | 'category'>(
    offer?.categoryId != null ? 'category' : 'product'
  )
  const [product, setProduct] = useState<{ id: number; name: string } | null>(
    offer?.productId != null ? { id: offer.productId, name: offer.productName ?? '' } : null
  )
  const [categoryId, setCategoryId] = useState(
    offer?.categoryId != null ? String(offer.categoryId) : ''
  )
  const [from, setFrom] = useState(offer?.validFrom ?? '')
  const [to, setTo] = useState(offer?.validTo ?? '')
  const [canCombine, setCanCombine] = useState(offer?.canCombine ?? false)
  const [picking, setPicking] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const low = useLowPrice()

  const save = async (): Promise<void> => {
    const found: Record<string, string> = {}
    if (name.trim() === '') found.name = 'Enter a name for the offer'
    let amount = 0
    if (kind === 'percent') {
      const match = /^(\d{1,3})(?:\.(\d{0,2}))?$/.exec(value.trim())
      amount = match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : 0
      if (!match || amount <= 0 || amount > 10_000)
        found.value = 'Enter a percentage from 0.01 to 100'
    } else {
      try {
        amount = parseMoney(value.replace(/[₹,\s]/g, ''), minorUnits)
        if (amount <= 0) found.value = 'The offer must take something off'
      } catch {
        found.value = 'Enter an amount, like 5 or 5.50'
      }
    }
    if (scope === 'product' && !product) found.scope = 'Choose the product'
    if (scope === 'category' && categoryId === '') found.scope = 'Choose the category'
    if (!from) found.from = 'Choose the first day'
    if (!to) found.to = 'Choose the last day'
    else if (from && from > to) found.to = 'The last day cannot be before the first day'
    setErrors(found)
    setError(null)
    if (Object.keys(found).length > 0) return

    setBusy(true)
    try {
      const input = {
        name: name.trim(),
        kind,
        value: amount,
        productId: scope === 'product' ? (product?.id ?? null) : null,
        categoryId: scope === 'category' ? Number(categoryId) : null,
        validFrom: from,
        validTo: to,
        canCombine
      }
      const request = offer ? { offerId: offer.offerId, ...input } : input
      try {
        if (offer) {
          await invoke('offers:update', {
            ...(request as typeof input & { offerId: number }),
            ...low.acknowledge(request)
          })
        } else {
          await invoke('offers:create', { ...input, ...low.acknowledge(request) })
        }
      } catch (failure) {
        if (low.handle(failure, request)) return
        throw failure
      }
      await refreshOffers(queryClient)
      toast.success(offer ? 'Offer changed.' : 'Offer added.')
      onClose()
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title={offer ? 'Change offer' : 'Add offer'}
        closeOnBackdrop={false}
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={() => void save()}>
              {low.warning ? 'Save anyway' : offer ? 'Save offer' : 'Add offer'}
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
          <LowPriceAlert warning={low.warning} />
          <Field label="Offer name" error={errors.name} required>
            <TextInput autoFocus value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Takes off">
              <Select
                value={kind}
                onChange={(event) => {
                  setKind(event.target.value as 'percent' | 'amount')
                  setValue('')
                }}
                options={[
                  { value: 'percent', label: 'A percentage' },
                  { value: 'amount', label: 'An amount for each unit' }
                ]}
              />
            </Field>
            <Field
              label={kind === 'percent' ? 'Percentage (%)' : 'Amount off each'}
              error={errors.value}
              required
            >
              <NumberInput
                value={value}
                decimals={kind === 'percent' ? 2 : minorUnits}
                onValueChange={setValue}
              />
            </Field>
          </div>
          <RadioGroup
            legend="Applies to"
            name="offer-scope"
            inline
            value={scope}
            onChange={(next) => setScope(next as 'product' | 'category')}
            options={[
              { value: 'product', label: 'One product' },
              { value: 'category', label: 'A whole category' }
            ]}
            error={errors.scope}
          />
          {scope === 'product' ? (
            <div className="flex items-center gap-3">
              <span className="text-sm">{product ? product.name : 'No product chosen'}</span>
              <Button onClick={() => setPicking(true)}>
                {product ? 'Choose another product' : 'Choose product'}
              </Button>
            </div>
          ) : (
            <Field label="Category">
              <Select
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
                placeholder="Choose a category"
                options={(categories.data ?? [])
                  .filter((c) => c.active || String(c.categoryId) === categoryId)
                  .map((c) => ({ value: String(c.categoryId), label: c.name }))}
              />
            </Field>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="First day" error={errors.from} required>
              <TextInput
                type="date"
                value={from}
                onChange={(event) => setFrom(event.target.value)}
              />
            </Field>
            <Field label="Last day" error={errors.to} required>
              <TextInput type="date" value={to} onChange={(event) => setTo(event.target.value)} />
            </Field>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={canCombine}
              onChange={(event) => setCanCombine(event.target.checked)}
            />
            <span>
              Can combine with other offers
              <span className="block text-fg-muted">
                Offers that can combine add up. If two or more are on, the customer gets whichever
                is better: all of them together or the single best offer.
              </span>
            </span>
          </label>
        </form>
      </Dialog>
      {picking && (
        <ProductSearchDialog
          onClose={() => setPicking(false)}
          onSelect={(found: ItemLookup) => setProduct({ id: found.productId, name: found.name })}
        />
      )}
    </>
  )
}
