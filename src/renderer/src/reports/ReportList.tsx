import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Field, Select, type SelectOption } from '../components/ui'
import { cx } from '../lib/cx'
import type { ReportGroup, TabId } from './reportGroups'

interface ReportListProps {
  groups: readonly ReportGroup[]
  selected: TabId
  onSelect: (id: TabId) => void
}

/**
 * Navigation between reports. Shows a grouped vertical list when the page is
 * wide enough (58rem), and a grouped dropdown when space is tight.
 */
export function ReportList({ groups, selected, onSelect }: ReportListProps): React.JSX.Element {
  const baseId = useId()
  const itemRefs = useRef(new Map<TabId, HTMLButtonElement>())
  const listRef = useRef<HTMLDivElement>(null)
  const [roving, setRoving] = useState<{ forSelected: TabId; id: TabId } | null>(null)

  const flatItems = groups.flatMap((group) => group.items)
  const activeRovingId = roving?.forSelected === selected ? roving.id : null
  const tabStop =
    activeRovingId && flatItems.some((item) => item.id === activeRovingId)
      ? activeRovingId
      : selected

  useEffect(() => {
    // Not scrollIntoView: that would also scroll the page behind the list.
    const list = listRef.current
    const row = itemRefs.current.get(selected)
    if (!list || !row) return
    const box = list.getBoundingClientRect()
    const rowBox = row.getBoundingClientRect()
    if (rowBox.top < box.top) list.scrollTop -= box.top - rowBox.top
    else if (rowBox.bottom > box.bottom) list.scrollTop += rowBox.bottom - box.bottom
  }, [selected])

  const select = (id: TabId): void => {
    setRoving(null)
    onSelect(id)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, id: TabId): void => {
    const count = flatItems.length
    if (count === 0) return
    const index = flatItems.findIndex((item) => item.id === id)
    if (index === -1) return

    let nextIndex: number | null = null
    if (event.key === 'ArrowDown') nextIndex = (index + 1) % count
    else if (event.key === 'ArrowUp') nextIndex = (index - 1 + count) % count
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = count - 1
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      select(id)
      return
    }

    if (nextIndex !== null) {
      event.preventDefault()
      const nextItem = flatItems[nextIndex]
      if (!nextItem) return
      setRoving({ forSelected: selected, id: nextItem.id })
      itemRefs.current.get(nextItem.id)?.focus()
    }
  }

  const options: SelectOption[] = groups.flatMap((group) =>
    group.items.map((item) =>
      group.heading === null
        ? { value: item.id, label: item.label }
        : { value: item.id, label: item.label, group: group.heading }
    )
  )

  return (
    <>
      <div className="@min-[58rem]:hidden">
        <Field label="Report">
          <Select
            options={options}
            value={selected}
            onChange={(event) => select(event.target.value as TabId)}
          />
        </Field>
      </div>
      <div
        ref={listRef}
        className="hidden @min-[58rem]:block sticky top-0 self-start max-h-[calc(100vh-15rem)] overflow-y-auto rounded-lg border border-divider bg-surface py-2"
        onBlur={(event) => {
          if (
            !(event.relatedTarget instanceof Node) ||
            !event.currentTarget.contains(event.relatedTarget)
          ) {
            setRoving(null)
          }
        }}
      >
        {groups.map((group, index) => {
          const headingId = group.heading !== null ? `${baseId}-group-${index}` : undefined
          const tablistLabel = headingId
            ? { 'aria-labelledby': headingId }
            : { 'aria-label': 'Reports' }
          return (
            <div key={group.heading ?? 'overview'} className={index > 0 ? 'mt-3' : undefined}>
              {group.heading !== null && (
                <h2 id={headingId} className="px-3 pb-1 text-sm font-semibold text-fg">
                  {group.heading}
                </h2>
              )}
              <div role="tablist" aria-orientation="vertical" {...tablistLabel}>
                {group.items.map((item) => {
                  const isSelected = item.id === selected
                  return (
                    <button
                      key={item.id}
                      ref={(node) => {
                        if (node) itemRefs.current.set(item.id, node)
                        else itemRefs.current.delete(item.id)
                      }}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      tabIndex={item.id === tabStop ? 0 : -1}
                      onClick={() => select(item.id)}
                      onKeyDown={(event) => handleKeyDown(event, item.id)}
                      className={cx(
                        'flex h-8 w-full items-center border-l-[3px] pr-3 text-left text-sm transition-colors duration-150',
                        group.heading === null ? 'pl-[9px]' : 'pl-5',
                        'focus-visible:outline-offset-[-3px]',
                        isSelected
                          ? 'border-l-accent bg-accent-soft font-medium text-accent-fg forced-colors:underline'
                          : 'border-l-transparent text-fg-muted hover:bg-surface-muted'
                      )}
                    >
                      <span className="truncate">{item.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}
