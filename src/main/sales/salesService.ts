import type {
  CheckoutInput,
  HeldBillDetail,
  HeldBillSerial,
  HeldBillSummary,
  HoldBillInput,
  LastPrice,
  SaleDetail,
  SaleListFilter,
  SaleListPage,
  SupplyPreview,
  SupplyPreviewInput,
  VoidSaleInput
} from '@shared/ipc/contract'
import {
  GST_INVOICE_NUMBER_MAX,
  SERIES_MIN_DIGITS,
  seriesLengthProblem,
  type InvoiceSeries,
  type InvoiceSeriesInput
} from '@shared/invoiceSeries'
import { AppError } from '@shared/ipc/errors'
import { DEFAULT_CURRENCY, formatMoney } from '@shared/money'
import { withSaleSerials } from '@shared/serials'
import {
  GST_STATES,
  isGstinShape,
  normaliseGstin,
  supplyFor,
  type SupplyDecision
} from '@shared/gst'
import {
  calculateBill,
  PricingError,
  type BillCalculation,
  type BillInput,
  type SupplyKind
} from '@shared/pricing'
import { indianStateByCode } from '@shared/regions'
import type { AuditLog } from '../audit/auditLog'
import { assertCan, forbidden, type Actor } from '../auth/access'
import { invalid } from '../catalog/catalogService'
import type { Database } from '../db/database'
import type { InventoryService } from '../inventory/inventoryService'
import type { PaymentService } from '../payments/paymentService'
import type { PriceResolver } from '../pricing/priceResolver'
import type { PricingService } from '../pricing/pricingService'
import type { StoreRepository } from '../store/storeRepository'
import type { CreditLimits } from '../credit/creditLimits'
import type { CheckoutVariantSnapshot, SalesRepository } from './salesRepository'

/**
 * M25-06: what the Electronics module does for a sale. This service knows only this narrow
 * hook, never the serial tables. Without it (or with the module off) a bill is as before and
 * refuses devices that were named.
 */
export interface SaleSerialHooks {
  /**
   * Check the devices named on the lines. Saves nothing. Returns what to save once the sale
   * lines exist, or null when no line carries devices.
   */
  checkSale(
    actor: Actor,
    lines: CheckoutInput['lines'],
    reason: string | undefined
  ): { record: (saleId: number) => { item: string; count: number; serials: string[] }[] } | null
  /** M25-07: the devices sold on a sale that is being voided go back in stock. */
  voidSale(actor: Actor, saleId: number): { count: number }
  keepOnHeldBill(heldBillId: number, items: HoldBillInput['items']): void
  forHeldBill(heldBillId: number): Map<number, HeldBillSerial[]>
  /** M25-08: the devices sold on a sale, with the warranty months of each line. */
  forSale(saleId: number): {
    saleItemId: number
    serialPrimary: string
    serialSecondary: string | null
    warrantyMonths: number
  }[]
}

/**
 * Phase C (M31): what a quotation, sale order or delivery challan adds to a sale and to a void. The
 * document service provides it, so the sale does not need to know about documents.
 */
export interface SaleDocumentHooks {
  /**
   * Checks the bill lines that put a document line on the invoice, before anything is saved. The result
   * says how much of each line is stock already out on a challan, and records the links once the sale
   * exists.
   */
  checkInvoice(
    actor: Actor,
    lines: readonly {
      variantId: number
      quantityMilli: number
      documentItems?: { documentItemId: number; quantityMilli: number }[] | undefined
    }[],
    customerId: number | null
  ): {
    alreadyOutMilli(lineIndex: number): number
    /** True when this is a price agreed on one of the document lines the bill line comes from. */
    isAgreedPrice(lineIndex: number, unitPriceMinor: number): boolean
    record(actor: Actor, saleId: number, saleItemIds: readonly number[]): void
  } | null
  /** A sale was voided: the documents it was made from open again, for what it covered. */
  afterVoid(actor: Actor, saleId: number): void
}

export interface SalesServiceDeps {
  db: Database
  sales: SalesRepository
  payments: PaymentService
  pricing: PricingService
  /** M10-11: the price a line should have for this customer today. */
  prices: PriceResolver
  inventory: InventoryService
  store: StoreRepository
  audit: AuditLog
  /** M17-08: the customer's balance and limit, for the credit limit check. */
  creditLimits: CreditLimits
  /** M25-06: the Electronics module's part of a sale. */
  serials?: SaleSerialHooks
  /** Settles own stock on linked packs after a void on a pre-link sale. */
  packs?: { settle(actor: Actor, variantIds: readonly number[]): void }
}

/**
 * Point of sale checkout, idempotency, held bills, sale voids and invoice
 * history (M11, M12, M13-01).
 */
export class SalesService {
  private documentHooks: SaleDocumentHooks | null = null

  constructor(private readonly deps: SalesServiceDeps) {}

  /** Phase C: the document service connects itself here once both exist. */
  bindDocuments(hooks: SaleDocumentHooks): void {
    this.documentHooks = hooks
  }

  /**
   * Complete a sale atomically (M11-07, M11-08, M13-01):
   *
   *  - Idempotent on `checkoutKey`: repeating the same key returns the already
   *    completed sale without deducting stock or issuing a second invoice.
   *  - Snapshots item descriptions, HSN codes, units, prices, discounts, costs
   *    and tax components onto `sale_items` and `sale_item_taxes`.
   *  - Enforces discount limits and price-override permissions (`M10-05`).
   *  - Enforces negative-stock policy (`M14-01`, `M14-03`).
   *  - M17-07: an "On account" payment puts that part of the bill on the
   *    customer's account. It needs `credit.sell` and a customer allowed
   *    credit, and is saved with the sale or not at all.
   *  - M17-08: when it would take the customer's balance over their limit
   *    (their own, or the store default), it needs `credit.override`: a
   *    cashier asks a manager to approve, and the approver and the limit are
   *    on the audit entry.
   */
  checkout(actor: Actor, input: CheckoutInput): SaleDetail {
    assertCan(actor, 'sale.create')
    const { db, sales, payments, pricing, prices, inventory, store, audit } = this.deps

    const existingId = sales.findSaleIdByCheckoutKey(input.checkoutKey)
    if (existingId !== null) return this.requireSale(existingId)

    const saleId = db.transaction(() => {
      const alreadySaved = sales.findSaleIdByCheckoutKey(input.checkoutKey)
      if (alreadySaved !== null) return alreadySaved

      if (input.seriesId != null) {
        const fy = sales.financialYear(this.deps.store.get()?.timeZone ?? 'UTC')
        if (!sales.listSeries(fy).some((s) => s.seriesId === input.seriesId && s.active)) {
          throw invalid('seriesId', 'Choose a number series that is in use')
        }
      }

      const customerId = input.customerId ?? null
      let customerListId: number | null = null
      let buyerGstin: string | null = null
      let buyerStateCode: string | null = null
      let shippingAddress: string | null = null
      let paymentTermsDays: number | null = null
      if (customerId !== null) {
        const customer = sales.findCustomer(customerId)
        if (!customer || !customer.active) {
          throw invalid('customerId', 'Choose an active customer')
        }
        customerListId = customer.priceListId
        buyerGstin = customer.taxRegistrationNumber
        buyerStateCode = customer.stateCode
        shippingAddress = customer.shippingAddress
        paymentTermsDays = customer.paymentTermsDays
      }

      // GST phase C: where the goods are supplied decides CGST + SGST or IGST. The server decides;
      // the screen only previews.
      const supply = this.decideSupply(buyerGstin, buyerStateCode, input.supply ?? null)
      const { resolvedLines, rules, calculated } = this.priceBill(input, supply?.supply)

      // Phase C: lines that come from a quotation, order or challan. Goods already out on a challan
      // do not leave stock again, and the price agreed on the document stands.
      if (
        input.lines.some((line) => (line.documentItems?.length ?? 0) > 0) &&
        !this.documentHooks
      ) {
        throw invalid('lines', 'Quotations, orders and challans are not available')
      }
      const documentPlan = this.documentHooks?.checkInvoice(actor, input.lines, customerId) ?? null

      // M10-11: the price each line should have is the customer's list price, a quantity
      // price or the catalogue price. Anything else typed in is a price override.
      const expected = resolvedLines.map(({ reqLine, snapshot }) =>
        prices.forLine({
          variantId: snapshot.variantId,
          quantityMilli: reqLine.quantityMilli,
          catalogueMinor: snapshot.sellingPriceMinor,
          customerListId
        })
      )

      // M10-17: a price held with the bill that was right when it was held is kept.
      const heldPrices =
        input.heldBillId == null
          ? new Map<number, Set<number>>()
          : sales.checkedHeldPrices(input.heldBillId)
      const kept = resolvedLines.map(
        ({ reqLine, snapshot }, index) =>
          reqLine.unitPriceMinor !== expected[index]?.unitPriceMinor &&
          (heldPrices.get(snapshot.variantId)?.has(reqLine.unitPriceMinor) === true ||
            documentPlan?.isAgreedPrice(index, reqLine.unitPriceMinor) === true)
      )

      pricing.authorizeBill(
        actor,
        resolvedLines.map(({ reqLine }, index) => ({
          unitPriceMinor: reqLine.unitPriceMinor,
          catalogPriceMinor: kept[index]
            ? reqLine.unitPriceMinor
            : (expected[index]?.unitPriceMinor ?? reqLine.unitPriceMinor)
        })),
        calculated
      )

      const validatedPayments = payments.validateSalePayments(
        calculated.payableMinor,
        input.payments
      )

      // M17-07: the part paid "On account" goes on the customer's account.
      const onAccountIndex = validatedPayments.findIndex((p) => p.kind === 'credit')
      const onAccountMinor = validatedPayments[onAccountIndex]?.amountMinor ?? 0
      let overLimit: { limitMinor: number; balanceAfterMinor: number } | null = null
      // Credit the store holds for the customer (an advance, a refund put on their account) is theirs
      // to spend: paying with it extends no credit, so it needs no credit permission or limit.
      const heldCreditMinor =
        customerId === null
          ? 0
          : Math.max(0, -(this.deps.creditLimits.status(customerId)?.balanceMinor ?? 0))
      if (onAccountIndex >= 0 && !(customerId !== null && onAccountMinor <= heldCreditMinor)) {
        if (!actor.permissions.has('credit.sell')) throw forbidden('credit.sell')
        const path = `payments.${onAccountIndex}.paymentMethodId`
        if (customerId === null) {
          throw invalid(path, 'Choose the customer this goes on account for')
        }
        const customer = sales.findCustomer(customerId)
        if (!customer?.allowCredit) {
          throw invalid(
            path,
            `${customer?.name ?? 'This customer'} is not allowed to buy on credit`
          )
        }
        // M17-08: over the limit only with credit.override (a manager may approve).
        const status = this.deps.creditLimits.status(customerId)
        if (status?.limitMinor == null) {
          throw invalid(path, `${customer.name} has no credit limit. Set one in Customers first.`)
        }
        const balanceAfterMinor = status.balanceMinor + onAccountMinor
        if (balanceAfterMinor > status.limitMinor) {
          if (!actor.permissions.has('credit.override')) {
            const currency = store.get()?.currency ?? DEFAULT_CURRENCY
            throw new AppError(
              'FORBIDDEN',
              `This takes ${customer.name} to ${formatMoney(balanceAfterMinor, currency)}, over their credit limit of ${formatMoney(status.limitMinor, currency)}. A manager must approve.`,
              forbidden('credit.override', true).details
            )
          }
          overLimit = { limitMinor: status.limitMinor, balanceAfterMinor }
        }
      }

      inventory.assertOutflowAllowed(
        input.lines.map((line, index) => ({
          variantId: line.variantId,
          quantityMilli: line.quantityMilli - (documentPlan?.alreadyOutMilli(index) ?? 0)
        }))
      )

      // M25-06: the devices on the bill are checked before anything is saved.
      const serialPlan = this.checkSerials(actor, input)

      const createdId = sales.createSale({
        checkoutKey: input.checkoutKey,
        cashierUserId: actor.userId,
        customerId,
        priceListId: customerListId,
        pricesIncludeTax: rules.pricesIncludeTax,
        // Only an inter-state sale keeps a code; null means the store's state.
        placeOfSupplyCode: supply?.supply === 'inter' ? supply.placeOfSupplyCode : null,
        // What the cashier typed for this bill, else the customer's saved delivery address.
        shippingAddress:
          input.shippingAddress === undefined ? shippingAddress : input.shippingAddress,
        references: input.references ?? null,
        seriesId: input.seriesId ?? null,
        timeZone: this.deps.store.get()?.timeZone ?? 'UTC',
        // Terms matter only on a bill that puts money on the customer's account.
        paymentTermsDays: validatedPayments.some((p) => p.kind === 'credit')
          ? paymentTermsDays
          : null,
        roundOffMinor: calculated.roundOffMinor,
        lines: calculated.lines.map((calcLine, index) => {
          const pair = resolvedLines[index]
          if (!pair) {
            throw new Error(`Missing resolved line at index ${index}`)
          }
          const { reqLine, snapshot } = pair
          // The price the rules give, when the line was sold at it.
          const expectedPrice = expected[index]
          const rule =
            expectedPrice !== undefined && reqLine.unitPriceMinor === expectedPrice.unitPriceMinor
              ? expectedPrice
              : null
          return {
            variantId: snapshot.variantId,
            description: snapshot.name,
            note: reqLine.note ?? null,
            hsnCode: snapshot.hsnCode,
            unitCode: snapshot.unitCode,
            quantityMilli: reqLine.quantityMilli,
            unitPriceMinor: reqLine.unitPriceMinor,
            discountMinor: calcLine.discountMinor,
            unitCostMinor: snapshot.costPriceMinor,
            taxes: calcLine.taxes,
            // A price typed in is manual; one kept from a held bill has no source (M10-17).
            priceSource: rule ? rule.source : kept[index] ? null : ('manual' as const),
            priceListId: rule?.priceListId ?? null,
            // M10-14: the offers the price came with.
            offerId: rule?.offers[0]?.offerId ?? null,
            offerName:
              rule && rule.offers.length > 0 ? rule.offers.map((o) => o.name).join(' + ') : null,
            offerSavingMinor:
              rule && rule.offers.length > 0 ? rule.listUnitPriceMinor - rule.unitPriceMinor : 0
          }
        }),
        payments: validatedPayments,
        heldBillId: input.heldBillId ?? null
      })

      // M25-07: each device is marked sold on its line, in this same transaction.
      const devices = serialPlan?.record(createdId) ?? []
      documentPlan?.record(actor, createdId, sales.saleItemIds(createdId))

      const saved = this.requireSale(createdId)
      const currency = store.get()?.currency ?? DEFAULT_CURRENCY
      audit.change({
        action: 'sale.created',
        actor,
        entity: { type: 'sale', id: createdId },
        details: {
          invoiceNumber: saved.invoiceNumber,
          items: saved.lines.length,
          total: formatMoney(saved.grandTotalMinor, currency),
          ...(saved.discountMinor > 0
            ? { discount: formatMoney(saved.discountMinor, currency) }
            : {}),
          ...(onAccountMinor > 0
            ? {
                onAccount: formatMoney(onAccountMinor, currency),
                customer: saved.customerName ?? ''
              }
            : {}),
          ...(overLimit
            ? {
                creditLimit: formatMoney(overLimit.limitMinor, currency),
                balanceAfter: formatMoney(overLimit.balanceAfterMinor, currency)
              }
            : {}),
          ...(supply?.supply === 'inter'
            ? {
                supply: 'IGST (delivered to another state)',
                placeOfSupply: this.stateName(supply.placeOfSupplyCode)
              }
            : {}),
          ...(supply?.basis === 'chosen' ? { supplyChosenByCashier: true } : {}),
          ...(devices.length > 0 ? { devices } : {})
        }
      })

      return createdId
    })

    return this.requireSale(saleId)
  }

  /** M25-06: check the devices named on a bill; refuse them without the Electronics hook. */
  private checkSerials(
    actor: Actor,
    input: CheckoutInput
  ): ReturnType<SaleSerialHooks['checkSale']> {
    const hooks = this.deps.serials
    if (!hooks) {
      if (input.lines.some((line) => (line.serialUnitIds?.length ?? 0) > 0)) {
        throw invalid('lines', 'Serial numbers are not available')
      }
      return null
    }
    return hooks.checkSale(actor, input.lines, input.serialReason)
  }

  /**
   * M16-13: what a bill comes to, before anything is saved. The exchange uses it to work out
   * the difference against the goods coming back.
   */
  quote(
    actor: Actor,
    input: Pick<CheckoutInput, 'lines' | 'billDiscount' | 'customerId' | 'supply'>
  ): { payableMinor: number } {
    assertCan(actor, 'sale.create')
    // The same tax decision as the checkout that follows, so the two amounts agree to the paisa.
    const customer =
      input.customerId == null ? null : this.deps.sales.findCustomer(input.customerId)
    const supply = this.decideSupply(
      customer?.taxRegistrationNumber ?? null,
      customer?.stateCode ?? null,
      input.supply ?? null
    )
    return { payableMinor: this.priceBill(input, supply?.supply).calculated.payableMinor }
  }

  /**
   * Phase C (M31): what the lines of a quotation, order or challan come to, and the tax they carry,
   * worked out the way a bill is. Saves nothing and does not look at stock or serial numbers.
   */
  priceForDocument(input: {
    lines: CheckoutInput['lines']
    billDiscount?: CheckoutInput['billDiscount']
    customerId: number | null
    supply?: SupplyKind | null | undefined
  }) {
    let customer: ReturnType<SalesRepository['findCustomer']> = null
    if (input.customerId !== null) {
      customer = this.deps.sales.findCustomer(input.customerId)
      if (!customer || !customer.active) throw invalid('customerId', 'Choose an active customer')
    }
    const supply = this.decideSupply(
      customer?.taxRegistrationNumber ?? null,
      customer?.stateCode ?? null,
      input.supply ?? null
    )
    const priced = this.priceBill(
      { lines: input.lines, billDiscount: input.billDiscount ?? null },
      supply?.supply
    )
    return { ...priced, supply, customer }
  }

  /**
   * GST phase C: which tax a bill for this customer would carry, for the till screen to show. The
   * same decision the checkout makes. An unusable choice falls back to the default, since this
   * only previews and the checkout refuses it.
   */
  // ---- Invoice number series (M13-07) ------------------------------------------------------

  private chargesGst(): boolean {
    return this.deps.pricing.rules().regime === 'gst'
  }

  /** The standard series and the added ones, each with the number its next bill gets. */
  listSeries(): InvoiceSeries[] {
    const { sales, store } = this.deps
    const gst = this.chargesGst()
    return sales
      .listSeries(sales.financialYear(store.get()?.timeZone ?? 'UTC'))
      .map(({ minDigits: _minDigits, ...series }) => ({
        ...series,
        tooLongForGst: gst && series.nextNumberText.length > GST_INVOICE_NUMBER_MAX
      }))
  }

  /** Adds or changes a series. A prefix cannot change once a bill carries it; a series is never deleted. */
  saveSeries(actor: Actor, input: InvoiceSeriesInput): InvoiceSeries[] {
    assertCan(actor, 'settings.edit')
    const { db, sales, audit } = this.deps
    db.transaction(() => {
      if (sales.seriesPrefixTaken(input.prefix, input.seriesId ?? null)) {
        throw invalid('prefix', 'Another series already uses this prefix')
      }
      const current =
        input.seriesId === undefined
          ? undefined
          : sales.listSeries('').find((s) => s.seriesId === input.seriesId)
      if (input.seriesId !== undefined) {
        if (!current) throw invalid('seriesId', 'That number series does not exist')
        if (current.prefix !== input.prefix && sales.seriesBillCount(current.prefix) > 0) {
          throw invalid(
            'prefix',
            'Bills already have this prefix, so it cannot change. Add a new series instead.'
          )
        }
      }
      if (this.chargesGst() && input.active) {
        const problem = seriesLengthProblem(
          input.prefix,
          current?.minDigits ?? SERIES_MIN_DIGITS,
          input.resetsYearly
        )
        const alreadyTooLong =
          current !== undefined &&
          current.active &&
          current.prefix === input.prefix &&
          current.resetsYearly === input.resetsYearly &&
          seriesLengthProblem(current.prefix, current.minDigits, current.resetsYearly) !== null
        if (problem !== null && !alreadyTooLong) {
          throw invalid('prefix', problem)
        }
      }
      if (input.seriesId === undefined || current === undefined) {
        const id = sales.createSeries(input)
        audit.change({
          action: 'invoice_series.changed',
          actor,
          entity: { type: 'business', id: 1 },
          details: { added: input.prefix, resetsYearly: input.resetsYearly, seriesId: id }
        })
        return
      }
      sales.updateSeries(input.seriesId, input)
      audit.change({
        action: 'invoice_series.changed',
        actor,
        entity: { type: 'business', id: 1 },
        details: {
          changed: current.prefix,
          ...(current.prefix !== input.prefix
            ? { prefix: { from: current.prefix, to: input.prefix } }
            : {}),
          ...(current.resetsYearly !== input.resetsYearly
            ? { resetsYearly: input.resetsYearly }
            : {}),
          ...(current.active !== input.active ? { active: input.active } : {})
        }
      })
    })
    return this.listSeries()
  }

  /** Whether the standard series starts again at 1 each financial year. */
  setStandardResetsYearly(actor: Actor, resetsYearly: boolean): InvoiceSeries[] {
    assertCan(actor, 'settings.edit')
    const { db, sales, audit } = this.deps
    db.transaction(() => {
      if (sales.standardResetsYearly() === resetsYearly) return
      if (resetsYearly && this.chargesGst()) {
        const standard = sales.listSeries('').find((s) => s.isStandard)
        if (standard) {
          const problem = seriesLengthProblem(standard.prefix, standard.minDigits, true)
          if (problem !== null) throw invalid('resetsYearly', problem)
        }
      }
      sales.setStandardResetsYearly(resetsYearly)
      audit.change({
        action: 'invoice_series.changed',
        actor,
        entity: { type: 'business', id: 1 },
        details: { standardResetsYearly: resetsYearly }
      })
    })
    return this.listSeries()
  }

  /** M11-20: the last five prices this customer paid for an item, newest first. Voided bills are left out. */
  lastPrices(actor: Actor, customerId: number, variantId: number): LastPrice[] {
    assertCan(actor, 'sale.create')
    return this.deps.sales.lastPrices(customerId, variantId, 5)
  }

  previewSupply(actor: Actor, input: SupplyPreviewInput): SupplyPreview {
    assertCan(actor, 'sale.create')
    const customer =
      input.customerId === null ? null : this.deps.sales.findCustomer(input.customerId)
    const gstin = customer?.taxRegistrationNumber ?? null
    const stateCode = customer?.stateCode ?? null
    const storeState = this.deps.pricing.rules().regime === 'gst' ? this.storeStateCode() : null
    if (storeState === null) {
      return { supply: 'intra', placeOfSupplyName: null, canChoose: false, otherStateName: null }
    }
    const buyerState = isGstinShape(gstin) ? normaliseGstin(gstin).slice(0, 2) : stateCode
    const other = buyerState !== null && buyerState !== storeState ? buyerState : null
    let decided: SupplyDecision
    try {
      decided = supplyFor({
        storeStateCode: storeState,
        buyerGstin: gstin,
        buyerStateCode: stateCode,
        override: input.supply ?? null
      })
    } catch {
      decided = supplyFor({
        storeStateCode: storeState,
        buyerGstin: gstin,
        buyerStateCode: stateCode
      })
    }
    return {
      supply: decided.supply,
      placeOfSupplyName:
        decided.supply === 'inter' ? this.stateName(decided.placeOfSupplyCode) : null,
      canChoose: other !== null,
      otherStateName: other === null ? null : this.stateName(other)
    }
  }

  /**
   * GST phase C: the tax a sale carries, from the buyer's GSTIN and the cashier's choice. Null for a
   * store that does not charge GST, or whose own state is not known (then nothing changes: CGST and
   * SGST as before).
   */
  private decideSupply(
    buyerGstin: string | null,
    buyerStateCode: string | null,
    override: SupplyKind | null
  ): SupplyDecision | null {
    const rules = this.deps.pricing.rules()
    if (rules.regime !== 'gst') {
      if (override !== null) throw invalid('supply', 'IGST applies to GST stores only')
      return null
    }
    const storeStateCode = this.storeStateCode()
    if (storeStateCode === null) {
      if (override === 'inter') {
        throw invalid('supply', 'Set the store’s state in Settings before charging IGST')
      }
      return null
    }
    try {
      return supplyFor({ storeStateCode, buyerGstin, buyerStateCode, override })
    } catch (error) {
      if (error instanceof RangeError) throw invalid('supply', error.message)
      throw error
    }
  }

  /** The store's own two-digit GST state code, from its state or the start of its GSTIN. */
  private storeStateCode(): string | null {
    const profile = this.deps.store.get()
    if (!profile) return null
    if (profile.countryCode === 'IN' && profile.regionCode) {
      const state = indianStateByCode(profile.regionCode) ?? undefined
      if (state) return state.gstCode
    }
    return isGstinShape(profile.taxRegistrationNumber)
      ? normaliseGstin(profile.taxRegistrationNumber).slice(0, 2)
      : null
  }

  private stateName(code: string): string {
    return `${code} ${GST_STATES[code] ?? ''}`.trim()
  }

  /** Check the lines and work out the bill. Saves nothing. */
  private priceBill(
    input: Pick<CheckoutInput, 'lines' | 'billDiscount'>,
    supply?: SupplyKind
  ): {
    resolvedLines: Array<{
      reqLine: CheckoutInput['lines'][number]
      snapshot: CheckoutVariantSnapshot
    }>
    rules: ReturnType<PricingService['rules']>
    calculated: BillCalculation
  } {
    const resolvedLines: Array<{
      reqLine: CheckoutInput['lines'][number]
      snapshot: CheckoutVariantSnapshot
    }> = input.lines.map((line, index) => {
      const variant = this.deps.sales.findVariantForCheckout(line.variantId)
      if (!variant) {
        throw invalid(`lines.${index}.variantId`, 'One of the items on the bill no longer exists')
      }
      if (!variant.active) {
        throw invalid(
          `lines.${index}.variantId`,
          `“${variant.name}” has been archived and cannot be sold`
        )
      }
      if (!variant.allowsFraction && line.quantityMilli % 1000 !== 0) {
        throw invalid(
          `lines.${index}.quantityMilli`,
          `“${variant.name}” is sold in whole ${variant.unitCode} only`
        )
      }
      if (variant.mrpMinor !== null && line.unitPriceMinor > variant.mrpMinor) {
        throw invalid(
          `lines.${index}.unitPriceMinor`,
          `Price for “${variant.name}” cannot exceed its MRP`
        )
      }
      return { reqLine: line, snapshot: variant }
    })

    const rules = { ...this.deps.pricing.rules(), ...(supply ? { supply } : {}) }
    const billInput: BillInput = {
      lines: resolvedLines.map(({ reqLine, snapshot }) => ({
        quantityMilli: reqLine.quantityMilli,
        unitPriceMinor: reqLine.unitPriceMinor,
        discount: reqLine.discount ?? null,
        tax: {
          rateBp: snapshot.rateBp,
          cessRateBp: snapshot.cessRateBp
        }
      })),
      billDiscount: input.billDiscount ?? null
    }

    let calculated: BillCalculation
    try {
      calculated = calculateBill(billInput, rules)
    } catch (error) {
      if (error instanceof PricingError) {
        const path = error.line === null ? 'billDiscount' : `lines.${error.line}.discount`
        throw invalid(path, error.message)
      }
      throw error
    }

    return { resolvedLines, rules, calculated }
  }

  list(actor: Actor, filter: SaleListFilter): SaleListPage {
    assertCan(actor, 'sale.view')
    return this.deps.sales.list(filter)
  }

  get(actor: Actor, saleId: number): SaleDetail {
    assertCan(actor, 'sale.view')
    return this.requireSale(saleId)
  }

  findByInvoice(actor: Actor, invoiceNumber: string): SaleDetail | null {
    assertCan(actor, 'sale.view')
    const found = this.deps.sales.findByInvoice(invoiceNumber)
    return found ? this.withSerials(found) : null
  }

  /**
   * Void a completed sale (M11-10). Never deletes the sale: inserts a
   * `sale_voids` reversal record, which restores stock via `v_inventory_movements`
   * and records an audit entry.
   */
  voidSale(actor: Actor, input: VoidSaleInput): SaleDetail {
    if (!actor.permissions.has('sale.void')) throw forbidden('sale.void', true)
    const { db, sales, store, audit } = this.deps

    db.transaction(() => {
      const before = this.requireSale(input.saleId)
      if (before.voidInfo !== null) {
        throw new AppError('CONFLICT', `Invoice ${before.invoiceNumber} has already been voided.`)
      }
      if (sales.hasReturns(input.saleId)) {
        throw new AppError(
          'CONFLICT',
          `Invoice ${before.invoiceNumber} has returns and cannot be voided.`
        )
      }

      sales.voidSale({
        saleId: input.saleId,
        voidedByUserId: actor.userId,
        approvedByUserId: actor.override?.approvedBy.userId ?? null,
        reason: input.reason
      })
      const devicesBack = this.deps.serials?.voidSale(actor, input.saleId).count ?? 0
      this.documentHooks?.afterVoid(actor, input.saleId)
      this.deps.packs?.settle(
        actor,
        before.lines.map((line) => line.variantId)
      )
      // M17-12: the void takes the sale off the customer's account (the ledger
      // view reads sale_voids); repayments set against it go back on account.
      const freed = sales.freeRepaymentsOf(input.saleId)
      const onAccountMinor = before.payments
        .filter((p) => p.kind === 'credit')
        .reduce((sum, p) => sum + p.amountMinor, 0)

      const currency = store.get()?.currency ?? DEFAULT_CURRENCY
      audit.change({
        action: 'sale.voided',
        actor,
        entity: { type: 'sale', id: input.saleId },
        details: {
          invoiceNumber: before.invoiceNumber,
          total: formatMoney(before.grandTotalMinor, currency),
          reason: input.reason,
          ...(onAccountMinor > 0
            ? { offAccount: formatMoney(onAccountMinor, currency), customer: before.customerName }
            : {}),
          ...(freed.length > 0 ? { repaymentsBackOnAccount: freed } : {}),
          ...(devicesBack > 0 ? { devicesBackInStock: devicesBack } : {})
        }
      })
    })

    return this.requireSale(input.saleId)
  }

  holdBill(actor: Actor, input: HoldBillInput): HeldBillSummary {
    assertCan(actor, 'sale.create')
    const { db, sales } = this.deps
    return db.transaction(() => {
      const customerId = input.customerId ?? null
      if (customerId !== null) {
        const customer = sales.findCustomer(customerId)
        if (!customer || !customer.active) {
          throw invalid('customerId', 'Choose an active customer')
        }
      }
      input.items.forEach((line, index) => {
        const variant = sales.findVariantForCheckout(line.variantId)
        if (!variant || !variant.active) {
          throw invalid(`items.${index}.variantId`, 'Choose an active product')
        }
        if (!variant.allowsFraction && line.quantityMilli % 1000 !== 0) {
          throw invalid(
            `items.${index}.quantityMilli`,
            `“${variant.name}” is sold in whole ${variant.unitCode} only`
          )
        }
      })
      // M10-17: a held price that is the price the lists and offers give now is marked as
      // checked, so paying later does not need a price override even if the lists change.
      const customerListId =
        customerId === null ? null : (sales.findCustomer(customerId)?.priceListId ?? null)
      const items = input.items.map((line) => {
        if (line.unitPriceOverrideMinor == null) return line
        const variant = sales.findVariantForCheckout(line.variantId)
        if (!variant) return line
        const price = this.deps.prices.forLine({
          variantId: line.variantId,
          quantityMilli: line.quantityMilli,
          catalogueMinor: variant.sellingPriceMinor,
          customerListId
        })
        return { ...line, priceChecked: price.unitPriceMinor === line.unitPriceOverrideMinor }
      })
      const held = sales.holdBill({
        label: input.label,
        customerId,
        heldByUserId: actor.userId,
        items
      })
      this.keepSerials(held.heldBillId, input)
      // Holding a resumed bill again replaces the one it came from, so it is not listed twice.
      // Together, so a failure leaves the original in place.
      if (input.replacesHeldBillId != null) sales.deleteHeldBill(input.replacesHeldBillId)
      return held
    })
  }

  /** M25-06: keep the devices picked so far on a held bill. */
  private keepSerials(heldBillId: number, input: HoldBillInput): void {
    const hooks = this.deps.serials
    if (!hooks) {
      if (input.items.some((line) => (line.serialUnitIds?.length ?? 0) > 0)) {
        throw invalid('items', 'Serial numbers are not available')
      }
      return
    }
    hooks.keepOnHeldBill(heldBillId, input.items)
  }

  listHeldBills(actor: Actor): HeldBillSummary[] {
    assertCan(actor, 'sale.create')
    return this.deps.sales.listHeldBills()
  }

  /**
   * Bring a held bill back to the counter. The bill stays held until the sale is completed
   * (checkout with its `heldBillId` deletes it in the same transaction), it is held again
   * (which replaces it) or it is discarded. The cart lives only in the window, so deleting it
   * here would lose the bill if the app closed or the power went before checkout.
   */
  resumeHeldBill(actor: Actor, heldBillId: number): HeldBillDetail {
    assertCan(actor, 'sale.create')
    const held = this.deps.sales.getHeldBill(heldBillId)
    if (!held) throw new AppError('NOT_FOUND', 'That held bill was not found.')
    // M25-06: each device picked when the bill was held is checked again now.
    const picked = this.deps.serials?.forHeldBill(heldBillId)
    if (!picked || picked.size === 0) return held
    return {
      ...held,
      items: held.items.map((line) => ({ ...line, serials: picked.get(line.lineNumber) ?? [] }))
    }
  }

  discardHeldBill(actor: Actor, heldBillId: number): void {
    assertCan(actor, 'sale.create')
    if (!this.deps.sales.deleteHeldBill(heldBillId)) {
      throw new AppError('NOT_FOUND', 'That held bill was not found.')
    }
  }

  private requireSale(saleId: number): SaleDetail {
    const sale = this.deps.sales.get(saleId)
    if (!sale) throw new AppError('NOT_FOUND', 'That sale was not found.')
    return this.withSerials(sale)
  }

  /** M25-08: add the devices sold on each line and the warranty end date of each. */
  private withSerials(sale: SaleDetail): SaleDetail {
    const devices = this.deps.serials?.forSale(sale.saleId)
    if (!devices || devices.length === 0) return sale
    return withSaleSerials(sale, devices, this.deps.store.get()?.timeZone ?? 'UTC')
  }
}
