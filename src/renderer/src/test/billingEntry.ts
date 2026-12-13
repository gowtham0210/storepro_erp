import { screen, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'

/**
 * Putting items on the bill from a test. The counter has a search bar ("Find items") and a Scan
 * barcode window with the old scan field; these do what a person does with them.
 */

const SCAN_FIELD = 'Scan barcode or enter SKU'

/** Opens the Scan barcode window (or finds it already open). Returns the dialog. */
export async function openScan(user: UserEvent): Promise<HTMLElement> {
  const open = screen.queryByRole('dialog', { name: 'Scan barcode' })
  if (open) return open
  // With an empty bill there is a second Scan barcode button in the middle of the screen.
  const [opener] = await screen.findAllByRole('button', { name: /Scan barcode/ })
  if (!opener) throw new Error('No Scan barcode button')
  await user.click(opener)
  return screen.findByRole('dialog', { name: 'Scan barcode' })
}

/** The scan field inside the open Scan barcode window. */
export async function scanField(user: UserEvent): Promise<HTMLElement> {
  return within(await openScan(user)).getByLabelText(SCAN_FIELD)
}

/** Types a code in the Scan barcode window and leaves the window open (to see an error, or scan more). */
export async function scanAttempt(user: UserEvent, code: string): Promise<HTMLElement> {
  const dialog = await openScan(user)
  await user.type(within(dialog).getByLabelText(SCAN_FIELD), `${code}{Enter}`)
  return dialog
}

/** Scans a code that is on a product or device, waits for it to be added, and closes the window. */
export async function scanItem(user: UserEvent, code: string): Promise<void> {
  const dialog = await scanAttempt(user, code)
  await within(dialog).findByText(/Added to the bill/)
  await closeScan(user)
}

export async function closeScan(user: UserEvent): Promise<void> {
  const dialog = screen.queryByRole('dialog', { name: 'Scan barcode' })
  if (dialog) await user.click(within(dialog).getByRole('button', { name: 'Done' }))
}

/** Types in the "Find items" search bar and adds the result with this name. */
export async function findAndAdd(user: UserEvent, query: string, itemName: string): Promise<void> {
  await user.type(await screen.findByLabelText('Find items'), query)
  await user.click(await screen.findByRole('button', { name: `Add ${itemName} to bill` }))
}

/**
 * An item's name as it appears in the bill table. The name is also in the bill preview on the right,
 * so a plain text search for it finds two places.
 */
export async function billItem(name: string): Promise<HTMLElement> {
  const table = await screen.findByRole('table', { name: 'Current bill items' })
  return within(table).findByText(name)
}
