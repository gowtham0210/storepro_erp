import type { SalesDocumentKind } from '@shared/ipc/contract'

/** The words each kind of sales document goes by on the screens. */
export interface DocumentWords {
  /** "Quotation" */
  singular: string
  plural: string
  /** The menu and page title. */
  title: string
  description: string
  newLabel: string
  /** The date field, or null when the kind has none. */
  dueLabel: string | null
  dueHint: string
  /** Whether a customer must be chosen. */
  needsCustomer: boolean
  /** What the dialog says about stock and money. */
  effect: string
  permission: 'quote.manage' | 'order.manage' | 'challan.manage'
}

export const DOCUMENT_WORDS: Record<SalesDocumentKind, DocumentWords> = {
  estimate: {
    singular: 'Quotation',
    plural: 'quotations',
    title: 'Quotations',
    description:
      'Price goods for a customer before they buy. A quotation does not move stock or money.',
    newLabel: 'New quotation',
    dueLabel: 'Valid until',
    dueHint: 'Leave empty if it has no end date',
    needsCustomer: false,
    effect:
      'A quotation prices the goods like a bill. It does not take anything out of stock and no money changes hands.',
    permission: 'quote.manage'
  },
  sale_order: {
    singular: 'Sale order',
    plural: 'sale orders',
    title: 'Sale orders',
    description:
      'Goods a customer has ordered. An open order reserves stock but does not take it out.',
    newLabel: 'New sale order',
    dueLabel: 'Due on',
    dueHint: 'When the goods are to be delivered',
    needsCustomer: true,
    effect:
      'A sale order promises the goods to the customer. Stock goes out when you make the invoice.',
    permission: 'order.manage'
  },
  delivery_challan: {
    singular: 'Delivery challan',
    plural: 'delivery challans',
    title: 'Delivery challans',
    description:
      'Goods sent to a customer before the invoice. The goods leave your stock when the challan is made.',
    newLabel: 'New delivery challan',
    dueLabel: null,
    dueHint: '',
    needsCustomer: true,
    effect:
      'The goods leave your stock now. The invoice you make from this challan does not take them out again.',
    permission: 'challan.manage'
  }
}
