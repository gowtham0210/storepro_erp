import type {
  GoodsReceiptStatus,
  PurchaseOrderStatus,
  SupplierBillPaymentStatus
} from '@shared/ipc/contract'
import type { Tone } from '../components/ui'

export const ORDER_STATUS: Record<PurchaseOrderStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  confirmed: { label: 'Confirmed', tone: 'info' },
  closed: { label: 'Closed', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'danger' }
}

/** M15-11: whether payments have settled a posted receipt (its bill). */
export const BILL_PAYMENT_STATUS: Record<SupplierBillPaymentStatus, { label: string; tone: Tone }> =
  {
    unpaid: { label: 'Unpaid', tone: 'warning' },
    part_paid: { label: 'Part-paid', tone: 'info' },
    paid: { label: 'Paid', tone: 'success' }
  }

export const RECEIPT_STATUS: Record<GoodsReceiptStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  posted: { label: 'In stock', tone: 'success' }
}
