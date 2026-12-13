import type {
  CheckoutInput,
  HeldBillDetail,
  HoldBillInput,
  ItemLookup,
  ResolvedLinePrice,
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
  /** Phase C: the quotation, order or challan line this puts on the invoice. */
  documentItemId?: number | undefined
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
  /** M17-07: whether that customer may buy on credit, so "On account" is offered. */
  customerAllowsCredit: boolean
  heldBillId: number | null
  /** GST phase C: the cashier's choice of where the goods are supplied; null: decided from the customer. */
  supply: 'intra' | 'inter' | null
  /** Where this bill's goods are delivered; empty means the customer's saved delivery address. */
  shippingAddress: string
  /** M25-06: why a device with no serial number is sold; needed when one is on the bill. */
  serialReason: string
}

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
    customerAllowsCredit: false,
    heldBillId: null,
    supply: null,
    shippingAddress: '',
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
  } | null
): CartState {
  return {
    ...cart,
    customerId: customer?.customerId ?? null,
    customerName: customer?.name ?? null,
    customerPriceListName: customer?.priceListName ?? null,
    customerAllowsCredit: customer?.allowCredit ?? false,
    // A choice made for one customer is not carried to the next.
    supply: null,
    shippingAddress: ''
  }
}

export function resumeHeldBillToCart(held: HeldBillDetail): CartState {
  return {
    checkoutKey: nextCheckoutKey(),
    customerId: held.customerId,
    customerName: held.customerName,
    customerPriceListName: null,
    customerAllowsCredit: held.customerAllowsCredit,
    heldBillId: held.heldBillId,
    billDiscount: null,
    supply: null,
    shippingAddress: '',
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
 * Phase C: a bill made from a quotation, sale order or delivery challan. Each line is what is still
 * to be invoiced, at the price and discount of the document. `items` are the products as the
 * counter knows them, one for each line of the document.
 */
export function documentToCart(
  document: SalesDocumentDetail,
  items: ReadonlyMap<number, ItemLookup>
): CartState {
  const lines: CartLine[] = []
  for (const line of document.lines) {
    const left = line.quantityMilli - line.invoicedMilli
    const item = items.get(line.variantId)
    if (left <= 0 || !item) continue
    // The discount of a part is its share of the discount on the whole line.
    const discountMinor = Math.round((line.discountMinor * left) / line.quantityMilli)
    lines.push({
      variantId: line.variantId,
      documentItemId: line.documentItemId,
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
  return {
    ...createEmptyCart(),
    customerId: document.customerId,
    customerName: document.customerName,
    supply: document.placeOfSupplyCode ? 'inter' : null,
    shippingAddress: document.shippingAddress ?? '',
    lines
  }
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
      ...(line.documentItemId === undefined ? {} : { documentItemId: line.documentItemId }),
      ...(line.serials.length > 0 ? { serialUnitIds: line.serials.map((s) => s.serialUnitId) } : {})
    })),
    billDiscount: cart.billDiscount,
    payments,
    heldBillId: cart.heldBillId,
    ...(cart.supply === null ? {} : { supply: cart.supply }),
    ...(cart.shippingAddress.trim() === '' ? {} : { shippingAddress: cart.shippingAddress.trim() }),
    ...(cart.lines.some((l) => l.serials.some((s) => s.isPlaceholder)) &&
    cart.serialReason.trim() !== ''
      ? { serialReason: cart.serialReason.trim() }
      : {}),
    ...(overrideId === undefined ? {} : { overrideId })
  }
}
