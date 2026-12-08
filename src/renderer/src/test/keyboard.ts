import { fireEvent } from '@testing-library/react'
import type userEvent from '@testing-library/user-event'

type User = ReturnType<typeof userEvent.setup>

/** Tabs forward through the page until `target` has focus, as a person without a mouse would. */
export async function tabTo(user: User, target: HTMLElement, limit = 120): Promise<void> {
  for (let presses = 0; presses < limit; presses += 1) {
    if (document.activeElement === target) return
    await user.tab()
  }
  throw new Error(
    `Could not reach "${target.getAttribute('aria-label') ?? target.textContent}" with the Tab key in ${limit} presses`
  )
}

/** Tabs to a control and presses Enter on it. */
export async function pressEnterOn(user: User, target: HTMLElement): Promise<void> {
  await tabTo(user, target)
  await user.keyboard('{Enter}')
}

/**
 * Tabs to a drop-down and picks an option. jsdom does not move a drop-down with the arrow keys the
 * way a browser does, so the choice itself is sent as the change a browser would make.
 */
export async function chooseWithKeyboard(
  user: User,
  select: HTMLElement,
  value: string
): Promise<void> {
  await tabTo(user, select)
  fireEvent.change(select, { target: { value } })
}
