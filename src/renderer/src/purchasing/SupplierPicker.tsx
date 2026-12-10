import { Plus } from 'lucide-react'
import { useState } from 'react'
import type { SupplierSummary } from '@shared/ipc/contract'
import { useCan } from '../auth/permissions'
import { Button, Select } from '../components/ui'
import { SupplierDialog } from './SupplierDialog'

/**
 * Choose a supplier, or add a new one without leaving the form. The new supplier is chosen at once.
 * "New supplier" shows only for people who can manage suppliers.
 */
export function SupplierPicker({
  value,
  onChange,
  suppliers,
  ...fieldProps
}: {
  value: string
  onChange: (supplierId: string) => void
  suppliers: readonly SupplierSummary[]
  /** Passed in by `Field`, so the label and error reach the dropdown. */
  id?: string
  'aria-invalid'?: boolean | undefined
  'aria-describedby'?: string | undefined
  'aria-required'?: boolean | undefined
}): React.JSX.Element {
  const canAdd = useCan()('supplier.manage')
  const [adding, setAdding] = useState(false)
  // A supplier added a moment ago may not be in the list yet; keep it chosen and visible.
  const [added, setAdded] = useState<SupplierSummary | null>(null)
  const options = suppliers.map((s) => ({ value: String(s.supplierId), label: s.name }))
  if (added && !options.some((o) => o.value === String(added.supplierId))) {
    options.push({ value: String(added.supplierId), label: added.name })
  }
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <Select
          {...fieldProps}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Choose a supplier…"
          options={options}
        />
      </div>
      {canAdd && (
        <Button icon={<Plus />} onClick={() => setAdding(true)}>
          New supplier
        </Button>
      )}
      {adding && (
        <SupplierDialog
          onClose={() => setAdding(false)}
          onSaved={(saved) => {
            setAdded(saved)
            onChange(String(saved.supplierId))
          }}
        />
      )}
    </div>
  )
}
