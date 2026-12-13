import { formatQuantity } from '@shared/quantity'
import { Money } from '../components/ui'
import { useStore } from '../store/storeContext'
import type { CartLine, CartState } from './cart'

interface PreviewTotals {
  lines: { totalMinor: number; lineDiscountMinor: number }[]
  /** Gross, discount, tax and round-off rows, in the order they print. */
  breakdown: { label: string; minor: number }[]
  payableMinor: number
}

/**
 * The bill as it will look, building up as items are added: the store's details, each item with its
 * quantity, price and total, the tax lines and the amount to pay. It is only a preview. The bill
 * is saved and numbered when the payment is taken.
 */
export function BillPreview({
  cart,
  totals
}: {
  cart: CartState
  totals: PreviewTotals
}): React.JSX.Element {
  const store = useStore()
  const when = new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: store.timeZone
  }).format(new Date())
  const address = [store.addressLine1, store.addressLine2, store.city].filter(Boolean).join(', ')

  return (
    <section
      aria-label="Bill preview"
      className="rounded-lg border border-divider bg-surface text-base"
    >
      <div className="border-b border-divider px-5 py-3">
        <h2 className="text-lg font-semibold">Bill preview</h2>
      </div>

      <div className="px-5 py-4">
        <div className="text-center">
          <p className="font-semibold text-fg">{store.name}</p>
          {address && <p className="text-sm text-fg-muted">{address}</p>}
          {store.phone && <p className="text-sm text-fg-muted">{`Phone: ${store.phone}`}</p>}
          {store.taxRegistrationNumber && (
            <p className="text-sm text-fg-muted">{`GSTIN: ${store.taxRegistrationNumber}`}</p>
          )}
          {store.receiptHeader && <p className="mt-1 text-sm text-fg">{store.receiptHeader}</p>}
        </div>

        <div className="my-3 space-y-0.5 border-y border-dashed border-border py-2 text-sm text-fg-muted">
          <div className="flex justify-between gap-3">
            <span>Draft bill</span>
            <span>{when}</span>
          </div>
          <div>{`Customer: ${cart.customerName ?? 'Walk-in customer'}`}</div>
        </div>

        {cart.lines.length === 0 ? (
          <p className="py-6 text-center text-fg-muted">
            Items you add will show here, the way they will print on the bill.
          </p>
        ) : (
          <>
            {/* Only the items scroll, so the totals stay in view. Focusable, so the keyboard can scroll it. */}
            <ol
              aria-label="Items on the bill preview"
              tabIndex={0}
              className="max-h-64 space-y-2.5 overflow-y-auto pr-1 outline-offset-2"
            >
              {cart.lines.map((line, index) => (
                <PreviewLine
                  key={line.variantId}
                  line={line}
                  totalMinor={totals.lines[index]?.totalMinor ?? 0}
                  discountMinor={totals.lines[index]?.lineDiscountMinor ?? 0}
                />
              ))}
            </ol>

            <dl className="mt-3 space-y-1 border-t border-dashed border-border pt-3">
              {totals.breakdown.map((row) => (
                <div key={row.label} className="flex justify-between gap-3 text-fg-muted">
                  <dt>{row.label}</dt>
                  <dd>
                    <Money minor={row.minor} />
                  </dd>
                </div>
              ))}
              <div className="flex justify-between gap-3 border-t border-border pt-2 text-lg font-bold text-fg">
                <dt>Total payable</dt>
                <dd>
                  <Money minor={totals.payableMinor} />
                </dd>
              </div>
            </dl>
          </>
        )}

        {store.receiptFooter && (
          <p className="mt-4 border-t border-dashed border-border pt-3 text-center text-sm text-fg-muted">
            {store.receiptFooter}
          </p>
        )}
        <p className="mt-3 text-center text-xs text-fg-muted">
          This is a preview. The bill is saved and numbered when you take payment.
        </p>
      </div>
    </section>
  )
}

function PreviewLine({
  line,
  totalMinor,
  discountMinor
}: {
  line: CartLine
  totalMinor: number
  discountMinor: number
}): React.JSX.Element {
  return (
    <li>
      <div className="flex justify-between gap-3">
        <span className="font-medium text-fg">{line.item.name}</span>
        <span className="font-medium text-fg">
          <Money minor={totalMinor} />
        </span>
      </div>
      <div className="text-sm text-fg-muted">
        {`${formatQuantity(line.quantityMilli)} ${line.item.unitCode} × `}
        <Money minor={line.unitPriceMinor} />
        {discountMinor > 0 && (
          <>
            {' · Discount −'}
            <Money minor={discountMinor} />
          </>
        )}
      </div>
    </li>
  )
}
