import { Select } from '../components/ui'
import { useIpcQuery } from '../ipc/hooks'

/**
 * M13-07: which number series the invoice number comes from. Shown only when the shop has added
 * another series; otherwise every bill uses the standard one.
 */
export function SeriesPicker({
  value,
  onChange
}: {
  value: number | null
  onChange: (seriesId: number | null) => void
}): React.JSX.Element | null {
  const series = useIpcQuery('sales:list-series')
  const choices = (series.data ?? []).filter((s) => s.active)
  if (choices.length < 2) return null
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="font-medium text-fg">Number series</span>
      <Select
        aria-label="Number series"
        value={value === null ? '' : String(value)}
        onChange={(event) =>
          onChange(event.target.value === '' ? null : Number(event.target.value))
        }
        options={choices.map((s) => ({
          value: s.seriesId === null ? '' : String(s.seriesId),
          label: `${s.prefix} (next ${s.nextNumberText})`
        }))}
      />
    </label>
  )
}
