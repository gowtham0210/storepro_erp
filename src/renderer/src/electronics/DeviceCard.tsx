import { useState } from 'react'
import { Link } from 'react-router'
import type { SerialLookupDevice } from '@shared/ipc/contract'
import { formatStoreTime, startOfBusinessDay } from '@shared/storeTime'
import { Badge, Button, Card } from '../components/ui'
import { useStoreTimeZone } from '../store/storeContext'
import { CorrectSerialDialog } from './CorrectSerialDialog'
import { eventText, statusLabel, warrantyLabel } from './serialWords'

/** M25-11: one device on the warranty lookup, with its sale, warranty and history. */
export function DeviceCard({ device }: { device: SerialLookupDevice }): React.JSX.Element {
  const timeZone = useStoreTimeZone()
  const [showHistory, setShowHistory] = useState(false)
  const [correcting, setCorrecting] = useState(false)
  const status = statusLabel(device.status)
  const warranty = device.warranty ? warrantyLabel(device.warranty) : null
  const name = device.variantName
    ? `${device.productName} ${device.variantName}`
    : device.productName
  const date = (ms: number): string => formatStoreTime(ms, timeZone, 'date')
  const endsOn = device.warranty?.endsOn
    ? date(startOfBusinessDay(device.warranty.endsOn, timeZone))
    : null

  return (
    <Card>
      <div className="space-y-3" data-testid="device-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="font-mono text-base font-semibold text-fg">
              {device.serialPrimary}
              {device.serialSecondary ? ` / ${device.serialSecondary}` : ''}
            </div>
            <div className="text-sm text-fg-muted">
              {name} · {device.sku}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {device.isPlaceholder && <Badge tone="warning">Serial number missing</Badge>}
            <Badge tone={status.tone}>{status.text}</Badge>
            {warranty && <Badge tone={warranty.tone}>{warranty.text}</Badge>}
          </div>
        </div>

        {device.sale ? (
          <div className="text-sm text-fg">
            Sold on{' '}
            <Link
              className="font-mono font-semibold underline"
              to={`/sales?q=${encodeURIComponent(device.sale.invoiceNumber)}`}
            >
              {device.sale.invoiceNumber}
            </Link>{' '}
            on {date(device.sale.soldAt)}
            {device.sale.customerName
              ? ` to ${device.sale.customerName}${device.sale.customerPhone ? ` (${device.sale.customerPhone})` : ''}`
              : ' (no customer on the bill)'}
            .
          </div>
        ) : (
          <div className="text-sm text-fg-muted">This device has not been sold.</div>
        )}
        {device.warranty && (
          <div className="text-sm text-fg">
            {device.warranty.note
              ? `${device.warranty.note}. `
              : device.warranty.state === 'none'
                ? 'This sale carried no warranty. '
                : ''}
            {endsOn && !device.warranty.note
              ? `Warranty of ${device.warranty.months} ${device.warranty.months === 1 ? 'month' : 'months'}, ${device.warranty.state === 'expired' ? 'ended' : 'ends'} ${endsOn}.`
              : ''}
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setShowHistory((open) => !open)}>
            {showHistory ? 'Hide history' : 'Show history'}
          </Button>
          <Button size="sm" onClick={() => setCorrecting(true)}>
            {device.isPlaceholder ? 'Fill in serial number' : 'Correct serial number'}
          </Button>
        </div>

        {showHistory && (
          <ol
            className="space-y-1 border-t border-divider pt-3 text-sm"
            aria-label="Device history"
          >
            {device.history.map((event) => (
              <li key={event.serialEventId} className="flex flex-wrap gap-x-3">
                <span className="text-fg-muted">{formatStoreTime(event.occurredAt, timeZone)}</span>
                <span className="text-fg">{eventText(event)}</span>
                <span className="text-fg-muted">
                  by {event.byUserName}
                  {event.approvedByUserName ? `, approved by ${event.approvedByUserName}` : ''}
                  {event.reason ? ` · ${event.reason}` : ''}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
      {correcting && <CorrectSerialDialog device={device} onClose={() => setCorrecting(false)} />}
    </Card>
  )
}
