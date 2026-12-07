import type { ExchangeLink } from '@shared/ipc/contract'
import { Repository } from '../db/repository'

const LINK = `SELECT e.exchange_id, e.sale_return_id, r.return_number, e.sale_id, s.invoice_number
               FROM exchanges e
               JOIN sale_returns r ON r.sale_return_id = e.sale_return_id
               JOIN sales s ON s.sale_id = e.sale_id`

interface LinkRow {
  exchange_id: number
  sale_return_id: number
  return_number: string
  sale_id: number
  invoice_number: string
}

function toLink(row: LinkRow | undefined): ExchangeLink | null {
  return row
    ? {
        exchangeId: row.exchange_id,
        saleReturnId: row.sale_return_id,
        returnNumber: row.return_number,
        saleId: row.sale_id,
        invoiceNumber: row.invoice_number
      }
    : null
}

/** The link between a return and the bill made for its replacement goods (M16-13). */
export class ExchangeRepository extends Repository {
  create(saleReturnId: number, saleId: number): number {
    return this.insert('exchanges', {
      sale_return_id: saleReturnId,
      sale_id: saleId,
      created_at: this.now()
    })
  }

  findByReturn(saleReturnId: number): ExchangeLink | null {
    return toLink(this.db.get<LinkRow>(`${LINK} WHERE e.sale_return_id = ?`, [saleReturnId]))
  }

  findBySale(saleId: number): ExchangeLink | null {
    return toLink(this.db.get<LinkRow>(`${LINK} WHERE e.sale_id = ?`, [saleId]))
  }

  findByCheckoutKey(checkoutKey: string): ExchangeLink | null {
    return toLink(this.db.get<LinkRow>(`${LINK} WHERE s.checkout_key = ?`, [checkoutKey]))
  }

  createdAt(exchangeId: number): number {
    const row = this.db.get<{ created_at: number }>(
      'SELECT created_at FROM exchanges WHERE exchange_id = ?',
      [exchangeId]
    )
    return row?.created_at ?? 0
  }
}
