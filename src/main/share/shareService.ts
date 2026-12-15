import type {
  MessageTemplates,
  ShareOpenInput,
  SharePreview,
  ShareTarget,
  ShareTypeCode
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import {
  DEFAULT_TEMPLATES,
  SHARE_TYPES,
  SHARE_TYPE_LABELS,
  mailUrl,
  renderTemplate,
  unknownVariables,
  whatsappUrl
} from '@shared/messageTemplates'
import { formatMoney } from '@shared/money'
import { formatBusinessDate } from '@shared/supplierDocuments'
import type { AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import { invalid } from '../catalog/catalogService'
import type { CreditLimits } from '../credit/creditLimits'
import type { CustomerRepository } from '../customers/customerRepository'
import type { Database } from '../db/database'
import type { SalesDocumentService } from '../documents/salesDocumentService'
import type { SalesService } from '../sales/salesService'
import type { StoreRepository } from '../store/storeRepository'

const TEMPLATES_KEY = 'message_templates'

/** Hands a link to the computer: it opens WhatsApp or the mail program. */
export interface ShareAdapter {
  openExternal(url: string): Promise<void>
}

export interface ShareServiceDeps {
  db: Database
  store: StoreRepository
  customers: CustomerRepository
  sales: SalesService
  documents: SalesDocumentService
  creditLimits: CreditLimits
  audit: AuditLog
  adapter: ShareAdapter
  now: () => number
}

/**
 * Sharing a document by WhatsApp or email (Phase D, M33-01 to M33-03). There is no online service:
 * the message is put into WhatsApp or the mail program, with the customer's number or address, and
 * the person sends it. The PDF is saved first, with the existing "Save as PDF", and attached by hand.
 */
export class ShareService {
  constructor(private readonly deps: ShareServiceDeps) {}

  // ---- templates -----------------------------------------------------------

  /** The message for each kind of document, the store's own or the default. */
  getTemplates(actor: Actor): MessageTemplates {
    assertCan(actor, 'settings.view')
    return this.templates()
  }

  setTemplates(actor: Actor, input: MessageTemplates): MessageTemplates {
    assertCan(actor, 'settings.edit')
    const clean = {} as MessageTemplates
    for (const type of SHARE_TYPES) {
      const body = input[type].trim()
      if (body === '')
        throw invalid(type, `Write the message for a ${SHARE_TYPE_LABELS[type].toLowerCase()}`)
      const unknown = unknownVariables(body)
      if (unknown.length > 0) {
        throw invalid(
          type,
          `These words in curly brackets are not known: ${unknown.map((u) => `{${u}}`).join(', ')}`
        )
      }
      clean[type] = body
    }
    this.deps.db.transaction(() => {
      const changed = SHARE_TYPES.filter((type) => clean[type] !== this.templates()[type])
      if (changed.length === 0) return
      // Only what differs from the default is kept, so a later change to the default reaches the shop.
      const custom = Object.fromEntries(
        SHARE_TYPES.filter((type) => clean[type] !== DEFAULT_TEMPLATES[type]).map((t) => [
          t,
          clean[t]
        ])
      )
      this.deps.db.run(
        `INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (setting_key) DO UPDATE SET setting_value = excluded.setting_value,
           updated_at = excluded.updated_at`,
        [TEMPLATES_KEY, JSON.stringify(custom), this.deps.now()]
      )
      this.deps.audit.change({
        action: 'share.templates_changed',
        actor,
        details: { messages: changed.map((type) => SHARE_TYPE_LABELS[type]).join(', ') }
      })
    })
    return this.templates()
  }

  private templates(): MessageTemplates {
    const row = this.deps.db.get<{ setting_value: string }>(
      'SELECT setting_value FROM app_settings WHERE setting_key = ?',
      [TEMPLATES_KEY]
    )
    let custom: Partial<Record<ShareTypeCode, unknown>> = {}
    try {
      custom = row ? (JSON.parse(row.setting_value) as typeof custom) : {}
    } catch {
      custom = {}
    }
    const result = { ...DEFAULT_TEMPLATES }
    for (const type of SHARE_TYPES) {
      const value = custom[type]
      if (typeof value === 'string' && value.trim() !== '') result[type] = value
    }
    return result
  }

  // ---- composing and opening -------------------------------------------------

  /** The message and the customer's contact details for something to be shared. */
  compose(actor: Actor, target: ShareTarget): SharePreview {
    const store = this.deps.store.get()
    if (!store) throw new AppError('SETUP_REQUIRED', 'Set up the store first.')
    const money = (minor: number): string => formatMoney(minor, store.currency)
    const templates = this.templates()
    const balanceOf = (customerId: number | null): string | null => {
      if (customerId === null) return null
      const owed = this.deps.creditLimits.status(customerId)?.balanceMinor ?? 0
      return owed > 0 ? money(owed) : null
    }

    if (target.kind === 'invoice') {
      if (!actor.permissions.has('sale.view') && !actor.permissions.has('sale.create')) {
        assertCan(actor, 'sale.view')
      }
      const sale = this.deps.sales.get(actor, target.saleId)
      const customer = sale.customerId === null ? null : this.deps.customers.find(sale.customerId)
      return {
        type: 'invoice',
        text: renderTemplate(templates.invoice, {
          store: store.name,
          customer: sale.customerName ?? customer?.name ?? 'customer',
          number: sale.invoiceNumber,
          amount: money(sale.grandTotalMinor),
          balance: balanceOf(sale.customerId)
        }),
        subject: `Invoice ${sale.invoiceNumber} from ${store.name}`,
        phone: customer?.phone ?? null,
        email: customer?.email ?? null,
        pdfName: `Invoice ${sale.invoiceNumber}`
      }
    }

    if (target.kind === 'document') {
      const doc = this.deps.documents.get(actor, target.salesDocumentId)
      const customer = doc.customerId === null ? null : this.deps.customers.find(doc.customerId)
      const label = SHARE_TYPE_LABELS[doc.kind]
      return {
        type: doc.kind,
        text: renderTemplate(templates[doc.kind], {
          store: store.name,
          customer: doc.customerName ?? 'customer',
          number: doc.documentNumber,
          amount: money(doc.grandTotalMinor),
          balance: balanceOf(doc.customerId),
          due: doc.dueOn ? formatBusinessDate(doc.dueOn) : null
        }),
        subject: `${label} ${doc.documentNumber} from ${store.name}`,
        phone: customer?.phone ?? null,
        email: customer?.email ?? null,
        pdfName: `${label} ${doc.documentNumber}`
      }
    }

    assertCan(actor, 'customer.view')
    const customer = this.deps.customers.find(target.customerId)
    if (!customer) throw new AppError('NOT_FOUND', 'That customer no longer exists.')
    const balance = balanceOf(customer.customerId)
    if (balance === null) {
      throw new AppError(
        'CONFLICT',
        `${customer.name} owes nothing, so there is nothing to remind them about.`
      )
    }
    return {
      type: 'payment_reminder',
      text: renderTemplate(templates.payment_reminder, {
        store: store.name,
        customer: customer.name,
        balance
      }),
      subject: `Payment reminder from ${store.name}`,
      phone: customer.phone,
      email: customer.email,
      pdfName: null
    }
  }

  /**
   * Opens WhatsApp or the mail program with the message filled in. Only the two links this builds are
   * ever opened. Writes an audit entry saying what was shared and how, not the message.
   */
  async open(actor: Actor, input: ShareOpenInput): Promise<void> {
    let url: string | null
    if (input.via === 'whatsapp') {
      url = whatsappUrl(input.phone ?? '', input.text)
      if (url === null)
        throw invalid(
          'phone',
          'Check the phone number. It needs 10 digits, or the country code first.'
        )
    } else {
      url = mailUrl(input.email ?? '', input.subject, input.text)
      if (url === null) throw invalid('email', 'Check the email address.')
    }
    await this.deps.adapter.openExternal(url)
    this.deps.db.transaction(() => {
      this.deps.audit.change({
        action: 'share.opened',
        actor,
        details: { document: input.label, via: input.via === 'whatsapp' ? 'WhatsApp' : 'email' }
      })
    })
  }
}
