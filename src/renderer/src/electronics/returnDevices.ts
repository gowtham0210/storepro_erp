import type { ReturnInputSerial, ReturnableSerial } from '@shared/ipc/contract'
import type { ReturnDisposition } from '@shared/returns'

/**
 * M25-13: what the person chose for one device on the return screen. Empty means the device
 * is not coming back. The choice sets both its condition and what happens to it
 * (docs/returns.md §16): a faulty device is never put back into stock.
 */
export type DeviceChoice = '' | 'sealed' | 'opened' | 'faulty' | 'write_off'

export const DEVICE_CHOICES: { value: DeviceChoice; label: string }[] = [
  { value: '', label: 'Not coming back' },
  { value: 'sealed', label: 'Sealed: back into stock' },
  { value: 'opened', label: 'Opened: back into stock' },
  { value: 'faulty', label: 'Faulty: set aside' },
  { value: 'write_off', label: 'Beyond use: write off' }
]

const OUTCOME: Record<
  Exclude<DeviceChoice, ''>,
  { condition: ReturnInputSerial['condition']; disposition: ReturnDisposition }
> = {
  sealed: { condition: 'sealed', disposition: 'restock' },
  opened: { condition: 'opened', disposition: 'restock' },
  faulty: { condition: 'faulty', disposition: 'quarantine' },
  write_off: { condition: 'faulty', disposition: 'write_off' }
}

export interface DeviceGroup {
  disposition: ReturnDisposition
  serials: ReturnInputSerial[]
}

/** The devices chosen for a line, grouped by what happens to them: one return line for each. */
export function groupDeviceChoices(
  devices: readonly ReturnableSerial[],
  choices: Readonly<Record<number, DeviceChoice>>
): DeviceGroup[] {
  const groups = new Map<ReturnDisposition, ReturnInputSerial[]>()
  for (const device of devices) {
    const choice = choices[device.serialUnitId] ?? ''
    if (choice === '' || !device.returnable) continue
    const { condition, disposition } = OUTCOME[choice]
    groups.set(disposition, [
      ...(groups.get(disposition) ?? []),
      { serialUnitId: device.serialUnitId, condition }
    ])
  }
  return [...groups].map(([disposition, serials]) => ({ disposition, serials }))
}
