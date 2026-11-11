import type { useQueryClient } from '@tanstack/react-query'

/** Everything a repayment, its reversal or a credit change can alter (M17). */
export async function refreshCustomerCredit(
  queryClient: ReturnType<typeof useQueryClient>
): Promise<void> {
  await Promise.all(
    [
      'customers:list',
      'customers:get-credit-status',
      'customers:get-statement',
      'customers:list-invoices',
      'customers:list-repayments',
      'customers:get-repayment',
      'customers:get-opening-balance'
    ].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))
  )
}
