import { useQuery } from '@tanstack/react-query'
import { Plus, Search } from 'lucide-react'
import { useState, type InputHTMLAttributes, type RefObject } from 'react'
import type { ItemLookup } from '@shared/ipc/contract'
import { itemStockText } from '@shared/packs'
import { Badge, Button, Field, Money, Spinner, TextInput } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'

/** How many matches the list under the search bar shows. Type more to narrow it down. */
const RESULT_LIMIT = 8

/**
 * The search bar on the billing counter: always there, so an item can be found by name, variant,
 * SKU or barcode without opening anything. Matches appear under the bar with an Add button.
 * Enter adds the best match: a typed or scanned code that is an exact barcode, SKU or serial
 * number first (so a barcode scanner typing into this bar still works), otherwise the first result.
 */
export function FindItemsBar({
  inputRef,
  onAdd,
  onEnter
}: {
  inputRef: RefObject<HTMLInputElement | null>
  onAdd: (item: ItemLookup) => void
  /** Adds what the typed text stands for. Resolves to what went wrong, or null when it was added. */
  onEnter: (text: string) => Promise<string | null>
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const trimmed = query.trim()

  const search = useQuery({
    queryKey: ['products:search', 'counter-bar', trimmed],
    queryFn: () => invoke('products:search', { query: trimmed, limit: RESULT_LIMIT }),
    enabled: trimmed.length > 0
  })
  const items = search.data ?? []

  const clear = (): void => {
    setQuery('')
    setProblem(null)
    inputRef.current?.focus()
  }

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (trimmed === '' || busy) return
    setBusy(true)
    setProblem(null)
    try {
      const failed = await onEnter(trimmed)
      if (failed === null) clear()
      else setProblem(failed)
    } catch (failure) {
      setProblem(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative">
      <form noValidate onSubmit={(event) => void submit(event)} role="search">
        <Field label="Find items" error={problem ?? undefined}>
          <SearchInput
            inputRef={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              if (problem) setProblem(null)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query !== '') {
                // Close the list first; a second Escape then leaves the field as usual.
                event.preventDefault()
                event.stopPropagation()
                clear()
              }
            }}
            placeholder="Type item name, SKU or barcode and press Enter…"
            autoComplete="off"
            autoFocus
          />
        </Field>
      </form>

      {trimmed !== '' && (
        <div
          role="region"
          aria-label="Search results"
          className="absolute top-full right-0 left-0 z-20 mt-1 max-h-80 overflow-y-auto rounded-md border border-border bg-surface shadow-lg"
        >
          {search.isLoading ? (
            <div className="py-4">
              <Spinner label="Searching items" />
            </div>
          ) : items.length === 0 ? (
            <p className="px-4 py-3 text-fg-muted">{`Nothing matched “${trimmed}”.`}</p>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((item) => {
                const stockText = item.tracksInventory ? itemStockText(item) : null
                return (
                  <li
                    key={item.variantId}
                    className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-subtle"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-fg">{item.name}</div>
                      <div className="font-mono text-sm text-fg-muted">{item.sku}</div>
                    </div>
                    {stockText !== null && item.onHandMilli !== null ? (
                      <Badge tone={item.onHandMilli <= 0 ? 'danger' : 'neutral'}>{stockText}</Badge>
                    ) : (
                      <span className="text-sm text-fg-subtle">Not tracked</span>
                    )}
                    <span className="w-24 text-right font-medium">
                      <Money minor={item.sellingPriceMinor} />
                    </span>
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<Plus />}
                      aria-label={`Add ${item.name} to bill`}
                      onClick={() => {
                        onAdd(item)
                        clear()
                      }}
                    >
                      Add
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * The text field with a magnifying glass inside it. It is its own component so that `Field` can hand
 * its label's id to the real input (a plain wrapper would take the id and leave the label pointing
 * at nothing).
 */
function SearchInput({
  inputRef,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & {
  inputRef: RefObject<HTMLInputElement | null>
}): React.JSX.Element {
  return (
    <div className="relative">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-fg-muted"
      />
      <TextInput ref={inputRef} className="pl-10" {...rest} />
    </div>
  )
}
