import { AGEING_BUCKETS, type Ageing } from '@shared/ageing'
import { Money, type Column } from '../components/ui'

/** One column per ageing group, for any row that has an `ageing`. */
export function ageingColumns<T extends { ageing: Ageing }>(): Column<T>[] {
  return AGEING_BUCKETS.map((bucket) => ({
    id: bucket.key,
    header: bucket.label,
    align: 'right' as const,
    cell: (row: T) =>
      row.ageing[bucket.key] === 0 ? (
        <span className="text-fg-muted">–</span>
      ) : (
        <Money
          minor={row.ageing[bucket.key]}
          className={bucket.key === 'over90' ? 'text-danger' : ''}
        />
      )
  }))
}
