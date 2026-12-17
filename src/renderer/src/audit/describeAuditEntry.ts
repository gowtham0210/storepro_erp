import type { AuditLogEntry } from '@shared/ipc/contract'
import { isPermissionCode, permissionDescription } from '@shared/permissions'
import { BACKUP_FIELD_LABELS } from '@shared/schemas/backup'
import { PRODUCT_FIELD_LABELS } from '@shared/schemas/catalog'
import { PRICING_FIELD_LABELS } from '@shared/schemas/pricing'
import { PRINTER_FIELD_LABELS } from '@shared/schemas/printing'
import { STORE_FIELD_LABELS } from '@shared/schemas/store'

/** How changed fields are named in sentences. Unknown fields use their key. */
const USER_FIELDS: Record<string, string> = { name: 'name', role: 'role' }

const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' })

function text(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'nothing'
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/** M10-15: a price saved although it was under the cost or the minimum margin. */
function lowPriceNote(d: Record<string, unknown>): string {
  return d['lowPriceAccepted'] ? ' · saved although it is under the cost or minimum margin' : ''
}

function permission(value: unknown): string {
  return typeof value === 'string' && isPermissionCode(value)
    ? permissionDescription(value)
    : text(value)
}

function lowerFirst(value: string): string {
  return value.charAt(0).toLowerCase() + value.slice(1)
}

function changes(value: unknown, names: Record<string, string> = USER_FIELDS): string {
  if (typeof value !== 'object' || value === null) return ''
  return Object.entries(value as Record<string, { from?: unknown; to?: unknown }>)
    .map(
      ([field, change]) =>
        `${names[field] ?? field} from ${text(change.from)} to ${text(change.to)}`
    )
    .join('; ')
}

const CREDIT_SETTINGS_FIELDS: Record<string, string> = {
  defaultLimit: 'default limit',
  overdueDays: 'overdue after'
}

const RETURN_POLICY_FIELDS: Record<string, string> = {
  returnWindow: 'return window',
  managerCanOverride: 'a manager can approve late returns',
  noInvoiceLimit: 'limit for returns without an invoice'
}

/** M17-05: "credit up to ₹5,000.00", "credit up to the store default", "no credit". */
function describeCredit(value: unknown): string {
  if (typeof value !== 'object' || value === null) return 'unknown'
  const credit = value as { allowCredit?: boolean; limit?: string }
  if (!credit.allowCredit) return 'no credit'
  return credit.limit === 'store default'
    ? 'credit up to the store default'
    : `credit up to ${text(credit.limit)}`
}

/** "3 items": the recorded count (entries list only the first lines of a big document), else the lines listed. */
function itemCount(details: Record<string, unknown>): string {
  const count =
    typeof details['itemCount'] === 'number'
      ? details['itemCount']
      : Array.isArray(details['items'])
        ? details['items'].length
        : 0
  return `${count} ${count === 1 ? 'item' : 'items'}`
}

const SUPPLIER_FIELDS: Record<string, string> = {
  name: 'name',
  contactPerson: 'contact person',
  phone: 'phone',
  email: 'email',
  address: 'address',
  taxRegistrationNumber: 'tax number',
  paymentTermsDays: 'payment terms (days)'
}

const CUSTOMER_FIELDS: Record<string, string> = {
  name: 'name',
  phone: 'phone',
  email: 'email',
  address: 'address',
  taxRegistrationNumber: 'tax number'
}

const DOCUMENT_FIELDS: Record<string, string> = {
  supplier: 'supplier',
  notes: 'note',
  total: 'total',
  order: 'order',
  supplierBill: 'supplier bill',
  supplierBillDate: 'supplier bill date'
}

const EXPENSE_FIELDS: Record<string, string> = {
  category: 'category',
  date: 'date',
  amount: 'amount',
  paymentMethod: 'paid by',
  description: 'note'
}

/** "GRN000004 · Anand Wholesale · against PO000002 · bill AW-1042 · 3 items · ₹1,920.00" */
function documentSummary(d: Record<string, unknown>, number: string): string {
  return [
    text(d[number]),
    text(d['supplier']),
    d['order'] ? `against ${text(d['order'])}` : '',
    d['supplierBill'] ? `bill ${text(d['supplierBill'])}` : '',
    d['items'] ? itemCount(d) : '',
    d['total'] ? text(d['total']) : ''
  ]
    .filter(Boolean)
    .join(' · ')
}

function costUpdates(value: unknown): string {
  if (!Array.isArray(value) || value.length === 0) return ''
  const described = (value as { item?: unknown; from?: unknown; to?: unknown }[])
    .map((u) => `${text(u.item)} ${text(u.from)} → ${text(u.to)}`)
    .join(', ')
  return ` — cost prices updated: ${described}`
}

function expenseSummary(d: Record<string, unknown>): string {
  return [
    text(d['category']),
    text(d['amount']),
    text(d['date']),
    d['paymentMethod'] ? `paid by ${text(d['paymentMethod'])}` : '',
    d['description'] ? `“${text(d['description'])}”` : ''
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Any other details, as "key: value" pairs, so nothing recorded is hidden. */
function generic(details: Record<string, unknown>): string {
  return Object.entries(details)
    .map(([key, value]) => `${key}: ${text(value)}`)
    .join(', ')
}

/**
 * A short sentence with the facts behind an audit entry, for the viewer's
 * Details column. The action's label (who did what) is shown separately.
 * Returns '' when the label says it all.
 */
export function describeAuditEntry(entry: AuditLogEntry): string {
  const d = entry.details ?? {}
  const subject =
    entry.entity?.label ?? (entry.entity ? `${entry.entity.type} #${entry.entity.id}` : '')
  switch (entry.action) {
    case 'user.sign_in':
    case 'user.sign_out':
    case 'user.password_changed':
    case 'user.recovery_key_created':
      return ''
    case 'user.password_recovered':
      return d['method'] === 'help_code' ? 'Using a one-time help code' : ''
    case 'user.sign_in_failed':
    case 'user.recovery_failed':
      return `Username entered: “${text(d['username'])}”`
    case 'access.denied':
      return `Tried to ${lowerFirst(permission(d['permission']))}`
    case 'override.approved':
      return `“${permission(d['permission'])}” for ${subject}`
    case 'override.denied': {
      const why =
        d['reason'] === 'not_permitted'
          ? "the approver isn't allowed to do it"
          : `wrong password for “${text(d['username'])}”`
      return `“${permission(d['permission'])}” for ${subject}: ${why}`
    }
    case 'user.created':
      return `${subject} (${text(d['username'])}) as ${text(d['role'])}${d['initialSetup'] === true ? ', during first-run setup' : ''}`
    case 'user.updated':
      return `${subject}: ${changes(d['changes'])}`
    case 'user.password_reset':
    case 'user.deactivated':
    case 'user.reactivated':
      return subject
    case 'module.enabled':
    case 'module.disabled':
      return text(d['module'])
    case 'store.set_up':
      return text(d['name'])
    case 'store.updated': {
      const described = changes(d['changes'], STORE_FIELD_LABELS)
      return described.charAt(0).toUpperCase() + described.slice(1)
    }
    case 'pricing.updated': {
      const described = changes(d['changes'], PRICING_FIELD_LABELS)
      return described.charAt(0).toUpperCase() + described.slice(1)
    }
    case 'printer.updated':
    case 'weigh_barcode.updated': {
      const described = changes(d['changes'], PRINTER_FIELD_LABELS)
      return described.charAt(0).toUpperCase() + described.slice(1)
    }
    case 'tax_class.created': {
      const cess = d['cess'] && d['cess'] !== '0%' ? ` + ${text(d['cess'])} cess` : ''
      return `${text(d['name'] ?? subject)}: ${text(d['rate'])}${cess}`
    }
    case 'tax_class.updated':
      return `${text(d['name'] ?? subject)}: ${changes(d['changes'], PRICING_FIELD_LABELS)}`
    case 'tax_class.archived':
    case 'tax_class.restored':
      return text(d['name'] ?? subject)
    case 'payment_method.created':
      return `${text(d['name'] ?? subject)} (${text(d['code'])} · ${text(d['kind'])})`
    case 'payment_method.updated':
      return `${text(d['name'] ?? subject)}: ${changes(d['changes'], { name: 'name', kind: 'type', sortOrder: 'order' })}`
    case 'payment_method.archived':
    case 'payment_method.restored':
      return text(d['name'] ?? subject)
    case 'sale.created': {
      const count = Number(d['items'] ?? 0)
      const itemsLabel = `${count} ${count === 1 ? 'item' : 'items'}`
      const discount = d['discount'] ? ` (${text(d['discount'])} discount)` : ''
      // M17-07: the part put on the customer's account.
      const onAccount = d['onAccount']
        ? ` · ${text(d['onAccount'])} on ${text(d['customer'])}’s account`
        : ''
      return `${text(d['invoiceNumber'] ?? subject)} · ${itemsLabel} · ${text(d['total'])}${discount}${onAccount}`
    }
    case 'sale.voided': {
      const total = d['total'] ? ` (${text(d['total'])})` : ''
      // M17-12: a credit sale's void takes it off the customer's account.
      const offAccount = d['offAccount']
        ? ` · ${text(d['offAccount'])} off ${text(d['customer'])}’s account`
        : ''
      return `${text(d['invoiceNumber'] ?? subject)}${total} — ${text(d['reason'])}${offAccount}`
    }
    case 'sale.reprinted':
      return `${text(d['invoiceNumber'] ?? subject)}${d['format'] === 'a4' ? ` (A4 invoice${d['output'] === 'pdf' ? ', PDF' : ''})` : ''}`
    case 'product.created': {
      const items = Array.isArray(d['items']) ? (d['items'] as unknown[]).map(text) : []
      return [text(d['name']), items.join(', ')].filter(Boolean).join(': ')
    }
    case 'product.updated':
    case 'product.price_changed':
      return `${text(d['item'] ?? d['name'] ?? subject)}: ${changes(d['changes'], PRODUCT_FIELD_LABELS)}${d['bulk'] === true ? ' (bulk change)' : ''}`
    case 'product.archived':
    case 'product.restored':
      return `${text(d['name'] ?? subject)}${d['bulk'] === true ? ' (bulk change)' : ''}`
    case 'category.created':
    case 'category.archived':
    case 'category.restored':
    case 'product_field.created':
    case 'product_field.archived':
    case 'product_field.restored':
      return text(d['name'] ?? subject)
    case 'category.updated':
    case 'product_field.updated':
      return changes(d['changes'], { name: 'name' })
    case 'variant.created':
      return text(d['item'])
    case 'variant.archived':
    case 'variant.restored':
      return `${text(d['item'])}${d['bulk'] === true ? ' (bulk change)' : ''}`
    case 'unit.created':
      return `${text(d['name'])} (${text(d['code'])})${d['fractions'] === 'yes' ? ', sold in fractions' : ''}`
    case 'unit.updated':
      return `${text(d['code'])}: ${changes(d['changes'], { name: 'name' })}`
    case 'stock.adjusted': {
      const items = Array.isArray(d['items'])
        ? (d['items'] as { item?: unknown; change?: unknown }[])
            .map((line) => `${text(line.item)} (${text(line.change)})`)
            .join(', ')
        : ''
      const more = typeof d['moreItems'] === 'number' ? ` and ${d['moreItems']} more` : ''
      const note = d['notes'] ? ` — ${text(d['notes'])}` : ''
      return `${text(d['adjustmentNumber'] ?? subject)} · ${text(d['reason'])}: ${items}${more}${note}`
    }
    case 'stock.counted': {
      const items = Array.isArray(d['items'])
        ? (
            d['items'] as {
              item?: unknown
              recorded?: unknown
              counted?: unknown
              change?: unknown
            }[]
          )
            .map((line) => `${text(line.item)} ${text(line.recorded)} → ${text(line.counted)}`)
            .join(', ')
        : ''
      const more = typeof d['moreItems'] === 'number' ? ` and ${d['moreItems']} more` : ''
      const note = d['notes'] ? ` — ${text(d['notes'])}` : ''
      return `${text(d['adjustmentNumber'] ?? subject)}: ${items}${more}${note}`
    }
    case 'customer.created':
      return [text(d['name'] ?? subject), d['phone'] ? text(d['phone']) : '']
        .filter(Boolean)
        .join(' · ')
    case 'customer.archived':
    case 'customer.restored':
      return text(d['name'] ?? subject)
    case 'customer.updated':
      return `${text(d['name'] ?? subject)}: ${changes(d['changes'], CUSTOMER_FIELDS)}`
    case 'customer.credit_limit_changed':
      return `${text(d['name'] ?? subject)}: ${describeCredit(d['before'])} → ${describeCredit(d['after'])}`
    case 'credit.settings_updated':
      return changes(d['changes'], CREDIT_SETTINGS_FIELDS)
    case 'returns.policy_updated':
      return changes(d['changes'], RETURN_POLICY_FIELDS)
    case 'return.created': {
      const refunds = Array.isArray(d['refunds'])
        ? (d['refunds'] as { method?: unknown; amount?: unknown }[])
            .map((r) => `${text(r.method)} ${text(r.amount)}`)
            .join(', ')
        : ''
      const late = d['lateReturn'] as { daysSinceSale?: unknown; acceptedBy?: unknown } | undefined
      return `${text(d['returnNumber'])} · invoice ${text(d['invoiceNumber'])} · ${itemCount(d)} · refunded ${refunds || text(d['refundDue'])}${late ? ` · late (${text(late.daysSinceSale)} days), accepted by ${text(late.acceptedBy)}` : ''}${d['reason'] ? ` — ${text(d['reason'])}` : ''}`
    }
    case 'return.created_no_invoice': {
      const refunds = Array.isArray(d['refunds'])
        ? (d['refunds'] as { method?: unknown; amount?: unknown }[])
            .map((r) => `${text(r.method)} ${text(r.amount)}`)
            .join(', ')
        : ''
      return `${text(d['returnNumber'])} · no invoice${d['customer'] ? ` · ${text(d['customer'])}` : ''} · ${itemCount(d)} · refunded ${refunds || text(d['refundDue'])}${d['reason'] ? ` — ${text(d['reason'])}` : ''}`
    }
    case 'customer.price_list_changed':
      return `${text(d['name'])}: ${changes(d['changes'], { priceList: 'price list' })}`
    case 'price_list.created':
    case 'price_list.archived':
    case 'price_list.restored':
      return text(d['name'])
    case 'price_list.renamed':
      return changes(d['changes'], { name: 'name' })
    case 'price_list.item_added':
    case 'price_list.item_removed':
      return `${text(d['item'])} in ${text(d['list'])} at ${text(d['price'])}${lowPriceNote(d)}`
    case 'price_list.item_updated':
      return `${text(d['item'])} in ${text(d['list'])}: ${changes(d['changes'], { price: 'price' })}${lowPriceNote(d)}`
    case 'price_list.quantity_prices_set':
      return `${text(d['item'])} in ${text(d['list'])}: ${changes(d['changes'], { quantityPrices: 'quantity prices' })}${lowPriceNote(d)}`
    case 'price_list.price_scheduled':
      return `${text(d['item'])} in ${text(d['list'])}: ${text(d['price'])}${d['ended'] ? ` (replaces ${text(d['ended'])})` : ''}${lowPriceNote(d)}`
    case 'offer.created':
      return `${text(d['name'])}: ${text(d['offer'])}${lowPriceNote(d)}`
    case 'offer.updated':
      return `${text(d['name'])}: ${changes(d['changes'], { name: 'name', offer: 'offer' })}${lowPriceNote(d)}`
    case 'offer.archived':
    case 'offer.restored':
      return text(d['name'])
    case 'price_list.bulk_set':
      return `${text(d['list'])}: ${text(d['change'])}, rounded to ${text(d['rounding'])} · ${text(d['added'])} added, ${text(d['updated'])} changed${lowPriceNote(d)}`
    case 'price_list.imported':
      return `${text(d['list'])}: ${text(d['added'])} added, ${text(d['updated'])} changed${lowPriceNote(d)}`
    case 'return_reason.created':
    case 'return_reason.archived':
    case 'return_reason.restored':
      return text(d['name'])
    case 'return_reason.updated':
      return changes(d['changes'], { name: 'name' })
    case 'exchange.created':
      return `${text(d['returnNumber'])} returned (${text(d['goodsReturned'])}) for ${text(d['invoiceNumber'])} (${text(d['newBill'])}) · ${d['customerPaid'] ? `customer paid ${text(d['customerPaid'])}` : d['refunded'] ? `refunded ${text(d['refunded'])}` : 'even exchange'}`
    case 'return.printed':
    case 'return.reprinted':
      return `${
        d['invoiceNumber']
          ? `${text(d['returnNumber'])} · invoice ${text(d['invoiceNumber'])}`
          : `${text(d['returnNumber'])} · no invoice`
      }${d['format'] === 'a4' ? ` (A4 credit note${d['output'] === 'pdf' ? ', PDF' : ''})` : ''}`
    case 'report.exported':
      return `${text(d['report'])}${d['period'] ? ` ${text(d['period'])}` : ''} · ${text(d['rows'])} rows · ${text(d['file'])}`
    case 'supplier.created':
    case 'supplier.archived':
    case 'supplier.restored':
      return text(d['name'] ?? subject)
    case 'supplier.opening_balance_set':
    case 'supplier.opening_balance_reversed': {
      const who =
        d['owedBy'] === 'supplier'
          ? `${text(d['name'])} owed the store`
          : `owed to ${text(d['name'])}`
      return `${text(d['amount'])} ${who} as of ${text(d['asOf'])}${d['reason'] ? ` — ${text(d['reason'])}` : ''}`
    }
    case 'customer.opening_balance_set':
    case 'customer.opening_balance_reversed': {
      const who =
        d['owedBy'] === 'store'
          ? `credit held for ${text(d['name'])}`
          : `owed by ${text(d['name'])}`
      return `${text(d['amount'])} ${who} as of ${text(d['asOf'])}${d['reason'] ? ` — ${text(d['reason'])}` : ''}`
    }
    case 'credit.repayment_recorded':
      return `${text(d['receiptNumber'])} · ${text(d['customer'])} · ${text(d['amount'])} by ${text(d['method'])} on ${text(d['receivedOn'])}`
    case 'credit.repayment_reversed':
      return `${text(d['receiptNumber'])} · ${text(d['customer'])} · ${text(d['amount'])} by ${text(d['method'])} on ${text(d['receivedOn'])} — ${text(d['reason'])}`
    case 'credit.repayment_receipt_printed':
      return `${text(d['receiptNumber'])} · ${text(d['customer'])} · ${text(d['amount'])}${d['reversed'] ? ' (reversed)' : ''}${d['format'] === 'a4' ? ` (A4 receipt${d['output'] === 'pdf' ? ', PDF' : ''})` : ''}`
    case 'credit.repayment_allocated': {
      const invoices = Array.isArray(d['invoices'])
        ? (d['invoices'] as { invoice?: unknown; amount?: unknown }[])
            .map((i) => `${text(i.invoice)} ${text(i.amount)}`)
            .join(', ')
        : ''
      return `${text(d['receiptNumber'])} · ${text(d['customer'])}: ${invoices || 'all on account'}${d['onAccount'] ? ` · ${text(d['onAccount'])} on account` : ''}`
    }
    case 'supplier.payment_recorded':
      return `${text(d['paymentNumber'])} · ${text(d['supplier'])} · ${text(d['amount'])} by ${text(d['method'])}${d['reference'] ? ` (${text(d['reference'])})` : ''} on ${text(d['paidOn'])}`
    case 'supplier.payment_allocated': {
      const bills = Array.isArray(d['bills'])
        ? (d['bills'] as { receipt?: unknown; amount?: unknown }[])
            .map((b) => `${text(b.receipt)} ${text(b.amount)}`)
            .join(', ')
        : ''
      return `${text(d['paymentNumber'])} · ${text(d['supplier'])} · ${bills ? `against ${bills}` : 'all on account'}`
    }
    case 'supplier.payment_reversed':
      return `${text(d['paymentNumber'])} · ${text(d['supplier'])} · ${text(d['amount'])} by ${text(d['method'])} on ${text(d['paidOn'])} — ${text(d['reason'])}`
    case 'supplier.voucher_printed':
      return `${text(d['paymentNumber'])} · ${text(d['supplier'])} · ${text(d['amount'])}${d['reversed'] ? ' (reversed)' : ''}${d['format'] === 'a4' ? ` (A4 voucher${d['output'] === 'pdf' ? ', PDF' : ''})` : ''}`
    case 'supplier.return_recorded': {
      const items = Array.isArray(d['items'])
        ? (d['items'] as { item?: unknown; quantity?: unknown }[])
            .map((i) => `${text(i.quantity)} ${text(i.item)}`)
            .join(', ')
        : ''
      return `${text(d['number'])} · ${text(d['supplier'])} · ${text(d['amount'])}${items ? ` · ${items}` : ''} — ${text(d['reason'])}`
    }
    case 'supplier.credit_note_recorded':
      return `${text(d['number'])} · ${text(d['supplier'])} · ${text(d['amount'])}${d['supplierReference'] ? ` (${text(d['supplierReference'])})` : ''} — ${text(d['reason'])}`
    case 'supplier.credit_note_allocated': {
      const bills = Array.isArray(d['bills'])
        ? (d['bills'] as { receipt?: unknown; amount?: unknown }[])
            .map((b) => `${text(b.receipt)} ${text(b.amount)}`)
            .join(', ')
        : ''
      return `${text(d['number'])} · ${text(d['supplier'])} · ${bills ? `against ${bills}` : 'kept as credit'}`
    }
    case 'supplier.credit_note_reversed':
      return `${text(d['number'])} · ${text(d['supplier'])} · ${text(d['amount'])}${d['kind'] === 'return' ? ' (goods back in stock)' : ''} — ${text(d['reason'])}`
    case 'supplier.updated':
      return `${text(d['name'] ?? subject)}: ${changes(d['changes'], SUPPLIER_FIELDS)}`
    case 'purchase_order.created':
      return documentSummary(d, 'orderNumber')
    case 'purchase_order.updated': {
      const described = changes(d['changes'], DOCUMENT_FIELDS)
      return `${text(d['orderNumber'])}: ${described || `items changed (${itemCount(d)})`}`
    }
    case 'purchase_order.confirmed':
      return [text(d['orderNumber']), text(d['supplier']), text(d['total'])].join(' · ')
    case 'purchase_order.closed':
    case 'purchase_order.cancelled':
      return `${text(d['orderNumber'])} · ${text(d['supplier'])}${d['reason'] ? ` — ${text(d['reason'])}` : ''}`
    case 'purchase_order.deleted':
      return `${text(d['orderNumber'])} · ${text(d['supplier'])}`
    case 'goods_receipt.created':
      return documentSummary(d, 'receiptNumber')
    case 'goods_receipt.updated': {
      const described = changes(d['changes'], DOCUMENT_FIELDS)
      return `${text(d['receiptNumber'])}: ${described || `items changed (${itemCount(d)})`}`
    }
    case 'goods_receipt.posted':
      return `${documentSummary(d, 'receiptNumber')}${d['orderClosed'] === true ? ' — order fully received' : ''}${costUpdates(d['costPricesUpdated'])}`
    case 'goods_receipt.deleted':
      return `${text(d['receiptNumber'])} · ${text(d['supplier'])}`
    case 'expense.recorded':
    case 'expense.voided':
    case 'expense.restored':
      return expenseSummary(d)
    case 'expense.updated':
      return `${text(d['category'])} on ${text(d['date'])}: ${changes(d['changes'], EXPENSE_FIELDS)}`
    case 'expense_category.created':
    case 'expense_category.archived':
    case 'expense_category.restored':
      return text(d['name'] ?? subject)
    case 'expense_category.updated':
      return changes(d['changes'], { name: 'name' })
    case 'backup.settings_updated': {
      const described = changes(d['changes'], BACKUP_FIELD_LABELS)
      return described.charAt(0).toUpperCase() + described.slice(1)
    }
    case 'backup.created':
      return `${text(d['fileName'])} · schema v${text(d['schemaVersion'])}`
    case 'backup.restored': {
      const mig =
        Array.isArray(d['migrationsApplied']) && d['migrationsApplied'].length > 0
          ? ` (upgraded from v${text(d['fromSchemaVersion'])} to v${text(d['toSchemaVersion'])})`
          : ''
      return `From ${text(d['restoredFrom'])}${mig} · safety copy saved as ${text(d['safetyCopy'])}`
    }
    case 'data.products_imported':
      return `${text(d['productsCreated'])} products (${text(d['variantsCreated'])} pack sizes)${Number(d['categoriesCreated'] ?? 0) > 0 ? `, ${text(d['categoriesCreated'])} new categories` : ''}`
    case 'data.customers_imported':
      return `${text(d['customers'])} customers, ${text(d['withOpeningBalance'])} with an opening balance (${text(d['openingBalanceTotal'])}), ${text(d['allowedCredit'])} allowed credit`
    case 'system.database_upgraded':
      return `From version ${text(d['fromVersion'])} to ${text(d['toVersion'])}${d['backupFile'] ? `. A backup was saved first (${text(d['backupFile'])})` : ''}`
    case 'system.unclean_shutdown': {
      const started = d['previousSessionStartedAt']
      return typeof started === 'string' && !Number.isNaN(Date.parse(started))
        ? `The session started ${dateTime.format(Date.parse(started))} didn't close normally`
        : "The previous session didn't close normally"
    }
    case 'system.integrity_problems': {
      const problems = Array.isArray(d['problems'])
        ? (d['problems'] as { check?: unknown; count?: unknown }[])
        : []
      return problems.map((p) => `${text(p.check)}: ${text(p.count)}`).join(', ')
    }
    default:
      return [subject, generic(d)].filter(Boolean).join(': ')
  }
}
