import { MoreHorizontal } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { cx } from '../../lib/cx'
import { Button, type ButtonSize, type ButtonVariant } from './Button'

export interface MenuItem {
  id: string
  /** Written out in full: a menu exists so that nobody has to guess what an icon means. */
  label: string
  icon?: ReactNode
  onSelect: () => void
  disabled?: boolean
}

export interface MenuButtonProps {
  /** Names the button for screen readers, so rows of them are told apart ("More actions for Meena"). */
  label: string
  items: readonly MenuItem[]
  /** The words on the button. */
  children?: ReactNode
  icon?: ReactNode
  size?: ButtonSize
  variant?: ButtonVariant
}

/**
 * A button that opens a short list of actions, for the less common things a row can do.
 *
 * Keyboard: Enter, Space or the Down arrow opens it on the first item (Up arrow on the last);
 * the arrows, Home and End move; Enter or Space picks; Esc closes and returns to the button;
 * Tab closes and carries on. The list sits in the page's top layer so a table's own scrolling
 * never clips it, and it flips above the button when there is no room below.
 */
export function MenuButton({
  label,
  items,
  children = 'More',
  icon = <MoreHorizontal />,
  size = 'sm',
  variant = 'ghost'
}: MenuButtonProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [placement, setPlacement] = useState<{ top: number; right: number } | null>(null)
  const [focusAt, setFocusAt] = useState<'first' | 'last'>('first')
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuId = useId()

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false)
    if (returnFocus) triggerRef.current?.focus()
  }, [])

  const show = (at: 'first' | 'last'): void => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect) return
    setPlacement({ top: rect.bottom + 4, right: window.innerWidth - rect.right })
    setFocusAt(at)
    setOpen(true)
  }

  // Once the list is on screen: flip above the button if it would run off the bottom, then focus.
  useLayoutEffect(() => {
    if (!open) return
    const menu = menuRef.current
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!menu || !rect) return
    if (
      rect.bottom + 4 + menu.offsetHeight > window.innerHeight &&
      rect.top - 4 > menu.offsetHeight
    ) {
      setPlacement({ top: rect.top - 4 - menu.offsetHeight, right: window.innerWidth - rect.right })
    }
    const enabled = menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')
    const target = focusAt === 'first' ? enabled[0] : enabled[enabled.length - 1]
    target?.focus()
  }, [open, focusAt])

  // Clicking elsewhere, scrolling or resizing closes it.
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent): void => {
      const target = event.target as Node
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      close(false)
    }
    const away = (): void => close(false)
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', away)
    window.addEventListener('scroll', away, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('resize', away)
      window.removeEventListener('scroll', away, true)
    }
  }, [open, close])

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      show(event.key === 'ArrowDown' ? 'first' : 'last')
    }
  }

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const enabled = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')
    )
    const at = enabled.indexOf(document.activeElement as HTMLElement)
    const move = (to: number): void => {
      event.preventDefault()
      enabled[(to + enabled.length) % enabled.length]?.focus()
    }
    if (event.key === 'ArrowDown') move(at + 1)
    else if (event.key === 'ArrowUp') move(at < 0 ? -1 : at - 1)
    else if (event.key === 'Home') move(0)
    else if (event.key === 'End') move(-1)
    else if (event.key === 'Escape') {
      // Esc must not also close a dialog or clear a search behind the list.
      event.preventDefault()
      event.stopPropagation()
      close(true)
    } else if (event.key === 'Tab') close(false)
  }

  const pick = (item: MenuItem): void => {
    // Focus goes back to the button first, so a dialog the action opens returns focus to it later.
    triggerRef.current?.focus()
    setOpen(false)
    item.onSelect()
  }

  return (
    <>
      <Button
        ref={triggerRef}
        size={size}
        variant={variant}
        icon={icon}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? close(false) : show('first'))}
        onKeyDown={onTriggerKeyDown}
      >
        {children}
      </Button>
      {open &&
        placement &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={label}
            onKeyDown={onMenuKeyDown}
            style={{ position: 'fixed', top: placement.top, right: placement.right }}
            className="z-50 min-w-48 rounded-md border border-divider bg-surface py-1 text-fg shadow-lg"
          >
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                tabIndex={-1}
                onClick={() => pick(item)}
                className={cx(
                  'flex w-full items-center gap-2 px-3 py-2 text-left text-base',
                  'hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-none',
                  'disabled:cursor-not-allowed disabled:opacity-50'
                )}
              >
                {item.icon && (
                  <span aria-hidden className="inline-flex size-4 items-center [&>svg]:size-full">
                    {item.icon}
                  </span>
                )}
                {item.label}
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  )
}
