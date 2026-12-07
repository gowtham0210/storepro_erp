import type { useQueryClient } from '@tanstack/react-query'

/** Everything a purchase can change: the purchase lists, stock levels and item costs. */
export async function refreshPurchases(
  queryClient: ReturnType<typeof useQueryClient>
): Promise<void> {
  await Promise.all(
    [
      'purchases:list-orders',
      'purchases:get-order',
      'purchases:list-receipts',
      'purchases:get-receipt',
      'purchases:cost-history',
      'suppliers:list',
      'inventory:list',
      'inventory:movements',
      'products:list',
      'products:get'
    ].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))
  )
}

/** M15-17: everything a supplier payment or its reversal can change. */
export async function refreshSupplierDues(
  queryClient: ReturnType<typeof useQueryClient>
): Promise<void> {
  await Promise.all(
    [
      'suppliers:list',
      'suppliers:list-bills',
      'suppliers:list-payments',
      'suppliers:get-payment',
      'suppliers:get-statement',
      'purchases:list-receipts',
      'purchases:get-receipt'
    ].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))
  )
}

/**
 * M15-13, M15-14: everything a supplier return or credit note, its reversal or setting it
 * against bills can change: the supplier's account and bills, and (for goods) stock.
 */
export async function refreshSupplierReturns(
  queryClient: ReturnType<typeof useQueryClient>
): Promise<void> {
  await refreshSupplierDues(queryClient)
  await Promise.all(
    [
      'suppliers:list-credit-notes',
      'suppliers:get-credit-note',
      'suppliers:list-returnable',
      'inventory:list',
      'inventory:movements',
      'products:list',
      'products:get'
    ].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))
  )
}
