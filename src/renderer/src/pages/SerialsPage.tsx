import { useQuery } from '@tanstack/react-query'
import { Search, SearchX } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Alert, Button, EmptyState, PageHeader, Spinner, TextInput } from '../components/ui'
import { DeviceCard } from '../electronics/DeviceCard'
import { WarrantyClaimsTab } from '../electronics/WarrantyClaimsTab'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'

const TABS = [
  ['find', 'Find a device'],
  ['claims', 'Warranty claims']
] as const
type TabId = (typeof TABS)[number][0]

/**
 * M25-11: find a device by serial, IMEI, invoice number or customer phone number. M25-15: and
 * a second tab with the warranty claims.
 */
export default function SerialsPage(): React.JSX.Element {
  const [params, setParams] = useSearchParams()
  const tab: TabId = params.get('tab') === 'claims' ? 'claims' : 'find'
  const choose = (id: TabId): void =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (id === 'find') next.delete('tab')
        else next.set('tab', id)
        return next
      },
      { replace: true }
    )

  return (
    <>
      <PageHeader
        title="Serial numbers"
        description="Find a device by its serial or IMEI number, an invoice number, or the customer's phone number. See its history, whether it is in warranty, and its warranty claims."
      />
      <div role="tablist" aria-label="Serial numbers" className="mb-4 flex flex-wrap gap-2">
        {TABS.map(([id, label]) => (
          <Button
            key={id}
            role="tab"
            aria-selected={tab === id}
            variant={tab === id ? 'primary' : 'secondary'}
            onClick={() => choose(id)}
          >
            {label}
          </Button>
        ))}
      </div>
      {tab === 'find' ? <FindDevice /> : <WarrantyClaimsTab />}
    </>
  )
}

function FindDevice(): React.JSX.Element {
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 250)
    return () => clearTimeout(timer)
  }, [text])

  const result = useQuery({
    queryKey: ['serials:lookup', query],
    queryFn: () => invoke('serials:lookup', { query }),
    enabled: query !== ''
  })

  return (
    <>
      <div className="mb-4 max-w-xl">
        <TextInput
          type="search"
          aria-label="Serial, IMEI, invoice number or phone number"
          placeholder="Serial, IMEI, invoice number or phone number"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      {query === '' ? (
        <EmptyState
          icon={<Search />}
          title="Search for a device"
          description="Type or scan a serial or IMEI number, or an invoice number, or the customer's phone number."
        />
      ) : result.isLoading ? (
        <Spinner label="Searching" />
      ) : result.error ? (
        <Alert tone="danger">{describeError(result.error).message}</Alert>
      ) : result.data && result.data.devices.length === 0 ? (
        <EmptyState
          icon={<SearchX />}
          title="No device found"
          description="Check the number. The whole serial or IMEI, invoice number or at least 4 digits of the phone number are needed."
        />
      ) : (
        <div className="space-y-3">
          {result.data?.truncated && (
            <Alert tone="info">
              More devices match than are shown. Type a serial number to see one device.
            </Alert>
          )}
          {result.data?.devices.map((device) => (
            <DeviceCard key={device.serialUnitId} device={device} />
          ))}
        </div>
      )}
    </>
  )
}
