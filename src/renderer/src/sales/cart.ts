import type {
  CheckoutInput,
  HeldBillDetail,
  HoldBillInput,
  ItemLookup,
  ResolvedLinePrice,
  SaleDetail,
  SaleReferences,
  SalesDocumentDetail,
  TaxClassSummary
} from '@shared/ipc/contract'
import {
  calculateBill,
  type BillCalculation,
  type BillInput,
  type Discount,
  type PricingRules
} from '@shared/pricing'
import { piecesForPacks } from '@shared/packs'
import { formatQuantity, QUANTITY_SCALE } from '@shared/quantity'

/** M25-06: one device on a bill line, picked by its serial or IMEI. */
export interface CartSerial {
  serialUnitId: number
  serialPrimary: string
  serialSecondary: string | null
  isPlaceholder: boolean
  /** Set when the device is no longer in stock (found when a held bill is resumed). */
  problem: string | null
}

export interface CartLine {
  variantId: number
  /**
   * Phase C: the quotation, order and challan lines this puts on the invoice, each with how much of it
   * is still to invoice and its price. The bill takes from them in order, as far as the quantity goes.
   */
  documentItems?:
    | {
        documentItemId: number
        leftMilli: number
        unitPriceMinor: number
        /** From a delivery challan, whose goods left stock already. */
        goodsOut?: true | undefined
      }[]
    | undefined
  item: ItemLookup
  quantityMilli: number
  /** The unit price used. For a line that is not locked it follows the price lists. */
  unitPriceMinor: number
  discount: Discount | null
  /**
   * M10-11: the cashier typed this price, or a held bill kept it. It stays as it is when the
   * customer or the quantity changes, instead of following the price lists.
   */
  priceLocked: boolean
  /** What the price lists said for this line (null until they have answered). */
  price: ResolvedLinePrice | null
  /** M25-06: the devices picked for the line, for an item that tracks serial numbers. */
  serials: CartSerial[]
  /** M11-15: a note printed under the item on the invoice. */
  note?: string | undefined
}

export interface CartState {
  /** Idempotency key for the active bill; regenerated only when starting a new bill (M11-08). */
  checkoutKey: string
  lines: CartLine[]
  billDiscount: Discount | null
  customerId: number | null
  /** The chosen customer's name, for showing on the bill. Not sent to checkout. */
  customerName: string | null
  /** M10-11: the customer's own price list, for showing beside their name. */
  customerPriceListName: string | null
  /** The customer's saved billing and delivery addresses, shown on the bill screen. Not sent with the sale. */
  customerAddress: string
  customerDeliveryAddress: string
  /** M17-07: whether that customer may buy on credit, so "On account" is offered. */
  customerAllowsCredit: boolean
  heldBillId: number | null
  /** GST phase C: the cashier's choice of where the goods are supplied; null: decided from the customer. */
  supply: 'intra' | 'inter' | null
  /** Where this bill's goods are delivered; empty means the customer's saved delivery address. */
  shippingAddress: string
  /** The buyer's order number and date, and details typed for this bill (M11-18, M11-19). */
  references: CartReferences
  /** M13-07: the invoice number series picked for this bill; empty: the standard series. */
  seriesId?: number | null | undefined
  /** Phase C: things to check about a bill made from several documents. */
  documentNotes: string[]
  /** M25-06: why a device with no serial number is sold; needed when one is on the bill. */
  serialReason: string
}

export interface CartReferences {
  poNumber: string
  /** YYYY-MM-DD, or empty. */
  poDate: string
  custom: { label: string; value: string }[]
}

export const NO_REFERENCES: CartReferences = { poNumber: '', poDate: '', custom: [] }

function nextCheckoutKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `chk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function createEmptyCart(): CartState {
  return {
    checkoutKey: nextCheckoutKey(),
    lines: [],
    billDiscount: null,
    customerId: null,
    customerName: null,
    customerPriceListName: null,
    customerAddress: '',
    customerDeliveryAddress: '',
    customerAllowsCredit: false,
    heldBillId: null,
    supply: null,
    shippingAddress: '',
    references: NO_REFERENCES,
    documentNotes: [],
    serialReason: ''
  }
}

export function addItemToCart(
  cart: CartState,
  item: ItemLookup,
  addQuantityMilli = QUANTITY_SCALE
): CartState {
  const existingIndex = cart.lines.findIndex((line) => line.variantId === item.variantId)
  if (existingIndex === -1) {
    return {
      ...cart,
      lines: [
        ...cart.lines,
        {
          variantId: item.variantId,
          item,
          quantityMilli: addQuantityMilli,
          unitPriceMinor: item.sellingPriceMinor,
          discount: null,
          priceLocked: false,
          price: null,
          serials: []
        }
      ]
    }
  }
  return {
    ...cart,
    lines: cart.lines.map((line, idx) =>
      idx === existingIndex
        ? { ...line, item, quantityMilli: line.quantityMilli + addQuantityMilli }
        : line
    )
  }
}

export function updateLineQuantity(
  cart: CartState,
  variantId: number,
  quantityMilli: number
): CartState {
  if (quantityMilli <= 0) {
    return removeLineFromCart(cart, variantId)
  }
  return {
    ...cart,
    lines: cart.lines.map((line) =>
      line.variantId === variantId
        ? {
            ...line,
            quantityMilli,
            // Fewer units than devices picked: the last ones picked are dropped.
            serials: line.serials.slice(0, Math.max(0, Math.floor(quantityMilli / QUANTITY_SCALE)))
          }
        : line
    )
  }
}

/**
 * M25-06: put a device on the bill. It fills an open place on its item's line, or adds one
 * more unit (a new line if there is none). A device already on the bill is refused by the
 * caller with `serialOnBill`.
 */
export function addSerialToCart(cart: CartState, item: ItemLookup, serial: CartSerial): CartState {
  const index = cart.lines.findIndex((line) => line.variantId === item.variantId)
  if (index === -1) {
    const added = addItemToCart(cart, item, QUANTITY_SCALE)
    return {
      ...added,
      lines: added.lines.map((line) =>
        line.variantId === item.variantId ? { ...line, serials: [serial] } : line
      )
    }
  }
  return {
    ...cart,
    lines: cart.lines.map((line, i) => {
      if (i !== index) return line
      const open = Math.floor(line.quantityMilli / QUANTITY_SCALE) > line.serials.length
      return {
        ...line,
        item,
        quantityMilli: open ? line.quantityMilli : line.quantityMilli + QUANTITY_SCALE,
        serials: [...line.serials, serial]
      }
    })
  }
}

/** Whether this device is already on the bill (on any line). */
export function serialOnBill(cart: CartState, serialUnitId: number): boolean {
  return cart.lines.some((line) => line.serials.some((s) => s.serialUnitId === serialUnitId))
}

/** Take one device off a line; the line keeps its quantity, with an open place. */
export function removeSerialFromCart(
  cart: CartState,
  variantId: number,
  serialUnitId: number
): CartState {
  return {
    ...cart,
    lines: cart.lines.map((line) =>
      line.variantId === variantId
        ? { ...line, serials: line.serials.filter((s) => s.serialUnitId !== serialUnitId) }
        : line
    )
  }
}

/**
 * M25-06: what still stops a bill being paid for lines that track serial numbers: devices
 * missing, or a device that is no longer in stock. Empty when the bill is ready.
 */
export function serialGaps(
  cart: CartState,
  trackedVariantIds: readonly number[]
): { variantId: number; name: string; message: string }[] {
  return cart.lines.flatMap((line) => {
    if (!trackedVariantIds.includes(line.variantId)) return []
    const units = Math.round(line.quantityMilli / QUANTITY_SCALE)
    const bad = line.serials.find((s) => s.problem !== null)
    if (bad) {
      return [
        {
          variantId: line.variantId,
          name: line.item.name,
          message: `${bad.serialPrimary}: ${bad.problem}`
        }
      ]
    }
    if (line.serials.length < units) {
      const missing = units - line.serials.length
      return [
        {
          variantId: line.variantId,
          name: line.item.name,
          message: `${missing} serial ${missing === 1 ? 'number' : 'numbers'} to add`
        }
      ]
    }
    return []
  })
}

/** The price the lists give a line: what it costs unless the cashier changes it. */
export function autoPriceMinor(line: CartLine): number {
  return line.price?.unitPriceMinor ?? line.item.sellingPriceMinor
}

/** M11-15: set or clear the note printed under an item. */
export function updateLineNote(cart: CartState, variantId: number, note: string): CartState {
  const text = note.trim()
  return {
    ...cart,
    lines: cart.lines.map((line) =>
      line.variantId === variantId ? { ...line, note: text === '' ? undefined : text } : line
    )
  }
}

export function updateLinePriceAndDiscount(
  cart: CartState,
  variantId: number,
  unitPriceMinor: number,
  discount: Discount | null,
  /** The price the lists give this line now; typing that price again hands control back to them. */
  autoMinor: number
): CartState {
  return {
    ...cart,
    lines: cart.lines.map((line) =>
      line.variantId === variantId
        ? { ...line, unitPriceMinor, discount, priceLocked: unitPriceMinor !== autoMinor }
        : line
    )
  }
}

/**
 * M10-11: put the prices the lists chose onto the bill. A line whose price was typed in (or kept
 * from a held bill) is not touched, but still gets the answer so the screen can say what the
 * price would have been.
 */
export function applyResolvedPrices(
  cart: CartState,
  resolved: readonly ResolvedLinePrice[]
): CartState {
  if (resolved.length === 0) return cart
  const byVariant = new Map(resolved.map((price) => [price.variantId, price]))
  return {
    ...cart,
    lines: cart.lines.map((line) => {
      const price = byVariant.get(line.variantId)
      if (!price) return line
      return line.priceLocked
        ? { ...line, price }
        : { ...line, price, unitPriceMinor: price.unitPriceMinor }
    })
  }
}

/** The note under a line's price: which list or quantity price applied. Null for the catalogue price. */
export function describePriceSource(price: ResolvedLinePrice | null): string | null {
  if (!price) return null
  const parts: string[] = []
  if (price.source !== 'catalogue') {
    const quantity =
      price.minQuantityMilli > 0 ? `${formatQuantity(price.minQuantityMilli)} or more` : null
    if (price.source === 'customer_list') {
      parts.push(`${price.priceListName ?? 'List'} price${quantity ? `, ${quantity}` : ''}`)
    } else if (quantity) parts.push(`Quantity price, ${quantity}`)
    else parts.push(price.validFrom || price.validTo ? 'Special price' : 'Standard list price')
  }
  // M10-14: offers come off the list price.
  if (price.offers.length > 0) parts.push(`${price.offers.map((o) => o.name).join(' + ')} offer`)
  return parts.length === 0 ? null : parts.join(' · ')
}

export function removeLineFromCart(cart: CartState, variantId: number): CartState {
  return {
    ...cart,
    lines: cart.lines.filter((line) => line.variantId !== variantId)
  }
}

export function setBillDiscount(cart: CartState, billDiscount: Discount | null): CartState {
  return {
    ...cart,
    billDiscount
  }
}

/** M17-02: attach a customer to the bill, or null for a walk-in. */
export function setCartCustomer(
  cart: CartState,
  customer: {
    customerId: number
    name: string
    allowCredit?: boolean | undefined
    priceListName?: string | null | undefined
    address?: string | null | undefined
    shippingAddress?: string | null | undefined
  } | null
): CartState {
  return {
    ...cart,
    customerId: customer?.customerId ?? null,
    customerName: customer?.name ?? null,
    customerPriceListName: customer?.priceListName ?? null,
    customerAddress: customer?.address ?? '',
    customerDeliveryAddress: customer?.shippingAddress ?? '',
    customerAllowsCredit: customer?.allowCredit ?? false,
    // A choice made for one customer is not carried to the next.
    supply: null,
    shippingAddress: '',
    documentNotes: []
  }
}

export function resumeHeldBillToCart(held: HeldBillDetail): CartState {
  return {
    checkoutKey: nextCheckoutKey(),
    customerId: held.customerId,
    customerName: held.customerName,
    customerPriceListName: null,
    customerAddress: '',
    customerDeliveryAddress: '',
    customerAllowsCredit: held.customerAllowsCredit,
    heldBillId: held.heldBillId,
    billDiscount: null,
    supply: null,
    shippingAddress: '',
    references: NO_REFERENCES,
    documentNotes: [],
    serialReason: '',
    lines: held.items.map((row) => ({
      variantId: row.item.variantId,
      item: row.item,
      quantityMilli: row.quantityMilli,
      unitPriceMinor: row.unitPriceOverrideMinor ?? row.item.sellingPriceMinor,
      discount: row.discountMinor > 0 ? { kind: 'amount', minor: row.discountMinor } : null,
      // A held bill keeps the price it was held at.
      priceLocked: row.unitPriceOverrideMinor !== null,
      price: null,
      // M25-06: the devices picked when the bill was held, each checked again by the server.
      serials: (row.serials ?? []).map((s) => ({
        serialUnitId: s.serialUnitId,
        serialPrimary: s.serialPrimary,
        serialSecondary: s.serialSecondary,
        isPlaceholder: s.isPlaceholder,
        problem: s.available ? null : s.problem
      }))
    }))
  }
}

/**
 * Phase C: a bill made from quotations, sale orders and delivery challans of one customer. Each item
 * is one line, with what is still to be invoiced from every document it is on, at the price and
 * discount of the document (the first one's, when they differ). `items` are the products as the
 * counter knows them. The notes say what to check: documents that disagree about the price of an
 * item, the state the goods go to, or where they are delivered.
 */
export function documentsToCart(
  documents: readonly SalesDocumentDetail[],
  items: ReadonlyMap<number, ItemLookup>
): CartState {
  const lines = new Map<number, CartLine>()
  const prices = new Map<number, Set<number>>()
  const notes: string[] = []
  for (const document of documents) {
    for (const line of document.lines) {
      const left = line.quantityMilli - line.invoicedMilli
      const item = items.get(line.variantId)
      if (left <= 0 || !item) continue
      // The discount of a part is its share of the discount on the whole line.
      const discountMinor = Math.round((line.discountMinor * left) / line.quantityMilli)
      const part = {
        documentItemId: line.documentItemId,
        leftMilli: left,
        unitPriceMinor: line.unitPriceMinor,
        ...(document.kind === 'delivery_challan' ? { goodsOut: true as const } : {})
      }
      const seen = prices.get(line.variantId) ?? new Set<number>()
      seen.add(line.unitPriceMinor)
      prices.set(line.variantId, seen)
      const existing = lines.get(line.variantId)
      if (existing) {
        const before = existing.discount?.kind === 'amount' ? existing.discount.minor : 0
        lines.set(line.variantId, {
          ...existing,
          quantityMilli: existing.quantityMilli + left,
          discount:
            before + discountMinor > 0 ? { kind: 'amount', minor: before + discountMinor } : null,
          documentItems: [...(existing.documentItems ?? []), part]
        })
        continue
      }
      lines.set(line.variantId, {
        variantId: line.variantId,
        documentItems: [part],
        item,
        quantityMilli: left,
        unitPriceMinor: line.unitPriceMinor,
        discount: discountMinor > 0 ? { kind: 'amount', minor: discountMinor } : null,
        // The price agreed on the document stays, whatever the price lists say today.
        priceLocked: true,
        price: null,
        serials: []
      })
    }
  }
  for (const [variantId, set] of prices) {
    if (set.size > 1) {
      const name = lines.get(variantId)?.item.name ?? 'An item'
      notes.push(
        `${name} has different prices on these documents. The bill uses the first one; change it if that is wrong.`
      )
    }
  }
  const first = documents[0]
  if (documents.length > 1 && first) {
    if (new Set(documents.map((d) => d.placeOfSupplyCode ?? '')).size > 1) {
      notes.push(
        'These documents were made for different states, so some have IGST and some CGST and SGST. The bill uses the first one’s.'
      )
    }
    const addresses = new Set(documents.map((d) => d.shippingAddress ?? ''))
    if (addresses.size > 1) {
      notes.push(
        'These documents have different delivery addresses. The bill uses the first one’s.'
      )
    }
  }
  return {
    ...createEmptyCart(),
    customerId: first?.customerId ?? null,
    customerName: first?.customerName ?? null,
    supply: first?.placeOfSupplyCode ? 'inter' : null,
    shippingAddress: first?.shippingAddress ?? '',
    documentNotes: notes,
    lines: [...lines.values()]
  }
}

function splitDocumentItems(
  line: CartLine
): { documentItemId: number; quantityMilli: number; goodsOut?: true | undefined }[] {
  let remaining = line.quantityMilli
  const parts: { documentItemId: number; quantityMilli: number; goodsOut?: true | undefined }[] = []
  for (const item of line.documentItems ?? []) {
    const take = Math.min(item.leftMilli, remaining)
    if (take <= 0) continue
    parts.push({
      documentItemId: item.documentItemId,
      quantityMilli: take,
      ...(item.goodsOut ? { goodsOut: true as const } : {})
    })
    remaining -= take
  }
  return parts
}

/** The document lines a bill line puts on invoices: the quantity goes to them in order, up to what is left. */
export function documentAllocation(
  line: CartLine
): { documentItemId: number; quantityMilli: number }[] {
  return splitDocumentItems(line).map(({ documentItemId, quantityMilli }) => ({
    documentItemId,
    quantityMilli
  }))
}

/** Stock left after this bill, counting every line that takes stock from the same stock-holding pack. */
export function stockAfterBill(
  line: CartLine,
  lines: readonly CartLine[] = [line]
): { leftMilli: number; unitCode: string; short: boolean; low: boolean } | null {
  if (!line.item.tracksInventory || line.item.onHandMilli === null) return null
  const stockVariantId = line.item.packStock ? line.item.packStock.stockVariantId : line.variantId
  let linked = line.item.packStock
  let leavingMilli = 0
  for (const other of lines) {
    if (!other.item.tracksInventory || other.item.onHandMilli === null) continue
    const otherStockId = other.item.packStock
      ? other.item.packStock.stockVariantId
      : other.variantId
    if (otherStockId !== stockVariantId) continue
    if (!linked && other.item.packStock) linked = other.item.packStock
    let alreadyOutMilli = 0
    for (const part of splitDocumentItems(other)) {
      if (part.goodsOut) alreadyOutMilli += part.quantityMilli
    }
    const netMilli = other.quantityMilli - alreadyOutMilli
    leavingMilli += other.item.packStock
      ? piecesForPacks(netMilli, other.item.packStock.factorMilli)
      : netMilli
  }
  const onHandMilli = linked ? linked.stockOnHandMilli : line.item.onHandMilli
  const unitCode = linked ? linked.stockUnitCode : line.item.unitCode
  const reorderLevelMilli = linked ? linked.stockReorderLevelMilli : line.item.reorderLevelMilli
  const leftMilli = onHandMilli - leavingMilli
  const short = leftMilli < 0
  const low = !short && typeof reorderLevelMilli === 'number' && leftMilli <= reorderLevelMilli
  return { leftMilli, unitCode, short, low }
}

export function priceCart(
  cart: CartState,
  rules: PricingRules,
  taxClasses: readonly TaxClassSummary[]
): BillCalculation {
  const taxMap = new Map(taxClasses.map((t) => [t.taxClassId, t]))
  const input: BillInput = {
    lines: cart.lines.map((line) => {
      const tc = taxMap.get(line.item.taxClassId)
      return {
        quantityMilli: line.quantityMilli,
        unitPriceMinor: line.unitPriceMinor,
        discount: line.discount,
        tax: {
          rateBp: tc?.rateBp ?? 0,
          cessRateBp: tc?.cessRateBp ?? 0
        }
      }
    }),
    billDiscount: cart.billDiscount
  }
  return calculateBill(input, rules)
}

export function toHoldBillInput(
  cart: CartState,
  calculated: BillCalculation,
  label: string | null
): HoldBillInput {
  return {
    label: label?.trim() ? label.trim() : null,
    customerId: cart.customerId,
    items: cart.lines.map((line, index) => ({
      variantId: line.variantId,
      quantityMilli: line.quantityMilli,
      // A held bill keeps the price it was held at: whenever the price is not the plain
      // catalogue price (a list, quantity or offer price, or one typed in) it is kept.
      unitPriceOverrideMinor:
        line.unitPriceMinor !== line.item.sellingPriceMinor || line.price !== null
          ? line.unitPriceMinor
          : null,
      // The line's whole discount: its own plus its share of the bill discount. A held bill has
      // no bill-level discount of its own, so without the share it would be lost on resume.
      discountMinor: calculated.lines[index]?.discountMinor ?? 0,
      ...(line.serials.length > 0 ? { serialUnitIds: line.serials.map((s) => s.serialUnitId) } : {})
    })),
    replacesHeldBillId: cart.heldBillId
  }
}

export function toCheckoutInput(
  cart: CartState,
  payments: CheckoutInput['payments'],
  overrideId?: string
): CheckoutInput {
  return {
    checkoutKey: cart.checkoutKey,
    customerId: cart.customerId,
    lines: cart.lines.map((line) => ({
      variantId: line.variantId,
      quantityMilli: line.quantityMilli,
      unitPriceMinor: line.unitPriceMinor,
      discount: line.discount,
      ...(line.note && line.note.trim() !== '' ? { note: line.note.trim() } : {}),
      ...(documentAllocation(line).length === 0 ? {} : { documentItems: documentAllocation(line) }),
      ...(line.serials.length > 0 ? { serialUnitIds: line.serials.map((s) => s.serialUnitId) } : {})
    })),
    billDiscount: cart.billDiscount,
    payments,
    heldBillId: cart.heldBillId,
    ...(cart.supply === null ? {} : { supply: cart.supply }),
    ...referencesOfCart(cart.references),
    ...(cart.seriesId == null ? {} : { seriesId: cart.seriesId }),
    ...(cart.shippingAddress.trim() === '' ? {} : { shippingAddress: cart.shippingAddress.trim() }),
    ...(cart.lines.some((l) => l.serials.some((s) => s.isPlaceholder)) &&
    cart.serialReason.trim() !== ''
      ? { serialReason: cart.serialReason.trim() }
      : {}),
    ...(overrideId === undefined ? {} : { overrideId })
  }
}

/** What goes to checkout for the order number, the order date and the extra details; nothing when all are empty. */
function referencesOfCart(refs: CartReferences): { references?: SaleReferences } {
  const custom = refs.custom
    .map((c) => ({ label: c.label.trim(), value: c.value.trim() }))
    .filter((c) => c.label !== '' && c.value !== '')
  const poNumber = refs.poNumber.trim()
  if (poNumber === '' && refs.poDate === '' && custom.length === 0) return {}
  return {
    references: {
      poNumber: poNumber === '' ? null : poNumber,
      poDate: refs.poDate === '' ? null : refs.poDate,
      custom
    }
  }
}

/**
 * M11-21: a new bill with the same customer and the same items and quantities as an old invoice,
 * at today's prices. Discounts and payments are not copied. Items that can no longer be found are
 * left out and named in `missing`.
 */
export function saleToCart(
  sale: SaleDetail,
  items: ReadonlyMap<number, ItemLookup>,
  customer: Parameters<typeof setCartCustomer>[1]
): { cart: CartState; missing: string[] } {
  let cart = setCartCustomer(createEmptyCart(), customer)
  const missing: string[] = []
  for (const line of sale.lines) {
    const item = items.get(line.variantId)
    if (!item) {
      missing.push(line.description)
      continue
    }
    cart = addItemToCart(cart, item, line.quantityMilli)
  }
  return { cart, missing }
}
