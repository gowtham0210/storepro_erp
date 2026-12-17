import type {
  SaleDocumentLink,
  SalesDocumentAdvance,
  SalesDocumentInvoice,
  SalesDocumentDetail,
  SalesDocumentFilter,
  SalesDocumentKind,
  SalesDocumentLine,
  SalesDocumentPage,
  SalesDocumentStatus,
  SalesDocumentSummary
} from '@shared/ipc/contract'
import type { TaxAmount, TaxSummaryRow } from '@shared/pricing'
import { addDays } from '@shared/storeTime'
import { packColumns, withPackStock } from '../catalog/packStock'
import { Repository, type Row } from '../db/repository'
import { likePattern } from '../db/search'

const DEFAULT_LIMIT = 50

/** What the service has worked out and wants saved. */
export interface DocumentRecord {
  kind: SalesDocumentKind
  customerId: number | null
  issuedAt: number
  dueOn: string | null
  pricesIncludeTax: boolean
  placeOfSupplyCode: string | null
  shippingAddress: string | null
  notes: string | null
  roundOffMinor: number
  createdByUserId: number
  lines: {
    variantId: number
    description: string
    hsnCode: string | null
    unitCode: string
    quantityMilli: number
    unitPriceMinor: number
    discountMinor: number
    taxableMinor: number
    totalMinor: number
    taxes: TaxAmount[]
  }[]
}

interface HeaderRow {
  sales_document_id: number
  kind: SalesDocumentKind
  document_number: string
  status: SalesDocumentStatus
  customer_id: number | null
  customer_name: string | null
  issued_at: number
  due_on: string | null
  grand_total_minor: number
  created_by_name: string
  advance_minor: number
  notes: string | null
  prices_include_tax: number
  place_of_supply_code: string | null
  shipping_address: string | null
  round_off_minor: number
  cancelled_at: number | null
  cancel_reason: string | null
}

const HEADER_SELECT = `
  SELECT d.sales_document_id, d.kind, d.document_number, d.status, d.customer_id,
         c.name AS customer_name, d.issued_at, d.due_on, d.notes, d.prices_include_tax,
         d.place_of_supply_code, d.shipping_address, d.round_off_minor, d.cancelled_at,
         d.cancel_reason, u.display_name AS created_by_name,
         coalesce((SELECT a.advance_minor FROM v_order_advances a
                   WHERE a.sales_document_id = d.sales_document_id), 0) AS advance_minor,
         d.round_off_minor + coalesce((SELECT sum(i.total_minor) FROM sales_document_items i
           WHERE i.sales_document_id = d.sales_document_id), 0) AS grand_total_minor
  FROM sales_documents d
  LEFT JOIN customers c ON c.customer_id = d.customer_id
  JOIN users u ON u.user_id = d.created_by_user_id`

function toSummary(r: HeaderRow): SalesDocumentSummary {
  return {
    salesDocumentId: r.sales_document_id,
    advanceMinor: r.advance_minor,
    kind: r.kind,
    documentNumber: r.document_number,
    status: r.status,
    customerId: r.customer_id,
    customerName: r.customer_name,
    issuedAt: r.issued_at,
    dueOn: r.due_on,
    grandTotalMinor: r.grand_total_minor,
    createdByName: r.created_by_name
  }
}

export class SalesDocumentRepository extends Repository {
  create(record: DocumentRecord): number {
    const number = this.nextDocumentNumber(record.kind, (candidate) =>
      Boolean(this.db.get('SELECT 1 FROM sales_documents WHERE document_number = ?', [candidate]))
    )
    const now = this.now()
    const id = this.insert('sales_documents', {
      kind: record.kind,
      document_number: number,
      customer_id: record.customerId,
      issued_at: record.issuedAt,
      due_on: record.dueOn,
      status: 'open',
      prices_include_tax: record.pricesIncludeTax ? 1 : 0,
      place_of_supply_code: record.placeOfSupplyCode,
      shipping_address: record.shippingAddress,
      notes: record.notes,
      round_off_minor: record.roundOffMinor,
      created_by_user_id: record.createdByUserId,
      created_at: now,
      updated_at: now
    })
    this.insertLines(id, record)
    return id
  }

  /** Replaces the whole document: header details and every line, as when it is edited. */
  replace(id: number, record: DocumentRecord): void {
    this.db.run(
      `UPDATE sales_documents SET customer_id = ?, due_on = ?, prices_include_tax = ?,
         place_of_supply_code = ?, shipping_address = ?, notes = ?, round_off_minor = ?,
         updated_at = ? WHERE sales_document_id = ?`,
      [
        record.customerId,
        record.dueOn,
        record.pricesIncludeTax ? 1 : 0,
        record.placeOfSupplyCode,
        record.shippingAddress,
        record.notes,
        record.roundOffMinor,
        this.now(),
        id
      ]
    )
    const linked = this.db.all<{ sales_document_item_id: number; variant_id: number }>(
      `SELECT i.sales_document_item_id, i.variant_id
       FROM sales_document_items i
       WHERE i.sales_document_id = ?
         AND EXISTS (SELECT 1 FROM document_links l
                     WHERE l.sales_document_item_id = i.sales_document_item_id)`,
      [id]
    )
    if (linked.length === 0) {
      this.db.run(
        `DELETE FROM sales_document_item_taxes WHERE sales_document_item_id IN
           (SELECT sales_document_item_id FROM sales_document_items WHERE sales_document_id = ?)`,
        [id]
      )
      this.db.run('DELETE FROM sales_document_items WHERE sales_document_id = ?', [id])
      this.insertLines(id, record)
      return
    }
    // Keep linked rows so immutable document_links keep pointing to them; drop unlinked rows.
    this.db.run(
      `DELETE FROM sales_document_item_taxes WHERE sales_document_item_id IN
         (SELECT i.sales_document_item_id FROM sales_document_items i
          WHERE i.sales_document_id = ?
            AND NOT EXISTS (SELECT 1 FROM document_links l
                            WHERE l.sales_document_item_id = i.sales_document_item_id))`,
      [id]
    )
    this.db.run(
      `DELETE FROM sales_document_items
       WHERE sales_document_id = ?
         AND NOT EXISTS (SELECT 1 FROM document_links l
                         WHERE l.sales_document_item_id = sales_document_items.sales_document_item_id)`,
      [id]
    )
    // Shift kept lines above any existing or new number so renumbering never breaks UNIQUE.
    const maxLine =
      this.db.get<{ m: number }>(
        'SELECT coalesce(max(line_number), 0) AS m FROM sales_document_items WHERE sales_document_id = ?',
        [id]
      )?.m ?? 0
    const tempOffset = maxLine + record.lines.length + 1
    this.db.run(
      'UPDATE sales_document_items SET line_number = line_number + ? WHERE sales_document_id = ?',
      [tempOffset, id]
    )
    const linkedByVariant = new Map(linked.map((r) => [r.variant_id, r.sales_document_item_id]))
    record.lines.forEach((line, index) => {
      const columns = this.lineColumns(line, index + 1)
      const existingId = linkedByVariant.get(line.variantId)
      if (existingId !== undefined) {
        this.updateLine(existingId, columns)
        this.db.run('DELETE FROM sales_document_item_taxes WHERE sales_document_item_id = ?', [
          existingId
        ])
        this.insertTaxes(existingId, line.taxes)
      } else {
        const itemId = this.insert('sales_document_items', {
          sales_document_id: id,
          ...columns
        })
        this.insertTaxes(itemId, line.taxes)
      }
    })
  }

  /** Linked lines of a document, with every invoice each was on (voided or not). */
  linkedLines(
    salesDocumentId: number
  ): { variantId: number; description: string; invoiceNumbers: string[] }[] {
    const rows = this.db.all<{
      variant_id: number
      description: string
      invoice_number: string
    }>(
      `SELECT DISTINCT i.line_number, i.variant_id, i.description, s.completed_at, s.sale_id,
              s.invoice_number
       FROM document_links l
       JOIN sales_document_items i ON i.sales_document_item_id = l.sales_document_item_id
       JOIN sale_items si ON si.sale_item_id = l.sale_item_id
       JOIN sales s ON s.sale_id = si.sale_id
       WHERE i.sales_document_id = ?
       ORDER BY i.line_number, s.completed_at, s.sale_id`,
      [salesDocumentId]
    )
    const byVariant = new Map<
      number,
      { variantId: number; description: string; invoiceNumbers: string[] }
    >()
    for (const r of rows) {
      let entry = byVariant.get(r.variant_id)
      if (!entry) {
        entry = { variantId: r.variant_id, description: r.description, invoiceNumbers: [] }
        byVariant.set(r.variant_id, entry)
      }
      if (!entry.invoiceNumbers.includes(r.invoice_number)) {
        entry.invoiceNumbers.push(r.invoice_number)
      }
    }
    return [...byVariant.values()]
  }

  private lineColumns(line: DocumentRecord['lines'][number], lineNumber: number): Row {
    const pack = packColumns(this.db, line.variantId)
    return {
      line_number: lineNumber,
      variant_id: line.variantId,
      description: line.description,
      hsn_code: line.hsnCode,
      unit_code: line.unitCode,
      quantity_milli: line.quantityMilli,
      unit_price_minor: line.unitPriceMinor,
      discount_minor: line.discountMinor,
      taxable_minor: line.taxableMinor,
      total_minor: line.totalMinor,
      stock_variant_id: pack.stock_variant_id ?? null,
      pack_factor_milli: pack.pack_factor_milli ?? null
    }
  }

  private updateLine(itemId: number, columns: Row): void {
    const sets = Object.keys(columns)
      .map((col) => `${col} = $${col}`)
      .join(', ')
    this.db.run(`UPDATE sales_document_items SET ${sets} WHERE sales_document_item_id = $__id`, {
      ...columns,
      __id: itemId
    })
  }

  private insertLines(id: number, record: DocumentRecord): void {
    record.lines.forEach((line, index) => {
      const itemId = this.insert('sales_document_items', {
        sales_document_id: id,
        ...this.lineColumns(line, index + 1)
      })
      this.insertTaxes(itemId, line.taxes)
    })
  }

  private insertTaxes(itemId: number, taxes: readonly TaxAmount[]): void {
    for (const tax of taxes) {
      this.db.run(
        `INSERT INTO sales_document_item_taxes
           (sales_document_item_id, tax_component_code, rate_bp, amount_minor)
         VALUES (?, ?, ?, ?)`,
        [itemId, tax.code, tax.rateBp, tax.amountMinor]
      )
    }
  }

  setStatus(id: number, status: SalesDocumentStatus): void {
    this.db.run(
      'UPDATE sales_documents SET status = ?, updated_at = ? WHERE sales_document_id = ?',
      [status, this.now(), id]
    )
  }

  cancel(id: number, reason: string): void {
    this.db.run(
      `UPDATE sales_documents SET status = 'cancelled', cancelled_at = ?, cancel_reason = ?,
         updated_at = ? WHERE sales_document_id = ?`,
      [this.now(), reason, this.now(), id]
    )
  }

  /** The invoices a document is on, with how much of it is on each. */
  invoicesOf(salesDocumentId: number): SalesDocumentInvoice[] {
    return this.db
      .all<{ saleId: number; number: string; at: number; voided: number; qty: number }>(
        `SELECT s.sale_id AS saleId, s.invoice_number AS number, s.completed_at AS at,
                EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id = s.sale_id) AS voided,
                sum(l.quantity_milli) AS qty
         FROM document_links l
         JOIN sales_document_items i ON i.sales_document_item_id = l.sales_document_item_id
         JOIN sale_items si ON si.sale_item_id = l.sale_item_id
         JOIN sales s ON s.sale_id = si.sale_id
         WHERE i.sales_document_id = ?
         GROUP BY s.sale_id ORDER BY s.completed_at, s.sale_id`,
        [salesDocumentId]
      )
      .map((r) => ({
        saleId: r.saleId,
        invoiceNumber: r.number,
        completedAt: r.at,
        voided: r.voided === 1,
        quantityMilli: r.qty
      }))
  }

  /** The documents an invoice was made from. */
  linksOfSale(saleId: number): SaleDocumentLink[] {
    return this.db
      .all<{ id: number; kind: SalesDocumentKind; number: string }>(
        `SELECT DISTINCT d.sales_document_id AS id, d.kind, d.document_number AS number
         FROM document_links l
         JOIN sale_items si ON si.sale_item_id = l.sale_item_id
         JOIN sales_document_items i ON i.sales_document_item_id = l.sales_document_item_id
         JOIN sales_documents d ON d.sales_document_id = i.sales_document_id
         WHERE si.sale_id = ? ORDER BY d.sales_document_id`,
        [saleId]
      )
      .map((r) => ({ salesDocumentId: r.id, kind: r.kind, documentNumber: r.number }))
  }

  addAdvance(customerReceiptId: number, salesDocumentId: number): void {
    this.db.run(
      'INSERT INTO order_advances (customer_receipt_id, sales_document_id) VALUES (?, ?)',
      [customerReceiptId, salesDocumentId]
    )
  }

  advancesOf(salesDocumentId: number): SalesDocumentAdvance[] {
    return this.db
      .all<{
        id: number
        number: string
        amount: number
        at: number
        method: string
        reversed: number
      }>(
        `SELECT r.customer_receipt_id AS id, r.receipt_number AS number, r.amount_minor AS amount,
                r.received_at AS at, m.name AS method,
                EXISTS (SELECT 1 FROM customer_credit_entries x
                        WHERE x.reverses_customer_receipt_id = r.customer_receipt_id) AS reversed
         FROM order_advances a
         JOIN customer_receipts r ON r.customer_receipt_id = a.customer_receipt_id
         JOIN payment_methods m ON m.payment_method_id = r.payment_method_id
         WHERE a.sales_document_id = ? ORDER BY r.received_at, r.customer_receipt_id`,
        [salesDocumentId]
      )
      .map((r) => ({
        customerReceiptId: r.id,
        receiptNumber: r.number,
        amountMinor: r.amount,
        receivedAt: r.at,
        methodName: r.method,
        reversed: r.reversed === 1
      }))
  }

  /** Open and part-invoiced sale orders and challans, with how many lines are still to invoice. */
  openDocuments(): {
    id: number
    kind: 'sale_order' | 'delivery_challan'
    number: string
    customer: string
    issuedAt: number
    dueOn: string | null
    status: 'open' | 'partial'
    total: number
    pendingLines: number
    advance: number
  }[] {
    return this.db.all(
      `SELECT d.sales_document_id AS id, d.kind, d.document_number AS number,
              coalesce(c.name, '') AS customer, d.issued_at AS issuedAt, d.due_on AS dueOn,
              d.status,
              d.round_off_minor + coalesce((SELECT sum(i.total_minor) FROM sales_document_items i
                WHERE i.sales_document_id = d.sales_document_id), 0) AS total,
              (SELECT count(*) FROM sales_document_items i
               JOIN v_sales_document_item_invoiced inv
                 ON inv.sales_document_item_id = i.sales_document_item_id
               WHERE i.sales_document_id = d.sales_document_id
                 AND inv.invoiced_milli < i.quantity_milli) AS pendingLines,
              coalesce((SELECT a.advance_minor FROM v_order_advances a
                        WHERE a.sales_document_id = d.sales_document_id), 0) AS advance
       FROM sales_documents d
       LEFT JOIN customers c ON c.customer_id = d.customer_id
       WHERE d.kind IN ('sale_order', 'delivery_challan') AND d.status IN ('open', 'partial')
       ORDER BY d.issued_at, d.sales_document_id`
    )
  }

  /** What is still to invoice on open orders and challans, item by item, with what is in stock. */
  pendingItems(): {
    variantId: number
    name: string
    sku: string
    unitCode: string
    orderedPendingMilli: number
    challanPendingMilli: number
    onHandMilli: number | null
  }[] {
    const rows = this.db.all<{
      variantId: number
      name: string
      sku: string
      unitCode: string
      orderedPendingMilli: number
      challanPendingMilli: number
      onHandMilli: number | null
    }>(
      `SELECT v.variant_id AS variantId,
              CASE WHEN v.variant_name IS NULL THEN p.name ELSE p.name || ' ' || v.variant_name END
                AS name,
              coalesce(v.sku, '') AS sku, v.unit_code AS unitCode,
              sum(CASE WHEN d.kind = 'sale_order' THEN i.quantity_milli - inv.invoiced_milli ELSE 0 END)
                AS orderedPendingMilli,
              sum(CASE WHEN d.kind = 'delivery_challan' THEN i.quantity_milli - inv.invoiced_milli ELSE 0 END)
                AS challanPendingMilli,
              CASE WHEN p.tracks_inventory = 1
                THEN (SELECT coalesce(sum(m.quantity_delta_milli), 0) FROM v_inventory_movements m
                      WHERE m.variant_id = v.variant_id) END AS onHandMilli
       FROM sales_document_items i
       JOIN sales_documents d ON d.sales_document_id = i.sales_document_id
       JOIN v_sales_document_item_invoiced inv
         ON inv.sales_document_item_id = i.sales_document_item_id
       JOIN product_variants v ON v.variant_id = i.variant_id
       JOIN products p ON p.product_id = v.product_id
       WHERE d.kind IN ('sale_order', 'delivery_challan') AND d.status IN ('open', 'partial')
         AND inv.invoiced_milli < i.quantity_milli
       GROUP BY v.variant_id
       ORDER BY name`
    )
    withPackStock(
      this.db,
      rows,
      (row) => ({ variantId: row.variantId, onHandMilli: row.onHandMilli }),
      (row, onHand) => {
        row.onHandMilli = onHand
      }
    )
    return rows
  }

  /** One document line, with how much of it is on invoices that stand, for putting it on an invoice. */
  itemForInvoice(itemId: number): {
    salesDocumentId: number
    documentNumber: string
    kind: SalesDocumentKind
    status: SalesDocumentStatus
    customerId: number | null
    variantId: number
    quantityMilli: number
    unitPriceMinor: number
    invoicedMilli: number
  } | null {
    const row = this.db.get<{
      sales_document_id: number
      document_number: string
      kind: SalesDocumentKind
      status: SalesDocumentStatus
      customer_id: number | null
      variant_id: number
      quantity_milli: number
      unit_price_minor: number
      invoiced_milli: number
    }>(
      `SELECT d.sales_document_id, d.document_number, d.kind, d.status, d.customer_id,
              i.variant_id, i.quantity_milli, i.unit_price_minor, inv.invoiced_milli
       FROM sales_document_items i
       JOIN sales_documents d ON d.sales_document_id = i.sales_document_id
       JOIN v_sales_document_item_invoiced inv
         ON inv.sales_document_item_id = i.sales_document_item_id
       WHERE i.sales_document_item_id = ?`,
      [itemId]
    )
    return row
      ? {
          salesDocumentId: row.sales_document_id,
          documentNumber: row.document_number,
          kind: row.kind,
          status: row.status,
          customerId: row.customer_id,
          variantId: row.variant_id,
          quantityMilli: row.quantity_milli,
          unitPriceMinor: row.unit_price_minor,
          invoicedMilli: row.invoiced_milli
        }
      : null
  }

  addLink(itemId: number, saleItemId: number, quantityMilli: number): void {
    this.db.run(
      `INSERT INTO document_links (sales_document_item_id, sale_item_id, quantity_milli)
       VALUES (?, ?, ?)`,
      [itemId, saleItemId, quantityMilli]
    )
  }

  /** The documents an invoice was made from. */
  documentsOfSale(saleId: number): number[] {
    return this.db
      .all<{ id: number }>(
        `SELECT DISTINCT i.sales_document_id AS id
         FROM document_links l
         JOIN sale_items si ON si.sale_item_id = l.sale_item_id
         JOIN sales_document_items i ON i.sales_document_item_id = l.sales_document_item_id
         WHERE si.sale_id = ? ORDER BY 1`,
        [saleId]
      )
      .map((r) => r.id)
  }

  /** Open, part invoiced or invoiced, from what stands on invoices now. A cancelled one stays cancelled. */
  refreshStatus(id: number): SalesDocumentStatus {
    const row = this.db.get<{ total: number; invoiced: number; status: SalesDocumentStatus }>(
      `SELECT d.status, sum(i.quantity_milli) AS total, sum(inv.invoiced_milli) AS invoiced
       FROM sales_documents d
       JOIN sales_document_items i ON i.sales_document_id = d.sales_document_id
       JOIN v_sales_document_item_invoiced inv
         ON inv.sales_document_item_id = i.sales_document_item_id
       WHERE d.sales_document_id = ?`,
      [id]
    )
    if (!row || row.status === 'cancelled') return row?.status ?? 'cancelled'
    const next: SalesDocumentStatus =
      row.invoiced <= 0 ? 'open' : row.invoiced >= row.total ? 'closed' : 'partial'
    if (next !== row.status) this.setStatus(id, next)
    return next
  }

  /** Quantity of each item on the lines of a document, to see what a change adds. */
  quantitiesByVariant(id: number): Map<number, number> {
    const map = new Map<number, number>()
    for (const r of this.db.all<{ variant_id: number; quantity_milli: number }>(
      'SELECT variant_id, quantity_milli FROM sales_document_items WHERE sales_document_id = ?',
      [id]
    )) {
      map.set(r.variant_id, (map.get(r.variant_id) ?? 0) + r.quantity_milli)
    }
    return map
  }

  /** The kind and status of a document, to decide who may do what with it. */
  head(id: number): {
    kind: SalesDocumentKind
    status: SalesDocumentStatus
    invoicedMilli: number
  } | null {
    const row = this.db.get<{
      kind: SalesDocumentKind
      status: SalesDocumentStatus
      invoiced: number
    }>(
      `SELECT d.kind, d.status,
              coalesce((SELECT sum(inv.invoiced_milli) FROM sales_document_items i
                        JOIN v_sales_document_item_invoiced inv
                          ON inv.sales_document_item_id = i.sales_document_item_id
                        WHERE i.sales_document_id = d.sales_document_id), 0) AS invoiced
       FROM sales_documents d WHERE d.sales_document_id = ?`,
      [id]
    )
    return row ? { kind: row.kind, status: row.status, invoicedMilli: row.invoiced } : null
  }

  get(id: number): SalesDocumentDetail | null {
    const header = this.db.get<HeaderRow>(`${HEADER_SELECT} WHERE d.sales_document_id = ?`, [id])
    if (!header) return null
    const itemRows = this.db.all<{
      sales_document_item_id: number
      line_number: number
      variant_id: number
      description: string
      sku: string
      hsn_code: string | null
      unit_code: string
      quantity_milli: number
      unit_price_minor: number
      discount_minor: number
      taxable_minor: number
      total_minor: number
      invoiced_milli: number
    }>(
      `SELECT i.*, inv.invoiced_milli, coalesce(v.sku, '') AS sku
       FROM sales_document_items i
       JOIN v_sales_document_item_invoiced inv
         ON inv.sales_document_item_id = i.sales_document_item_id
       LEFT JOIN product_variants v ON v.variant_id = i.variant_id
       WHERE i.sales_document_id = ? ORDER BY i.line_number`,
      [id]
    )
    const taxRows = this.db.all<{
      sales_document_item_id: number
      tax_component_code: string
      rate_bp: number
      amount_minor: number
    }>(
      `SELECT t.* FROM sales_document_item_taxes t
       JOIN sales_document_items i ON i.sales_document_item_id = t.sales_document_item_id
       WHERE i.sales_document_id = ? ORDER BY t.tax_component_code`,
      [id]
    )
    const summary = new Map<string, TaxSummaryRow>()
    const lines: SalesDocumentLine[] = itemRows.map((r) => {
      const taxes: TaxAmount[] = taxRows
        .filter((t) => t.sales_document_item_id === r.sales_document_item_id)
        .map((t) => ({
          code: t.tax_component_code as TaxAmount['code'],
          rateBp: t.rate_bp,
          amountMinor: t.amount_minor
        }))
      for (const t of taxes) {
        const key = `${t.code}:${t.rateBp}`
        const row = summary.get(key)
        summary.set(key, {
          ...t,
          amountMinor: (row?.amountMinor ?? 0) + t.amountMinor,
          taxableMinor: (row?.taxableMinor ?? 0) + r.taxable_minor
        })
      }
      return {
        documentItemId: r.sales_document_item_id,
        lineNumber: r.line_number,
        variantId: r.variant_id,
        description: r.description,
        sku: r.sku,
        hsnCode: r.hsn_code,
        unitCode: r.unit_code,
        quantityMilli: r.quantity_milli,
        unitPriceMinor: r.unit_price_minor,
        discountMinor: r.discount_minor,
        taxableMinor: r.taxable_minor,
        totalMinor: r.total_minor,
        invoicedMilli: r.invoiced_milli,
        taxes
      }
    })
    const sum = (pick: (l: SalesDocumentLine) => number): number =>
      lines.reduce((total, l) => total + pick(l), 0)
    const taxMinor = sum((l) => l.taxes.reduce((s, t) => s + t.amountMinor, 0))
    const taxableMinor = sum((l) => l.taxableMinor)
    const discountMinor = sum((l) => l.discountMinor)
    return {
      ...toSummary(header),
      advances: this.advancesOf(id),
      invoices: this.invoicesOf(id),
      notes: header.notes,
      pricesIncludeTax: header.prices_include_tax === 1,
      placeOfSupplyCode: header.place_of_supply_code,
      shippingAddress: header.shipping_address,
      // Before discount: what the lines come to at their prices.
      grossMinor: sum((l) => Math.round((l.unitPriceMinor * l.quantityMilli) / 1000)),
      discountMinor,
      taxableMinor,
      taxMinor,
      roundOffMinor: header.round_off_minor,
      lines,
      taxSummary: [...summary.values()],
      cancelledAt: header.cancelled_at,
      cancelReason: header.cancel_reason
    }
  }

  list(
    filter: SalesDocumentFilter,
    dayStart: (date: string) => number,
    today: string
  ): SalesDocumentPage {
    const where: string[] = ['d.kind = ?']
    const params: (string | number)[] = [filter.kind]
    const status = filter.status ?? 'all'
    if (status === 'unfinished') where.push("d.status IN ('open', 'partial')")
    else if (status !== 'all') {
      where.push('d.status = ?')
      params.push(status)
    }
    if (filter.customerId !== undefined) {
      where.push('d.customer_id = ?')
      params.push(filter.customerId)
    }
    if (filter.search) {
      where.push(`(d.document_number LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')`)
      params.push(likePattern(filter.search), likePattern(filter.search))
    }
    if (filter.from) {
      where.push('d.issued_at >= ?')
      params.push(dayStart(filter.from))
    }
    if (filter.to) {
      where.push('d.issued_at < ?')
      params.push(dayStart(addDays(filter.to, 1)))
    }
    if (filter.overdue) {
      where.push("d.status IN ('open', 'partial') AND d.due_on IS NOT NULL AND d.due_on < ?")
      params.push(today)
    }
    const clause = where.join(' AND ')
    const total =
      this.db.get<{ n: number }>(
        `SELECT count(*) AS n FROM sales_documents d
         LEFT JOIN customers c ON c.customer_id = d.customer_id WHERE ${clause}`,
        params
      )?.n ?? 0
    const rows = this.db.all<HeaderRow>(
      `${HEADER_SELECT} WHERE ${clause} ORDER BY d.issued_at DESC, d.sales_document_id DESC LIMIT ? OFFSET ?`,
      [...params, filter.limit ?? DEFAULT_LIMIT, filter.offset ?? 0]
    )
    return { items: rows.map(toSummary), total }
  }
}
