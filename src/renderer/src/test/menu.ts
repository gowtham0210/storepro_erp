import { screen } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'

/** Open a row's "More actions" list and return the names of what it offers. */
export async function openMore(user: UserEvent, rowName: string): Promise<string[]> {
  await user.click(await screen.findByRole('button', { name: `More actions for ${rowName}` }))
  return (await screen.findAllByRole('menuitem')).map((item) => item.textContent ?? '')
}

/** Choose one action from a row's "More actions" list. */
export async function chooseMore(user: UserEvent, rowName: string, action: string): Promise<void> {
  await openMore(user, rowName)
  await user.click(await screen.findByRole('menuitem', { name: action }))
}
