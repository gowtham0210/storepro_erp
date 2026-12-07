import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { CustomerSummary } from '@shared/ipc/contract'
import { Alert, Button, Dialog, Field, Select, Spinner, useToast } from '../components/ui'
import { refreshCustomers } from '../customers/CustomerDialog'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'

/**
 * M10-11: give a customer a price list, or take theirs away. Their next bill is priced from it;
 * bills already made keep the prices they were made at. Needs `price.manage`.
 */
export function CustomerPriceListDialog({
  customer,
  onClose
}: {
  customer: CustomerSummary
  onClose: () => void
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const lists = useIpcQuery('price-lists:list')
  const [choice, setChoice] = useState(
    customer.priceListId === null ? '' : String(customer.priceListId)
  )
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const save = async (): Promise<void> => {
    setError(null)
    setSaving(true)
    try {
      await invoke('price-lists:assign', {
        customerId: customer.customerId,
        priceListId: choice === '' ? null : Number(choice)
      })
      await refreshCustomers(queryClient)
      await queryClient.invalidateQueries({ queryKey: ['price-lists:list'] })
      toast.success('Price list saved.')
      onClose()
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setSaving(false)
    }
  }

  const options = (lists.data ?? [])
    .filter(
      (list) => !list.isStandard && (!list.archived || list.priceListId === customer.priceListId)
    )
    .map((list) => ({
      value: String(list.priceListId),
      label: list.archived ? `${list.name} (archived)` : list.name
    }))

  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title={`Price list for ${customer.name}`}
      description="Their bills are priced from this list first, then from the Standard list, then the catalogue price. Bills already made keep their prices."
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={saving} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      {lists.error ? (
        <Alert tone="danger">{describeError(lists.error).message}</Alert>
      ) : !lists.data ? (
        <Spinner label="Loading price lists" />
      ) : (
        <div className="space-y-3">
          {error && <Alert tone="danger">{error}</Alert>}
          <Field label="Price list">
            <Select
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
              placeholder="None: Standard prices only"
              options={options}
            />
          </Field>
        </div>
      )}
    </Dialog>
  )
}
