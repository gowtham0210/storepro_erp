/**
 * The A4 page of a quotation, a sale order or a delivery challan (Phase C, M31). It is the invoice page
 * with its own title and number, and no payments: the document is turned into the same shape as a
 * saved sale and built with `buildInvoiceA4`, so the layout, the tax table and the amount in words are
 * the invoice's.
 */
import type {
  SalesDocumentDetail,
  SalesDocumentKind,
  SaleDetail,
  StoreProfile
} from './ipc/contract'
import { buildInvoiceA4, type InvoiceA4Document, type InvoiceCustomer } from './invoiceA4'
import { formatBusinessDate } from './supplierDocuments'

const WORDS: Record<
  SalesDocumentKind,
  { title: string; numberLabel: string; plain: string; autoNote: string }
> = {
  estimate: {
    title: 'QUOTATION',
    numberLabel: 'Quotation no.',
    plain: 'quotation',
    autoNote: 'This is a computer-generated quotation, not a tax invoice.'
  },
  sale_order: {
    title: 'SALE ORDER',
    numberLabel: 'Order no.',
    plain: 'order',
    autoNote: 'This is a computer-generated sale order, not a tax invoice.'
  },
  delivery_challan: {
    title: 'DELIVERY CHALLAN',
    numberLabel: 'Challan no.',
    plain: 'challan',
    autoNote: 'This is a computer-generated delivery challan, not a tax invoice.'
  }
}

/** A document in the shape of a sale, so the invoice page can be built from it. */
function asSale(doc: SalesDocumentDetail): SaleDetail {
  return {
    saleId: 0,
    invoiceNumber: doc.documentNumber,
    checkoutKey: '',
    completedAt: doc.issuedAt,
    cashierUserId: 0,
    cashierName: doc.createdByName,
    customerId: doc.customerId,
    customerName: doc.customerName,
    priceListName: null,
    pricesIncludeTax: doc.pricesIncludeTax,
    placeOfSupplyCode: doc.placeOfSupplyCode,
    grossMinor: doc.grossMinor,
    discountMinor: doc.discountMinor,
    taxableMinor: doc.taxableMinor,
    taxMinor: doc.taxMinor,
    roundOffMinor: doc.roundOffMinor,
    grandTotalMinor: doc.grandTotalMinor,
    paidMinor: 0,
    tenderedMinor: 0,
    changeMinor: 0,
    lines: doc.lines.map((line) => {
      const grossMinor = Math.round((line.unitPriceMinor * line.quantityMilli) / 1000)
      return {
        saleItemId: 0,
        lineNumber: line.lineNumber,
        variantId: line.variantId,
        description: line.description,
        sku: line.sku,
        hsnCode: line.hsnCode,
        unitCode: line.unitCode,
        allowsFraction: false,
        quantityMilli: line.quantityMilli,
        unitPriceMinor: line.unitPriceMinor,
        priceSource: null,
        priceListName: null,
        offerName: null,
        offerSavingMinor: 0,
        grossMinor,
        discountMinor: line.discountMinor,
        netMinor: grossMinor - line.discountMinor,
        taxableMinor: line.taxableMinor,
        taxMinor: line.taxes.reduce((sum, t) => sum + t.amountMinor, 0),
        totalMinor: line.totalMinor,
        taxes: line.taxes
      }
    }),
    taxSummary: doc.taxSummary,
    payments: [],
    refunds: [],
    voidInfo: null
  }
}

export function buildDocumentA4(
  store: StoreProfile,
  doc: SalesDocumentDetail,
  customer: InvoiceCustomer | null,
  options: { isReprint?: boolean } = {}
): InvoiceA4Document {
  const words = WORDS[doc.kind]
  const page = buildInvoiceA4(store, asSale(doc), customer, options)
  const notes: string[] = []
  if (doc.dueOn) {
    notes.push(
      doc.kind === 'estimate'
        ? `This quotation is valid until ${formatBusinessDate(doc.dueOn)}.`
        : doc.kind === 'sale_order'
          ? `Delivery is due on ${formatBusinessDate(doc.dueOn)}.`
          : ''
    )
  }
  if (doc.notes) notes.push(doc.notes)
  const footer = store.receiptFooter?.trim()
  if (footer) notes.push(footer)
  return {
    ...page,
    title: words.title,
    numberLabel: words.numberLabel,
    cashierLabel: 'Prepared by',
    voidedText: 'CANCELLED',
    isVoided: doc.status === 'cancelled',
    receivedBy: doc.kind === 'delivery_challan',
    autoNote: words.autoNote,
    // A challan and a quotation do not take money, so the page has no payment lines.
    payments: [],
    refunds: [],
    notes: notes.filter((note) => note !== ''),
    // The page of a document is always "this page", never a reprint.
    isReprint: false,
    shipTo: page.shipTo
  }
}
