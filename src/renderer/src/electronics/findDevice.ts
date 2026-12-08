import type { ItemLookup } from '@shared/ipc/contract'
import { invoke } from '../ipc/client'
import type { CartSerial } from '../sales/cart'

/**
 * M25-06: find a device by the serial or IMEI typed or scanned, and the item it belongs to.
 * `onlyVariantId` limits it to one item (the box under a bill line). Returns null when nothing
 * matches, or `error` when the device cannot be sold.
 */
export async function findDeviceForSale(
  text: string,
  onlyVariantId?: number
): Promise<{ error: string } | { item: ItemLookup; serial: CartSerial } | null> {
  const matches = await invoke('serials:find-for-sale', { text })
  const match =
    onlyVariantId === undefined ? matches[0] : matches.find((m) => m.variantId === onlyVariantId)
  if (!match) {
    const other = matches[0]
    return other && onlyVariantId !== undefined
      ? { error: `${other.serialPrimary} belongs to a different item: ${other.name}.` }
      : null
  }
  if (!match.sellable) return { error: `${match.serialPrimary} is ${match.problem}.` }
  const item = await invoke('products:find-by-barcode', { barcode: match.sku })
  if (!item) return { error: `The item for ${match.serialPrimary} was not found.` }
  return {
    item,
    serial: {
      serialUnitId: match.serialUnitId,
      serialPrimary: match.serialPrimary,
      serialSecondary: match.serialSecondary,
      isPlaceholder: match.isPlaceholder,
      problem: null
    }
  }
}
