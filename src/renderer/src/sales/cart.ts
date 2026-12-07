import type {
  CheckoutInput,
  HeldBillDetail,
  HoldBillInput,
  ItemLookup,
  ResolvedLinePrice,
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

export interface CartLine {
  variantId: number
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
    heldBillId: null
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
          price: null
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
      line.variantId === variantId ? { ...line, quantityMilli } : line
    )
  }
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
    customerAllowsCredit: customer?.allowCredit ?? false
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
    lines: held.items.map((row) => ({
      variantId: row.item.variantId,
      item: row.item,
      quantityMilli: row.quantityMilli,
      unitPriceMinor: row.unitPriceOverrideMinor ?? row.item.sellingPriceMinor,
      discount: row.discountMinor > 0 ? { kind: 'amount', minor: row.discountMinor } : null,
      // A held bill keeps the price it was held at.
      priceLocked: row.unitPriceOverrideMinor !== null,
      price: null
    }))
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
      discountMinor: calculated.lines[index]?.discountMinor ?? 0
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
      discount: line.discount
    })),
    billDiscount: cart.billDiscount,
    payments,
    heldBillId: cart.heldBillId,
    ...(overrideId === undefined ? {} : { overrideId })
  }
}
