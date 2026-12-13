import type { SupplyPreview } from '@shared/ipc/contract'
import { Button } from '../components/ui'

/**
 * GST phase C: tells the cashier which tax the bill carries when the customer is in another state,
 * and lets them change it with one choice. The main program makes the decision at checkout; this
 * only shows it. Shown only when there is a choice to make.
 */
export function SupplyLine({
  preview,
  onChoose
}: {
  preview: SupplyPreview | undefined
  onChoose: (supply: 'intra' | 'inter') => void
}): React.JSX.Element | null {
  if (!preview || !preview.canChoose) return null
  const inter = preview.supply === 'inter'
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-surface-subtle px-3 py-2 text-sm"
    >
      <span>
        {inter
          ? `Delivered to ${preview.placeOfSupplyName}: IGST is charged.`
          : `Customer collects the goods here: CGST and SGST are charged.`}
      </span>
      <Button size="sm" onClick={() => onChoose(inter ? 'intra' : 'inter')}>
        {inter
          ? 'Customer collects here (CGST and SGST)'
          : `Deliver to ${preview.otherStateName} (IGST)`}
      </Button>
    </div>
  )
}
