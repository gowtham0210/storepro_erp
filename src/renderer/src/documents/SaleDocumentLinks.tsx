import { useQuery } from '@tanstack/react-query'
import type { SalesDocumentKind } from '@shared/ipc/contract'
import { invoke } from '../ipc/client'
import { DOCUMENT_WORDS } from './documentWords'

/** Phase C, M31-07: "Made from SO000001, DC000002" on an invoice that came from documents. */
export function SaleDocumentLinks({ saleId }: { saleId: number }): React.JSX.Element | null {
  const links = useQuery({
    queryKey: ['documents:of-sale', saleId],
    queryFn: () => invoke('documents:of-sale', { saleId })
  })
  const list = Array.isArray(links.data) ? links.data : []
  if (list.length === 0) return null
  const label = (kind: SalesDocumentKind): string => DOCUMENT_WORDS[kind].singular.toLowerCase()
  return (
    <p className="text-sm text-fg-muted">
      Made from{' '}
      {list.map((link, index) => (
        <span key={link.salesDocumentId}>
          {index > 0 && ', '}
          {label(link.kind)} <span className="font-mono">{link.documentNumber}</span>
        </span>
      ))}
    </p>
  )
}
