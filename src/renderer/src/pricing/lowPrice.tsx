import { useState } from 'react'
import { AppError } from '@shared/ipc/errors'
import { Alert } from '../components/ui'

/** The warning the server sends when a price is under the cost or the minimum margin (M10-15). */
function lowPriceMessage(failure: unknown): string | null {
  if (!(failure instanceof AppError) || failure.code !== 'CONFLICT') return null
  const details = failure.details
  if (typeof details === 'object' && details !== null && 'lowPrice' in details) {
    return failure.message
  }
  return null
}

/**
 * M10-15: a price that sells under the cost, or leaves less than the store's minimum margin, is
 * warned about first. The person saving it can go ahead ("Save anyway"), which sends the same
 * request again saying they have seen the warning. Change anything and the next save checks
 * again.
 */
export function useLowPrice(): {
  warning: string | null
  /** Add to the request: says the warning was seen, if this is the request that was warned about. */
  acknowledge: (request: unknown) => { acknowledgeLowPrice?: true }
  /** Call with a failure; true when it was this warning (so it is shown, not treated as an error). */
  handle: (failure: unknown, request: unknown) => boolean
} {
  const [warned, setWarned] = useState<{ message: string; request: string } | null>(null)
  return {
    warning: warned?.message ?? null,
    acknowledge: (request) =>
      warned !== null && warned.request === JSON.stringify(request)
        ? { acknowledgeLowPrice: true }
        : {},
    handle: (failure, request) => {
      const message = lowPriceMessage(failure)
      if (message === null) {
        setWarned(null)
        return false
      }
      setWarned({ message, request: JSON.stringify(request) })
      return true
    }
  }
}

export function LowPriceAlert({ warning }: { warning: string | null }): React.JSX.Element | null {
  if (warning === null) return null
  return (
    <Alert tone="warning" title="This price is too low">
      {warning} Choose “Save anyway” to keep it, or change the price.
    </Alert>
  )
}
