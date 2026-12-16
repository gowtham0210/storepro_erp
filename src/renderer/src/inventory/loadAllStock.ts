import type { StockListItem } from '@shared/ipc/contract'
import { invoke } from '../ipc/client'

/** Each request works out the stock of every item, so a few large ones are far quicker than many small ones. */
export const STOCK_LOAD_SIZE = 5000

/**
 * Load every active tracked item for the physical count sheet.
 * Deduplicates by variantId in case stock changes shift rows between pages,
 * and rejects if any page fails so the sheet never opens with partial data.
 */
export async function loadAllStock(pageSize = STOCK_LOAD_SIZE): Promise<StockListItem[]> {
  const byId = new Map<number, StockListItem>()
  let offset = 0

  while (true) {
    const page = await invoke('inventory:list', { limit: pageSize, offset })
    if (page.items.length === 0) break
    for (const item of page.items) {
      if (!byId.has(item.variantId)) byId.set(item.variantId, item)
    }
    offset += page.items.length
    if (offset >= page.total) break
  }

  return [...byId.values()]
}
