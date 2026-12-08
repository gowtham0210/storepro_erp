import type {
  SerialEventCode,
  SerialLookupEvent,
  SerialLookupWarranty,
  SerialStatusCode
} from '@shared/ipc/contract'
import type { Tone } from '../components/ui'

export function statusLabel(status: SerialStatusCode): { text: string; tone: Tone } {
  switch (status) {
    case 'IN_STOCK':
      return { text: 'In stock', tone: 'info' }
    case 'SOLD':
      return { text: 'Sold', tone: 'success' }
    case 'FAULTY':
      return { text: 'Faulty', tone: 'warning' }
    case 'WRITTEN_OFF':
      return { text: 'Written off', tone: 'danger' }
  }
}

const EVENT_WORDS: Record<SerialEventCode, string> = {
  RECEIVED: 'Received from the supplier',
  ADJUSTED_IN: 'Added to stock',
  SOLD: 'Sold',
  SALE_VOIDED: 'Sale voided, back in stock',
  RETURNED_RESTOCK: 'Returned by the customer, back in stock',
  RETURNED_FAULTY: 'Returned by the customer, faulty',
  RETURNED_WRITTEN_OFF: 'Returned by the customer, written off',
  ADJUSTED_OUT: 'Taken out of stock',
  FAULTY_WRITTEN_OFF: 'Faulty device written off',
  SERIAL_CORRECTED: 'Serial number corrected'
}

const DOCUMENT_WORDS = {
  goods_receipt: 'Goods receipt',
  stock_adjustment: 'Stock adjustment',
  sale: 'Invoice',
  sale_return: 'Return'
} as const

/** One line of a device's history, in plain words. */
export function eventText(event: SerialLookupEvent): string {
  const parts = [EVENT_WORDS[event.eventType]]
  if (event.eventType === 'SERIAL_CORRECTED' && event.newSerialPrimary) {
    parts.push(
      `to ${event.newSerialPrimary}${event.newSerialSecondary ? ` / ${event.newSerialSecondary}` : ''}`
    )
  }
  if (event.document) {
    parts.push(`(${DOCUMENT_WORDS[event.document.type]} ${event.document.number})`)
  }
  return parts.join(' ')
}

export function warrantyLabel(warranty: SerialLookupWarranty): { text: string; tone: Tone } {
  switch (warranty.state) {
    case 'in_warranty':
      return { text: 'In warranty', tone: 'success' }
    case 'expired':
      return { text: 'Expired', tone: 'danger' }
    case 'none':
      return { text: 'No warranty', tone: 'neutral' }
    case 'ended':
      return { text: 'No active warranty', tone: 'warning' }
  }
}
