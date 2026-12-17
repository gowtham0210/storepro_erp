import { PrintLabelsDialog } from './PrintLabelsDialog'

/** M24-03: labels for one pack size, from the product window. */
export function PrintLabelDialog({
  variantId,
  itemTitle,
  onClose
}: {
  variantId: number
  itemTitle: string
  onClose: () => void
}): React.JSX.Element {
  return (
    <PrintLabelsDialog
      title={`Print price label · ${itemTitle}`}
      items={[{ variantId, name: itemTitle, copies: 1 }]}
      onClose={onClose}
    />
  )
}
