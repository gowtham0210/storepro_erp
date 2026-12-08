import type { ReturnableSerial } from '@shared/ipc/contract'
import { Select } from '../components/ui'
import { DEVICE_CHOICES, type DeviceChoice } from './returnDevices'

/** M25-13: choose which devices of an invoice line come back, and in what state. */
export function ReturnDevicePicker({
  itemName,
  devices,
  choices,
  onChange
}: {
  itemName: string
  devices: readonly ReturnableSerial[]
  choices: Readonly<Record<number, DeviceChoice>>
  onChange: (serialUnitId: number, choice: DeviceChoice) => void
}): React.JSX.Element {
  return (
    <ul className="space-y-2" aria-label={`Devices sold: ${itemName}`}>
      {devices.map((device) => {
        const name = `${device.serialPrimary}${device.serialSecondary ? ` / ${device.serialSecondary}` : ''}`
        return (
          <li
            key={device.serialUnitId}
            className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[2fr_1.5fr]"
          >
            <span className="font-mono text-sm text-fg">{name}</span>
            {device.returnable ? (
              <Select
                value={choices[device.serialUnitId] ?? ''}
                onChange={(event) =>
                  onChange(device.serialUnitId, event.target.value as DeviceChoice)
                }
                options={DEVICE_CHOICES}
                aria-label={`What happens to ${name}`}
              />
            ) : (
              <span className="text-sm text-fg-muted">Cannot come back: {device.problem}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
