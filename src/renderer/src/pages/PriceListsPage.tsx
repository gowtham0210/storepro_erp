import { PageHeader } from '../components/ui'
import { PriceLists } from '../pricing/PriceLists'

/** M10-10: price lists, quantity prices and scheduled prices. */
export default function PriceListsPage(): React.JSX.Element {
  return (
    <>
      <PageHeader
        title="Price lists"
        description="Different prices for different customers, prices for larger quantities, and prices that start on a date. Anything not listed is sold at the catalogue price."
      />
      <PriceLists />
    </>
  )
}
