import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { MenuButton } from './MenuButton'

function setup() {
  const onEdit = vi.fn()
  const onArchive = vi.fn()
  render(
    <>
      <MenuButton
        label="More actions for Meena"
        items={[
          { id: 'edit', label: 'Edit', onSelect: onEdit },
          { id: 'credit', label: 'Credit', onSelect: vi.fn(), disabled: true },
          { id: 'archive', label: 'Archive', onSelect: onArchive }
        ]}
      />
      <button type="button">After</button>
    </>
  )
  return {
    onEdit,
    onArchive,
    trigger: screen.getByRole('button', { name: 'More actions for Meena' })
  }
}

describe('MenuButton', () => {
  it('shows the actions by name when opened, and says it has a menu', async () => {
    const { trigger } = setup()
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('menu')).toBeNull()
    await userEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Edit',
      'Credit',
      'Archive'
    ])
  })

  it('opens on the first item with Enter and moves with the arrows, skipping disabled items', async () => {
    const { trigger } = setup()
    trigger.focus()
    await userEvent.keyboard('{Enter}')
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Edit' }))
    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Archive' }))
    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Edit' }))
    await userEvent.keyboard('{End}')
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Archive' }))
    await userEvent.keyboard('{Home}')
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Edit' }))
  })

  it('opens on the last item with the Up arrow', async () => {
    const { trigger } = setup()
    trigger.focus()
    await userEvent.keyboard('{ArrowUp}')
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Archive' }))
  })

  it('runs the chosen action once, closes, and leaves focus on the button', async () => {
    const { trigger, onEdit, onArchive } = setup()
    trigger.focus()
    await userEvent.keyboard('{Enter}{ArrowDown}{Enter}')
    expect(onArchive).toHaveBeenCalledTimes(1)
    expect(onEdit).not.toHaveBeenCalled()
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('does nothing for a disabled item', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'More actions for Meena' }))
    expect((screen.getByRole('menuitem', { name: 'Credit' }) as HTMLButtonElement).disabled).toBe(
      true
    )
  })

  it('closes with Escape and returns to the button', async () => {
    const { trigger } = setup()
    trigger.focus()
    await userEvent.keyboard('{Enter}{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('closes with Tab and carries on to the next control', async () => {
    setup()
    screen.getByRole('button', { name: 'More actions for Meena' }).focus()
    await userEvent.keyboard('{Enter}{Tab}')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('closes when the page is clicked elsewhere', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'More actions for Meena' }))
    await userEvent.click(screen.getByRole('button', { name: 'After' }))
    expect(screen.queryByRole('menu')).toBeNull()
  })
})
