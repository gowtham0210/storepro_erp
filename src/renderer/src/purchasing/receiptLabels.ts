import type { PurchaseLineDetail } from '@shared/ipc/contract'
import { MAX_LABELS } from '@shared/labelSheet'
import { formatQuantity, QUANTITY_SCALE } from '@shared/quantity'

export interface ReceiptLabelItem {
  variantId: number
  name: string
  detail: string
  copies: number
}

/**
 * Builds one label-dialog item per pack size on a goods receipt, summing repeated lines and
 * defaulting copies to whole units received (or 1 for fractional units), capped at 500.
 */
export function labelsForReceipt(lines: readonly PurchaseLineDetail[]): ReceiptLabelItem[] {
  const grouped = new Map<
    number,
    {
      variantId: number
      name: string
      sku: string
      unitCode: string
      allowsFraction: boolean
      quantityMilli: number
    }
  >()

  for (const line of lines) {
    const existing = grouped.get(line.variantId)
    if (existing) {
      existing.quantityMilli += line.quantityMilli
    } else {
      grouped.set(line.variantId, {
        variantId: line.variantId,
        name: line.name,
        sku: line.sku,
        unitCode: line.unitCode,
        allowsFraction: line.allowsFraction,
        quantityMilli: line.quantityMilli
      })
    }
  }

  return [...grouped.values()].map((entry) => ({
    variantId: entry.variantId,
    name: entry.name,
    detail: `${entry.sku} · ${formatQuantity(entry.quantityMilli)} ${entry.unitCode} received`,
    copies: entry.allowsFraction
      ? 1
      : Math.min(MAX_LABELS, Math.max(0, Math.floor(entry.quantityMilli / QUANTITY_SCALE)))
  }))
}
