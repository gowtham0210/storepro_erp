import { useSearchParams } from 'react-router'
import { Button, PageHeader } from '../components/ui'
import { OffersPanel } from '../pricing/OffersPanel'
import { PriceLists } from '../pricing/PriceLists'

const TABS = [
  ['lists', 'Price lists'],
  ['offers', 'Offers']
] as const

type TabId = (typeof TABS)[number][0]

/** M10-10 to M10-14: price lists, quantity prices, scheduled prices and offers. */
export default function PriceListsPage(): React.JSX.Element {
  const [params, setParams] = useSearchParams()
  const tab: TabId = params.get('tab') === 'offers' ? 'offers' : 'lists'

  const choose = (id: TabId): void =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (id === 'lists') next.delete('tab')
        else next.set('tab', id)
        return next
      },
      { replace: true }
    )

  return (
    <>
      <PageHeader
        title="Price lists"
        description="Different prices for different customers, prices for larger quantities, prices that start on a date, and offers for a few days. Anything not listed is sold at the catalogue price."
      />
      <div role="tablist" aria-label="Pricing" className="mb-4 flex flex-wrap gap-2">
        {TABS.map(([id, label]) => (
          <Button
            key={id}
            role="tab"
            aria-selected={tab === id}
            variant={tab === id ? 'primary' : 'secondary'}
            onClick={() => choose(id)}
          >
            {label}
          </Button>
        ))}
      </div>
      {tab === 'lists' ? <PriceLists /> : <OffersPanel />}
    </>
  )
}
