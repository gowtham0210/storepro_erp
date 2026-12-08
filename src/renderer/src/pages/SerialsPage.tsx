import { useQuery } from '@tanstack/react-query'
import { Search, SearchX } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Alert, EmptyState, PageHeader, Spinner, TextInput } from '../components/ui'
import { DeviceCard } from '../electronics/DeviceCard'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'

/** M25-11: find a device by serial, IMEI, invoice number or customer phone number. */
export default function SerialsPage(): React.JSX.Element {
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
      <PageHeader
        title="Serial numbers"
        description="Find a device by its serial or IMEI number, an invoice number, or the customer's phone number. See its history and whether it is in warranty."
      />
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
