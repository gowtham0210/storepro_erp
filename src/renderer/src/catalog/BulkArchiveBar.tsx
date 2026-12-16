import { useQueryClient } from '@tanstack/react-query'
import { Archive, ArchiveRestore } from 'lucide-react'
import { useState } from 'react'
import { AppError } from '@shared/ipc/errors'
import { BULK_UPDATE_MAX_ITEMS } from '@shared/schemas/catalog'
import { Button, useConfirm, useToast } from '../components/ui'
import { invoke } from '../ipc/client'
import { cx } from '../lib/cx'
import { describeError } from '../lib/describeError'
import { refreshProducts } from './ProductDialog'

export interface SelectedProductItem {
  name: string
  active: boolean
  onHandMilli: number | null
  productId: number
  sharesStock?: boolean | undefined
}

export interface BulkArchiveError {
  message: string
  itemMessages: string[]
}

const MAX_ITEM_MESSAGES = 5

function extractBulkArchiveError(failure: unknown): BulkArchiveError {
  if (failure instanceof AppError && failure.code === 'VALIDATION_FAILED') {
    const itemMessages: string[] = []
    if (Array.isArray(failure.details)) {
      for (const raw of failure.details) {
        if (typeof raw !== 'object' || raw === null) continue
        const path = (raw as { path?: unknown }).path
        const message = (raw as { message?: unknown }).message
        if (
          typeof path === 'string' &&
          /^variantIds\.\d+$/.test(path) &&
          typeof message === 'string'
        ) {
          itemMessages.push(message)
          if (itemMessages.length >= MAX_ITEM_MESSAGES) break
        }
      }
    }
    return {
      message: failure.message || describeError(failure).message,
      itemMessages
    }
  }
  return {
    message: describeError(failure).message,
    itemMessages: []
  }
}

/** Sticky action bar for archiving or restoring many selected products at once. */
export function BulkArchiveBar({
  selected,
  onClear,
  onError
}: {
  selected: ReadonlyMap<number, SelectedProductItem>
  onClear: () => void
  onError: (error: BulkArchiveError | null) => void
}): React.JSX.Element | null {
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const [pending, setPending] = useState<'archive' | 'restore' | null>(null)

  if (selected.size === 0) return null

  const entries = [...selected.entries()]
  const activeEntries = entries.filter(([, item]) => item.active)
  const archivedEntries = entries.filter(([, item]) => !item.active)
  const tooMany = selected.size > BULK_UPDATE_MAX_ITEMS

  const runBulk = async (active: boolean): Promise<void> => {
    const targets = active ? archivedEntries : activeEntries
    if (targets.length === 0) return
    const n = targets.length

    if (!active) {
      const withStockCount = targets.filter(
        ([, item]) => !item.sharesStock && item.onHandMilli !== null && item.onHandMilli > 0
      ).length
      const stockNote =
        withStockCount > 0
          ? `${withStockCount} of them still ${withStockCount === 1 ? 'has' : 'have'} stock. `
          : ''
      const ok = await confirm({
        title: n === 1 ? 'Archive 1 item?' : `Archive ${n} items?`,
        description:
          `${stockNote}They can no longer be sold or bought. ` +
          'Their history stays, and you can restore them.',
        confirmLabel: 'Archive',
        tone: 'danger'
      })
      if (!ok) return
    } else {
      const ok = await confirm({
        title: n === 1 ? 'Restore 1 item?' : `Restore ${n} items?`,
        description:
          'Restoring a product brings back all its pack sizes that were not archived on their own.',
        confirmLabel: 'Restore'
      })
      if (!ok) return
    }

    setPending(active ? 'restore' : 'archive')
    onError(null)
    try {
      const variantIds = targets.map(([variantId]) => variantId)
      const { changedItems } = await invoke('products:bulk-set-active', { variantIds, active })
      toast.success(
        `${changedItems} ${changedItems === 1 ? 'item was' : 'items were'} ${
          active ? 'restored' : 'archived'
        }.`
      )
      onClear()
      await refreshProducts(queryClient)
    } catch (failure) {
      onError(extractBulkArchiveError(failure))
    } finally {
      setPending(null)
    }
  }

  return (
    <div
      className={cx(
        // The actions are on the left: messages appear at the bottom right and would cover them.
        'sticky -bottom-6 z-10 mt-4 flex flex-wrap items-center gap-4',
        'rounded-lg border border-divider bg-surface px-4 py-3 shadow-sm'
      )}
    >
      <p className="text-sm font-medium text-fg" role="status">
        {selected.size} selected
      </p>
      {tooMany ? (
        <p className="text-sm font-medium text-danger" role="status">
          Select at most {BULK_UPDATE_MAX_ITEMS} items.
        </p>
      ) : (
        <span className="flex gap-3">
          {activeEntries.length > 0 && (
            <Button
              variant="danger"
              icon={<Archive />}
              loading={pending === 'archive'}
              disabled={pending === 'restore'}
              onClick={() => void runBulk(false)}
            >
              Archive
            </Button>
          )}
          {archivedEntries.length > 0 && (
            <Button
              variant="secondary"
              icon={<ArchiveRestore />}
              loading={pending === 'restore'}
              disabled={pending === 'archive'}
              onClick={() => void runBulk(true)}
            >
              Restore
            </Button>
          )}
        </span>
      )}
      <Button size="sm" variant="ghost" disabled={pending !== null} onClick={onClear}>
        Clear selection
      </Button>
    </div>
  )
}
