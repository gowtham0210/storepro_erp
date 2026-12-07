import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import type { ResolvedLinePrice } from '@shared/ipc/contract'
import { invoke } from '../ipc/client'
import { applyResolvedPrices, type CartState } from './cart'

const NONE: readonly ResolvedLinePrice[] = []

/**
 * M10-11: the bill with the prices the price lists give for its customer and quantities. The
 * answer comes from the main process, the same function that checks the price at checkout, so
 * what the cashier sees is what checkout expects. Until it arrives the lines show the
 * catalogue price. `resolving` is true while an answer is awaited.
 */
export function useResolvedCart(cart: CartState): { cart: CartState; resolving: boolean } {
  const lines = cart.lines.map((line) => ({
    variantId: line.variantId,
    quantityMilli: line.quantityMilli
  }))
  const signature = lines.map((line) => `${line.variantId}:${line.quantityMilli}`).join(',')
  const query = useQuery({
    queryKey: ['prices:resolve', cart.customerId, signature],
    queryFn: () => invoke('prices:resolve', { customerId: cart.customerId, lines }),
    enabled: lines.length > 0,
    placeholderData: keepPreviousData
  })
  const resolved = Array.isArray(query.data) ? query.data : NONE
  const priced = useMemo(() => applyResolvedPrices(cart, resolved), [cart, resolved])
  return { cart: priced, resolving: lines.length > 0 && query.isFetching }
}
