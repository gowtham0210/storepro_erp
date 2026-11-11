import { useEffect, useState } from 'react'
import { businessDateOf } from '@shared/storeTime'

const CHECK_EVERY_MS = 60_000

/**
 * Today's business date at the store, which moves on at midnight while a
 * screen stays open. Checked once a minute; a re-render happens only when
 * the date changes.
 */
export function useBusinessToday(timeZone: string): string {
  const [today, setToday] = useState(() => businessDateOf(Date.now(), timeZone))
  useEffect(() => {
    const timer = setInterval(() => setToday(businessDateOf(Date.now(), timeZone)), CHECK_EVERY_MS)
    return () => clearInterval(timer)
  }, [timeZone])
  return today
}
