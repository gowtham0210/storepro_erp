import { useQuery } from '@tanstack/react-query'
import type { CustomerDevice } from '@shared/ipc/contract'
import { businessDateOf } from '@shared/storeTime'
import { formatBusinessDate } from '@shared/supplierDocuments'
import { Alert, Badge, DataTable, EmptyState, type Column } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { useEnabledModules, useStoreTimeZone } from '../store/storeContext'
import { warrantyLabel } from './serialWords'

/**
 * M25-16: on a customer's account page, the devices they bought with the invoice and where each
 * warranty stands. Nothing is shown while the Electronics module is off.
 */
export function CustomerDevicesSection({
  customerId
}: {
  customerId: number
}): React.JSX.Element | null {
  const electronics = useEnabledModules().includes('electronics')
  const timeZone = useStoreTimeZone()
  const devices = useQuery({
    queryKey: ['serials:customer-devices', customerId],
    queryFn: () => invoke('serials:customer-devices', { customerId }),
    enabled: electronics
  })
  if (!electronics) return null

  const columns: Column<CustomerDevice>[] = [
    {
      id: 'device',
      header: 'Device',
      cell: (d) => (
        <span>
          {d.productName}
          {d.variantName ? ` (${d.variantName})` : ''}
          <span className="block font-mono text-sm text-fg-muted">
            {d.serialPrimary}
            {d.serialSecondary ? ` / ${d.serialSecondary}` : ''}
          </span>
        </span>
      )
    },
    {
      id: 'invoice',
      header: 'Bought on',
      cell: (d) => (
        <span>
          <span className="font-mono">{d.invoiceNumber}</span>
          <span className="block text-sm text-fg-muted">
            {formatBusinessDate(businessDateOf(d.soldAt, timeZone))}
          </span>
        </span>
      )
    },
    {
      id: 'warranty',
      header: 'Warranty',
      cell: (d) => {
        const label = warrantyLabel(d.warranty)
        const endsOn = d.warranty.state === 'ended' ? null : d.warranty.endsOn
        return (
          <span>
            <Badge tone={label.tone}>
              {d.warranty.state === 'ended' ? 'Returned' : label.text}
            </Badge>
            {endsOn && (
              <span className="block text-sm text-fg-muted">
                {d.warranty.state === 'expired' ? 'Ended' : 'Until'} {formatBusinessDate(endsOn)}
              </span>
            )}
          </span>
        )
      }
    }
  ]

  return (
    <section aria-labelledby="customer-devices">
      <h3 id="customer-devices" className="mb-2 font-medium">
        Devices bought
      </h3>
      {devices.error ? (
        <Alert tone="danger">{describeError(devices.error).message}</Alert>
      ) : (
        <DataTable
          caption="Devices bought"
          columns={columns}
          rows={devices.data ?? []}
          getRowId={(d) => d.serialUnitId}
          loading={devices.isPending}
          empty={<EmptyState title="No devices bought yet" />}
        />
      )}
    </section>
  )
}
