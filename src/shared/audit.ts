/**
 * The audit action catalogue (M07, FR-013).
 *
 * Every action written to the audit log is named here once, with the label
 * the audit log viewer shows. The main process can only record actions from
 * this list, so a new kind of entry is always registered (and labelled)
 * first. Modules add their actions as they are built; docs/audit-log.md lists
 * which module records what.
 *
 * This file must stay free of runtime dependencies: the renderer imports it.
 */
export const AUDIT_CATEGORIES = [
  {
    id: 'access',
    label: 'Sign-in and access',
    actions: [
      { code: 'user.sign_in', label: 'Signed in' },
      { code: 'user.sign_in_failed', label: 'Sign-in failed' },
      { code: 'user.sign_out', label: 'Signed out' },
      { code: 'user.password_changed', label: 'Changed their password' },
      { code: 'user.password_recovered', label: 'Reset their password with a recovery key' },
      { code: 'user.recovery_failed', label: 'Password recovery failed' },
      { code: 'user.recovery_key_created', label: 'Made a recovery key' },
      { code: 'access.denied', label: 'Refused: not allowed' },
      { code: 'override.approved', label: 'Approved a restricted action' },
      { code: 'override.denied', label: 'Approval refused' }
    ]
  },
  {
    id: 'users',
    label: 'User accounts',
    actions: [
      { code: 'user.created', label: 'Added a user' },
      { code: 'user.updated', label: 'Changed a user' },
      { code: 'user.password_reset', label: 'Reset a password' },
      { code: 'user.deactivated', label: 'Deactivated a user' },
      { code: 'user.reactivated', label: 'Reactivated a user' }
    ]
  },
  {
    id: 'settings',
    label: 'Store settings',
    actions: [
      { code: 'store.set_up', label: 'Set up the store' },
      { code: 'store.updated', label: 'Changed store settings' },
      { code: 'module.enabled', label: 'Switched a module on' },
      { code: 'module.disabled', label: 'Switched a module off' },
      { code: 'pricing.updated', label: 'Changed rounding or discount limit' },
      { code: 'tax_class.created', label: 'Added a tax rate' },
      { code: 'tax_class.updated', label: 'Changed a tax rate' },
      { code: 'tax_class.archived', label: 'Archived a tax rate' },
      { code: 'tax_class.restored', label: 'Restored a tax rate' },
      { code: 'payment_method.created', label: 'Added a payment method' },
      { code: 'payment_method.updated', label: 'Changed a payment method' },
      { code: 'payment_method.archived', label: 'Archived a payment method' },
      { code: 'payment_method.restored', label: 'Restored a payment method' },
      { code: 'printer.updated', label: 'Changed printer settings' },
      { code: 'invoice_series.changed', label: 'Changed the invoice number series' },
      { code: 'printer.a4_extras_changed', label: 'Changed the terms or signature on A4 pages' },
      { code: 'weigh_barcode.updated', label: 'Changed scale barcode settings' },
      { code: 'backup.settings_updated', label: 'Changed backup settings' },
      { code: 'credit.settings_updated', label: 'Changed credit settings' },
      { code: 'returns.policy_updated', label: 'Changed the return policy' },
      { code: 'backup.created', label: 'Backed up store data' },
      { code: 'backup.restored', label: 'Restored store data from a backup' },
      { code: 'data.products_imported', label: 'Imported products from CSV' },
      { code: 'data.customers_imported', label: 'Imported customers from CSV' }
    ]
  },
  {
    id: 'sales',
    label: 'Sales and billing',
    actions: [
      { code: 'sale.created', label: 'Completed a sale' },
      { code: 'sale.voided', label: 'Voided a sale' },
      { code: 'return.created', label: 'Took a return and refunded' },
      { code: 'return.created_no_invoice', label: 'Took a return without an invoice' },
      { code: 'price_list.created', label: 'Added a price list' },
      { code: 'price_list.renamed', label: 'Renamed a price list' },
      { code: 'price_list.archived', label: 'Archived a price list' },
      { code: 'price_list.restored', label: 'Restored a price list' },
      { code: 'price_list.item_added', label: 'Added a price to a list' },
      { code: 'price_list.item_updated', label: 'Changed a price in a list' },
      { code: 'price_list.item_removed', label: 'Removed a price from a list' },
      { code: 'price_list.quantity_prices_set', label: 'Changed the quantity prices of a product' },
      { code: 'price_list.price_scheduled', label: 'Scheduled a price change' },
      { code: 'offer.created', label: 'Added an offer' },
      { code: 'offer.updated', label: 'Changed an offer' },
      { code: 'offer.archived', label: 'Archived an offer' },
      { code: 'offer.restored', label: 'Restored an offer' },
      { code: 'price_list.bulk_set', label: 'Set many prices from the catalogue price' },
      { code: 'price_list.imported', label: 'Imported prices into a list' },
      { code: 'return_reason.created', label: 'Added a return reason' },
      { code: 'return_reason.updated', label: 'Renamed a return reason' },
      { code: 'return_reason.archived', label: 'Archived a return reason' },
      { code: 'return_reason.restored', label: 'Restored a return reason' },
      { code: 'exchange.created', label: 'Exchanged goods (return and new bill)' },
      { code: 'return.printed', label: 'Printed a return receipt' },
      { code: 'return.reprinted', label: 'Reprinted a return receipt' },
      { code: 'sale.reprinted', label: 'Reprinted an invoice' },
      { code: 'share.opened', label: 'Opened WhatsApp or email to send a document' },
      { code: 'share.templates_changed', label: 'Changed the messages sent with documents' }
    ]
  },
  {
    id: 'catalogue',
    label: 'Products and prices',
    actions: [
      { code: 'product.created', label: 'Added a product' },
      { code: 'product.updated', label: 'Changed a product' },
      { code: 'product.price_changed', label: 'Changed a price' },
      { code: 'product.archived', label: 'Archived a product' },
      { code: 'product.restored', label: 'Restored a product' },
      { code: 'variant.created', label: 'Added a pack size' },
      { code: 'variant.archived', label: 'Archived a pack size' },
      { code: 'variant.restored', label: 'Restored a pack size' },
      { code: 'pack.linked', label: 'Linked a pack size to a smaller one' },
      { code: 'pack.rate_changed', label: 'Changed a pack link rate' },
      { code: 'pack.unlinked', label: 'Removed a pack link' },
      { code: 'category.created', label: 'Added a category' },
      { code: 'category.updated', label: 'Renamed a category' },
      { code: 'category.archived', label: 'Archived a category' },
      { code: 'category.restored', label: 'Restored a category' },
      { code: 'product_field.created', label: 'Added a product field' },
      { code: 'product_field.updated', label: 'Renamed a product field' },
      { code: 'product_field.archived', label: 'Switched off a product field' },
      { code: 'product_field.restored', label: 'Switched on a product field' },
      { code: 'unit.created', label: 'Added a unit' },
      { code: 'unit.updated', label: 'Renamed a unit' }
    ]
  },
  {
    id: 'documents',
    label: 'Quotations, orders and challans',
    actions: [
      { code: 'estimate.created', label: 'Made a quotation' },
      { code: 'estimate.updated', label: 'Changed a quotation' },
      { code: 'estimate.cancelled', label: 'Cancelled a quotation' },
      { code: 'sale_order.created', label: 'Made a sale order' },
      { code: 'sale_order.updated', label: 'Changed a sale order' },
      { code: 'sale_order.cancelled', label: 'Cancelled a sale order' },
      { code: 'delivery_challan.created', label: 'Made a delivery challan' },
      { code: 'delivery_challan.updated', label: 'Changed a delivery challan' },
      { code: 'delivery_challan.cancelled', label: 'Cancelled a delivery challan' },
      { code: 'sale_order.advance_recorded', label: 'Took an advance for a sale order' },
      { code: 'estimate.invoiced', label: 'Put a quotation on an invoice' },
      { code: 'sale_order.invoiced', label: 'Put a sale order on an invoice' },
      { code: 'delivery_challan.invoiced', label: 'Put a delivery challan on an invoice' },
      { code: 'estimate.reopened', label: 'Reopened a quotation (its invoice was voided)' },
      { code: 'sale_order.reopened', label: 'Reopened a sale order (its invoice was voided)' },
      {
        code: 'delivery_challan.reopened',
        label: 'Reopened a delivery challan (its invoice was voided)'
      }
    ]
  },
  {
    id: 'stock',
    label: 'Stock',
    actions: [
      { code: 'stock.adjusted', label: 'Adjusted stock' },
      { code: 'stock.counted', label: 'Counted stock' }
    ]
  },
  {
    id: 'electronics',
    label: 'Serial numbers',
    actions: [
      { code: 'serial.corrected', label: 'Corrected a serial number' },
      { code: 'serial.placeholder_created', label: 'Brought in devices with no serial number' },
      { code: 'serial.override_used', label: 'Used the no-serial-number override' },
      { code: 'serial.written_off', label: 'Wrote off a faulty device' },
      { code: 'serial.imei_warning_confirmed', label: 'Kept an IMEI that fails the check digit' },
      { code: 'warranty.claim_opened', label: 'Opened a warranty claim' },
      { code: 'warranty.claim_sent', label: 'Sent a warranty claim to the service centre' },
      { code: 'warranty.claim_repaired', label: 'Recorded a warranty claim as repaired' },
      { code: 'warranty.claim_replaced', label: 'Recorded a new device for a warranty claim' },
      { code: 'warranty.claim_rejected', label: 'Rejected a warranty claim' },
      { code: 'warranty.claim_handed_back', label: 'Handed a warranty claim device back' },
      { code: 'warranty.claim_cancelled', label: 'Cancelled a warranty claim' },
      { code: 'warranty.claim_slip_printed', label: 'Printed a warranty claim slip' }
    ]
  },
  {
    id: 'customers',
    label: 'Customers',
    actions: [
      { code: 'customer.created', label: 'Added a customer' },
      { code: 'customer.updated', label: 'Changed a customer' },
      { code: 'customer.archived', label: 'Archived a customer' },
      { code: 'customer.restored', label: 'Restored a customer' },
      { code: 'customer.credit_limit_changed', label: 'Changed a customer’s credit' },
      { code: 'customer.price_list_changed', label: 'Changed a customer’s price list' },
      { code: 'customer.opening_balance_set', label: 'Entered a customer opening balance' },
      { code: 'customer.opening_balance_reversed', label: 'Removed a customer opening balance' },
      { code: 'credit.repayment_recorded', label: 'Took a repayment from a customer' },
      { code: 'credit.repayment_allocated', label: 'Set a customer repayment against invoices' },
      { code: 'credit.repayment_reversed', label: 'Reversed a customer repayment' },
      { code: 'credit.repayment_receipt_printed', label: 'Printed a repayment receipt' }
    ]
  },
  {
    id: 'purchasing',
    label: 'Suppliers and purchases',
    actions: [
      { code: 'supplier.created', label: 'Added a supplier' },
      { code: 'supplier.updated', label: 'Changed a supplier' },
      { code: 'supplier.archived', label: 'Archived a supplier' },
      { code: 'supplier.restored', label: 'Restored a supplier' },
      { code: 'supplier.opening_balance_set', label: 'Entered a supplier opening balance' },
      { code: 'supplier.opening_balance_reversed', label: 'Removed a supplier opening balance' },
      { code: 'supplier.payment_recorded', label: 'Paid a supplier' },
      { code: 'supplier.payment_allocated', label: 'Set a supplier payment against bills' },
      { code: 'supplier.payment_reversed', label: 'Reversed a supplier payment' },
      { code: 'supplier.voucher_printed', label: 'Printed a supplier payment voucher' },
      { code: 'supplier.return_recorded', label: 'Sent goods back to a supplier' },
      { code: 'supplier.credit_note_recorded', label: 'Recorded a supplier credit note' },
      { code: 'supplier.credit_note_allocated', label: 'Set a supplier credit note against bills' },
      {
        code: 'supplier.credit_note_reversed',
        label: 'Reversed a supplier return or credit note'
      },
      { code: 'purchase_order.created', label: 'Started a purchase order' },
      { code: 'purchase_order.updated', label: 'Changed a draft purchase order' },
      { code: 'purchase_order.confirmed', label: 'Confirmed a purchase order' },
      { code: 'purchase_order.closed', label: 'Closed a purchase order' },
      { code: 'purchase_order.cancelled', label: 'Cancelled a purchase order' },
      { code: 'purchase_order.deleted', label: 'Deleted a draft purchase order' },
      { code: 'goods_receipt.created', label: 'Started a goods receipt' },
      { code: 'goods_receipt.updated', label: 'Changed a draft goods receipt' },
      { code: 'goods_receipt.posted', label: 'Received goods into stock' },
      { code: 'goods_receipt.deleted', label: 'Deleted a draft goods receipt' }
    ]
  },
  {
    id: 'reports',
    label: 'Reports',
    actions: [{ code: 'report.exported', label: 'Exported a report to a file' }]
  },
  {
    id: 'expenses',
    label: 'Expenses',
    actions: [
      { code: 'expense.recorded', label: 'Recorded an expense' },
      { code: 'expense.updated', label: 'Changed an expense' },
      { code: 'expense.voided', label: 'Voided an expense' },
      { code: 'expense.restored', label: 'Restored an expense' },
      { code: 'expense_category.created', label: 'Added an expense category' },
      { code: 'expense_category.updated', label: 'Renamed an expense category' },
      { code: 'expense_category.archived', label: 'Archived an expense category' },
      { code: 'expense_category.restored', label: 'Restored an expense category' }
    ]
  },
  {
    id: 'system',
    label: 'StorePro',
    actions: [
      { code: 'system.database_upgraded', label: 'Store data upgraded' },
      { code: 'system.unclean_shutdown', label: 'Recovered from an unexpected shutdown' },
      { code: 'system.integrity_problems', label: 'Data check found problems' }
    ]
  }
] as const

export type AuditAction = (typeof AUDIT_CATEGORIES)[number]['actions'][number]['code']

export const AUDIT_ACTIONS: readonly AuditAction[] = AUDIT_CATEGORIES.flatMap((category) =>
  category.actions.map((action) => action.code)
)

const LABELS = new Map<string, string>(
  AUDIT_CATEGORIES.flatMap((category) =>
    category.actions.map((action) => [action.code, action.label] as const)
  )
)

export function isAuditAction(value: string): value is AuditAction {
  return LABELS.has(value)
}

/** The viewer's name for an action; codes from a newer version show as they are. */
export function auditActionLabel(action: string): string {
  return LABELS.get(action) ?? action
}

/**
 * A changed field in `details.changes`: what it was and what it became, as
 * people read them (role names, not role codes). Shared by every "changed"
 * action so the viewer can describe them all the same way.
 */
export type AuditChanges = Record<string, { from: unknown; to: unknown }>
