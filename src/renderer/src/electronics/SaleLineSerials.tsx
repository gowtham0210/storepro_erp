import type { SaleLineSerial } from '@shared/ipc/contract'
import { isImeiShaped } from '@shared/serials'
import { formatStoreTime, startOfBusinessDay } from '@shared/storeTime'
import { useStoreTimeZone } from '../store/storeContext'

/** M25-08: the serial or IMEI number of each device sold on an invoice line, and its warranty. */
export function SaleLineSerials({
  serials
}: {
  serials: readonly SaleLineSerial[] | undefined
}): React.JSX.Element | null {
  const timeZone = useStoreTimeZone()
  if (!serials || serials.length === 0) return null
  const first = serials[0]
  const ends = first?.warrantyEndsOn ?? null
  const months = first?.warrantyMonths ?? 0
  return (
    <div className="mt-0.5 text-xs text-fg-muted" data-testid="sale-line-serials">
      {serials.map((d) => (
        <div key={d.serialPrimary}>
          {isImeiShaped(d.serialPrimary) ? 'IMEI' : 'S/N'}: {d.serialPrimary}
          {d.serialSecondary ? ` / ${d.serialSecondary}` : ''}
        </div>
      ))}
      <div>
        {ends
          ? `Warranty: ${months} ${months === 1 ? 'month' : 'months'}, till ${formatStoreTime(startOfBusinessDay(ends, timeZone), timeZone, 'date')}`
          : 'No warranty'}
      </div>
    </div>
  )
}
