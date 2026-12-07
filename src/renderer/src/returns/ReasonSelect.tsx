import { useQuery } from '@tanstack/react-query'
import { Field, Select } from '../components/ui'
import { invoke } from '../ipc/client'

/** The store's active return reasons (M16-14). */
export function useReturnReasons() {
  return useQuery({
    queryKey: ['returns:list-reasons'],
    queryFn: () => invoke('returns:list-reasons')
  })
}

/**
 * Why a returned line came back, chosen from the store's list. Left empty until
 * the person chooses; a line being returned needs one.
 */
export function ReasonSelect({
  value,
  onChange,
  itemName,
  error
}: {
  value: string
  onChange: (code: string) => void
  itemName: string
  error?: string | undefined
}): React.JSX.Element {
  const reasons = useReturnReasons()
  return (
    <Field label="Why is it coming back?" error={error}>
      <Select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Choose why"
        options={(reasons.data ?? [])
          .filter((r) => r.active)
          .map((r) => ({ value: r.returnReasonCode, label: r.name }))}
        aria-label={`Why ${itemName} is coming back`}
      />
    </Field>
  )
}

/** Message shown when a line being returned has no reason chosen. */
export const REASON_REQUIRED = 'Choose why it is coming back'
